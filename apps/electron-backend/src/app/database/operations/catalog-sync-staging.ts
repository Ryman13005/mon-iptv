import type BetterSqlite3 from 'better-sqlite3';
import type { XtreamContentValue } from './xtream-content-operation-steps';

type Sqlite = BetterSqlite3.Database;

/**
 * The provider's lists wait here, on disk and out of sight of the other
 * connections, until they have arrived whole and been compared.
 */
const STAGING_TABLES = {
    sync_category: `(
        key INTEGER PRIMARY KEY, xtream_id INTEGER NOT NULL UNIQUE,
        name TEXT NOT NULL, local_id INTEGER UNIQUE)`,
    sync_content: `(
        category_key INTEGER NOT NULL, xtream_id INTEGER NOT NULL,
        title TEXT NOT NULL, rating TEXT, added TEXT, poster_url TEXT,
        epg_channel_id TEXT, tv_archive INTEGER, tv_archive_duration INTEGER,
        direct_source TEXT,
        PRIMARY KEY (category_key, xtream_id)) WITHOUT ROWID`,
    sync_removed: `(n INTEGER PRIMARY KEY, id INTEGER NOT NULL)`,
    sync_changed: `(
        n INTEGER PRIMARY KEY, id INTEGER NOT NULL,
        category_key INTEGER NOT NULL, xtream_id INTEGER NOT NULL)`,
    sync_added: `(
        n INTEGER PRIMARY KEY, category_key INTEGER NOT NULL,
        xtream_id INTEGER NOT NULL)`,
} as const;

/** What the provider says about a title, under the same name in both tables. */
export const PROVIDER_COLUMNS = [
    'title',
    'rating',
    'added',
    'poster_url',
    'epg_channel_id',
    'tv_archive',
    'tv_archive_duration',
    'direct_source',
] as const;

export function dropCatalogStaging(sqlite: Sqlite): void {
    for (const table of Object.keys(STAGING_TABLES)) {
        sqlite.exec(`DROP TABLE IF EXISTS temp.${table}`);
    }
}

/** Returns the key each provider category id is staged under. */
export function stageCategories(
    sqlite: Sqlite,
    received: readonly Record<string, unknown>[]
): Map<number, number> {
    dropCatalogStaging(sqlite);
    sqlite.pragma('temp_store = FILE');
    for (const [table, columns] of Object.entries(STAGING_TABLES)) {
        sqlite.exec(`CREATE TEMP TABLE ${table} ${columns}`);
    }
    const insert = sqlite.prepare(
        'INSERT INTO temp.sync_category (key, xtream_id, name) VALUES (?, ?, ?)'
    );
    const keys = new Map<number, number>();
    sqlite.transaction(() => {
        for (const category of received) {
            const xtreamId = Number.parseInt(String(category['category_id']));
            const name = category['category_name'];
            if (
                Number.isNaN(xtreamId) ||
                typeof name !== 'string' ||
                keys.has(xtreamId)
            ) {
                continue;
            }
            keys.set(xtreamId, keys.size + 1);
            insert.run(keys.size, xtreamId, name);
        }
    })();
    return keys;
}

/** `categoryId` of these rows is a key {@link stageCategories} returned. */
export function stageContent(
    sqlite: Sqlite,
    rows: readonly XtreamContentValue[]
): void {
    const insert = sqlite.prepare(
        `INSERT OR IGNORE INTO temp.sync_content
            (category_key, xtream_id, ${PROVIDER_COLUMNS.join(', ')})
         VALUES (?, ?, ${PROVIDER_COLUMNS.map(() => '?').join(', ')})`
    );
    sqlite.transaction(() => {
        for (const row of rows) {
            if (!(row.xtreamId > 0)) continue;
            insert.run(
                row.categoryId,
                row.xtreamId,
                String(row.title),
                row.rating,
                row.added,
                row.posterUrl,
                row.epgChannelId,
                row.tvArchive,
                row.tvArchiveDuration,
                row.directSource
            );
        }
    })();
}
