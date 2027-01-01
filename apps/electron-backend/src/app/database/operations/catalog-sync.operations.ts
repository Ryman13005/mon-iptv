import type BetterSqlite3 from 'better-sqlite3';
import * as schema from '@iptvnator/shared/database/schema';
import {
    isXtreamCatalogTooShort,
    xtreamCatalogSyncKey,
    type XtreamCatalogSyncRequest,
    type XtreamCatalogSyncResult,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { PROVIDER_COLUMNS } from './catalog-sync-staging';
import { applyExplicitCategoryVisibility } from './category-visibility';
import { reconcileFavoriteCatalog } from './favorite-catalog';
import {
    checkpointOperation,
    type OperationControl,
} from './operation-control';
import { countSavedContent } from './xtream-catalog-state';

/** Rows per commit: the page the user is on waits for one of these at most. */
const ROWS_PER_COMMIT = 250;

/** The saved catalog was replaced or its source edited in the meantime. */
export class CatalogSyncSupersededError extends Error {
    override name = 'CatalogSyncSupersededError';
    constructor() {
        super('The saved catalog changed during its sync.');
    }
}

/** Brings the saved catalog in line with the staged one, in short commits. */
export async function applyStagedCatalog(
    db: AppDatabase,
    sqlite: BetterSqlite3.Database,
    request: XtreamCatalogSyncRequest,
    control?: OperationControl
): Promise<XtreamCatalogSyncResult> {
    const { playlistId, type } = request;
    const categoryType = type === 'movie' ? 'movies' : type;
    const result: XtreamCatalogSyncResult = {
        status: 'synced',
        added: 0,
        updated: 0,
        removed: 0,
        changed: false,
    };
    const received = sqlite
        .prepare('SELECT count(*) FROM temp.sync_content')
        .pluck()
        .get() as number;
    if (
        isXtreamCatalogTooShort(
            received,
            countSavedContent(db, playlistId, type)
        )
    ) {
        return { ...result, status: 'kept' };
    }

    const readSource = sqlite.prepare(
        `SELECT serverUrl, username, password, userAgent,
                (SELECT value FROM app_state WHERE key = ?) AS import_status
         FROM playlists WHERE id = ?`
    );
    const currentSource = () =>
        JSON.stringify(
            readSource.get(
                `xtream-import-status:${playlistId}:${type}`,
                playlistId
            ) ?? null
        );
    const source = currentSource();
    /** Takes the write lock first, so the check still holds for the work. */
    const commit = (
        work: (
            tx: Parameters<Parameters<AppDatabase['transaction']>[0]>[0]
        ) => void
    ): void => {
        db.transaction(
            (tx) => {
                if (currentSource() !== source) {
                    throw new CatalogSyncSupersededError();
                }
                work(tx);
            },
            { behavior: 'immediate' }
        );
    };
    /** Goes through a staging table, a short commit at a time. */
    const forEachBatch = async <TRow>(
        select: string,
        work: (rows: TRow[]) => void
    ): Promise<void> => {
        const read = sqlite.prepare(select);
        for (let last = 0; ;) {
            await checkpointOperation(control);
            const rows = read.all(last, ROWS_PER_COMMIT) as (TRow & {
                n: number;
            })[];
            if (rows.length === 0) return;
            last = rows[rows.length - 1].n;
            commit(() => work(rows));
        }
    };

    await checkpointOperation(control);
    commit((tx) => {
        const renamed = sqlite
            .prepare(
                `UPDATE categories SET name = s.name
                 FROM temp.sync_category s
                 WHERE categories.playlist_id = ? AND categories.type = ?
                   AND s.xtream_id = categories.xtream_id
                   AND categories.name IS NOT s.name`
            )
            .run(playlistId, categoryType).changes;
        // Saved categories keep their rows, so their place has to be stored.
        sqlite
            .prepare(
                `UPDATE categories SET provider_order = s.key
                 FROM temp.sync_category s
                 WHERE categories.playlist_id = ? AND categories.type = ?
                   AND s.xtream_id = categories.xtream_id
                   AND categories.provider_order IS NOT s.key`
            )
            .run(playlistId, categoryType);
        const missing = sqlite
            .prepare(
                `SELECT s.key, s.xtream_id AS xtreamId, s.name
                 FROM temp.sync_category s
                 WHERE NOT EXISTS (
                    SELECT 1 FROM categories k
                    WHERE k.playlist_id = ? AND k.type = ?
                      AND k.xtream_id = s.xtream_id)
                 ORDER BY s.key`
            )
            .all(playlistId, categoryType) as {
            key: number;
            xtreamId: number;
            name: string;
        }[];
        const locked = new Set(request.lockedCategoryXtreamIds);
        for (const value of applyExplicitCategoryVisibility(
            tx,
            playlistId,
            missing.map(({ key, xtreamId, name }) => ({
                playlistId,
                type: categoryType as 'live' | 'movies' | 'series',
                xtreamId,
                name,
                providerOrder: key,
                hidden: false,
                locked: locked.has(xtreamId),
            }))
        )) {
            tx.insert(schema.categories).values(value).run();
        }
        result.changed = renamed > 0 || missing.length > 0;
    });

    sqlite
        .prepare(
            `UPDATE temp.sync_category SET local_id = (
                SELECT id FROM categories k
                WHERE k.playlist_id = ? AND k.type = ?
                  AND k.xtream_id = temp.sync_category.xtream_id)`
        )
        .run(playlistId, categoryType);
    await checkpointOperation(control);
    sqlite
        .prepare(
            `INSERT INTO temp.sync_removed (id)
             SELECT c.id FROM categories k
             CROSS JOIN content c ON c.category_id = k.id AND c.type = ?
             LEFT JOIN temp.sync_category g ON g.local_id = k.id
             LEFT JOIN temp.sync_content s
                ON s.category_key = g.key AND s.xtream_id = c.xtream_id
             WHERE k.playlist_id = ? AND k.type = ? AND s.xtream_id IS NULL`
        )
        .run(type, playlistId, categoryType);
    await checkpointOperation(control);
    sqlite
        .prepare(
            `INSERT INTO temp.sync_changed (id, category_key, xtream_id)
             SELECT c.id, g.key, c.xtream_id FROM temp.sync_category g
             CROSS JOIN content c ON c.category_id = g.local_id AND c.type = ?
             CROSS JOIN temp.sync_content s
                ON s.category_key = g.key AND s.xtream_id = c.xtream_id
             WHERE ${PROVIDER_COLUMNS.map((name) => `c.${name} IS NOT s.${name}`).join(' OR ')}`
        )
        .run(type);
    await checkpointOperation(control);
    sqlite
        .prepare(
            `INSERT INTO temp.sync_added (category_key, xtream_id)
             SELECT s.category_key, s.xtream_id FROM temp.sync_content s
             CROSS JOIN temp.sync_category g ON g.key = s.category_key
             WHERE NOT EXISTS (
                SELECT 1 FROM content c
                WHERE c.category_id = g.local_id AND c.type = ?
                  AND c.xtream_id = s.xtream_id)`
        )
        .run(type);
    sqlite.exec(
        'CREATE INDEX temp.sync_added_xtream ON sync_added (xtream_id)'
    );

    // A title filed under another category keeps its row, and with it its
    // place in the history and the details already looked up for it.
    const findNewPlace = sqlite.prepare(
        `SELECT a.n, a.category_key, g.local_id FROM temp.sync_added a
         JOIN temp.sync_category g ON g.key = a.category_key
         WHERE a.xtream_id = (SELECT xtream_id FROM content WHERE id = ?)
         ORDER BY a.n LIMIT 1`
    );
    const move = sqlite.prepare(
        'UPDATE content SET category_id = ? WHERE id = ?'
    );
    const recheck = sqlite.prepare(
        `INSERT INTO temp.sync_changed (id, category_key, xtream_id)
         SELECT id, ?, xtream_id FROM content WHERE id = ?`
    );
    const forgetAdded = sqlite.prepare(
        'DELETE FROM temp.sync_added WHERE n = ?'
    );
    const isWatched = sqlite
        .prepare('SELECT 1 FROM recently_viewed WHERE content_id = ? LIMIT 1')
        .pluck();
    const findTwin = sqlite
        .prepare(
            `SELECT t.id FROM content c
             CROSS JOIN content t
                ON t.xtream_id = c.xtream_id AND t.type = c.type AND t.id != c.id
             JOIN categories k ON k.id = t.category_id AND k.playlist_id = ?
             WHERE c.id = ? LIMIT 1`
        )
        .pluck();
    const handHistoryOver = sqlite.prepare(
        'UPDATE OR IGNORE recently_viewed SET content_id = ? WHERE content_id = ?'
    );
    const remove = sqlite.prepare('DELETE FROM content WHERE id = ?');
    await forEachBatch<{ id: number }>(
        'SELECT n, id FROM temp.sync_removed WHERE n > ? ORDER BY n LIMIT ?',
        (rows) => {
            for (const { id } of rows) {
                const place = findNewPlace.get(id) as
                    | { n: number; category_key: number; local_id: number }
                    | undefined;
                if (place) {
                    move.run(place.local_id, id);
                    recheck.run(place.category_key, id);
                    forgetAdded.run(place.n);
                    continue;
                }
                if (isWatched.get(id)) {
                    const twin = findTwin.get(playlistId, id);
                    // Deleting the last row of a title would erase it from
                    // the user's history: it stays.
                    if (twin === undefined) continue;
                    handHistoryOver.run(twin, id);
                }
                result.removed += remove.run(id).changes;
            }
        }
    );

    const insert = sqlite.prepare(
        `INSERT OR IGNORE INTO content
            (category_id, xtream_id, type, ${PROVIDER_COLUMNS.join(', ')})
         SELECT g.local_id, s.xtream_id, ?,
                ${PROVIDER_COLUMNS.map((name) => `s.${name}`).join(', ')}
         FROM temp.sync_category g
         CROSS JOIN temp.sync_content s
            ON s.category_key = g.key AND s.xtream_id = ?
         WHERE g.key = ?`
    );
    await forEachBatch<{ category_key: number; xtream_id: number }>(
        'SELECT * FROM temp.sync_added WHERE n > ? ORDER BY n LIMIT ?',
        (rows) => {
            for (const row of rows) {
                result.added += insert.run(
                    type,
                    row.xtream_id,
                    row.category_key
                ).changes;
            }
        }
    );

    // Another title under the same number is another work: what was looked
    // up for the previous one does not describe it.
    const update = sqlite.prepare(
        `UPDATE content SET
            backdrop_url = iif(content.title IS s.title, backdrop_url, NULL),
            tmdb_id = iif(content.title IS s.title, tmdb_id, NULL),
            release_year = iif(content.title IS s.title, release_year, NULL),
            original_title = iif(content.title IS s.title, original_title, NULL),
            ${PROVIDER_COLUMNS.map((name) => `${name} = s.${name}`).join(', ')}
         FROM temp.sync_content s
         WHERE content.id = ? AND s.category_key = ? AND s.xtream_id = ?`
    );
    await forEachBatch<{
        id: number;
        category_key: number;
        xtream_id: number;
    }>(
        'SELECT * FROM temp.sync_changed WHERE n > ? ORDER BY n LIMIT ?',
        (rows) => {
            for (const row of rows) {
                result.updated += update.run(
                    row.id,
                    row.category_key,
                    row.xtream_id
                ).changes;
            }
        }
    );

    await checkpointOperation(control);
    commit((tx) => {
        const emptied = sqlite
            .prepare(
                `DELETE FROM categories
                 WHERE playlist_id = ? AND type = ?
                   AND xtream_id NOT IN (
                        SELECT xtream_id FROM temp.sync_category)
                   AND NOT EXISTS (
                        SELECT 1 FROM content WHERE category_id = categories.id)`
            )
            .run(playlistId, categoryType).changes;
        result.changed ||=
            emptied > 0 || result.added + result.updated + result.removed > 0;
        // Always: a sync stopped halfway left this to the one that finishes.
        reconcileFavoriteCatalog(tx, playlistId, type);

        const now = new Date().toISOString();
        const record = {
            key: xtreamCatalogSyncKey(playlistId, type),
            value: now,
            updatedAt: now,
        };
        tx.insert(schema.appState)
            .values(record)
            .onConflictDoUpdate({ target: schema.appState.key, set: record })
            .run();
    });
    return result;
}
