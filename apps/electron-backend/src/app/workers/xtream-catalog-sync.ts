import type BetterSqlite3 from 'better-sqlite3';
import {
    isXtreamAccountPlaylist,
    normalizeXtreamContentTypes,
    type PlaylistMeta,
    type XtreamCatalogSyncRequest,
    type XtreamCatalogSyncResult,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database/database.types';
import {
    dropCatalogStaging,
    stageCategories,
    stageContent,
} from '../database/operations/catalog-sync-staging';
import { applyStagedCatalog } from '../database/operations/catalog-sync.operations';
import { toXtreamContentValue } from '../database/operations/content.operations';
import {
    checkpointOperation,
    type OperationControl,
} from '../database/operations/operation-control';
import {
    getAppPlaylist,
    getAppState,
} from '../database/operations/playlist.operations';
import type { XtreamContentValue } from '../database/operations/xtream-content-operation-steps';
import { downloadXtreamList } from './xtream-catalog-download';

const SKIPPED: XtreamCatalogSyncResult = {
    status: 'skipped',
    added: 0,
    updated: 0,
    removed: 0,
    changed: false,
};

/**
 * Downloads one catalog of a source and writes only what differs from the
 * saved one. Runs in a worker of its own: the lists are long, and the worker
 * that answers the open page must never wait for them.
 */
export async function syncXtreamCatalog(
    db: AppDatabase,
    sqlite: BetterSqlite3.Database,
    request: XtreamCatalogSyncRequest,
    control?: OperationControl
): Promise<XtreamCatalogSyncResult> {
    const { playlistId, type } = request;
    const playlist = (await getAppPlaylist(
        db,
        playlistId
    )) as PlaylistMeta | null;
    if (
        !playlist ||
        !isXtreamAccountPlaylist(playlist) ||
        !normalizeXtreamContentTypes(playlist.xtreamContentTypes).includes(
            type
        ) ||
        (await getAppState(
            db,
            `xtream-import-status:${playlistId}:${type}`
        )) !== 'completed'
    ) {
        return SKIPPED;
    }

    try {
        const categories: Record<string, unknown>[] = [];
        for await (const part of downloadXtreamList(
            playlist,
            type,
            'categories'
        )) {
            categories.push(...part);
            await checkpointOperation(control);
        }
        const keys = stageCategories(sqlite, categories);

        for await (const part of downloadXtreamList(
            playlist,
            type,
            'content'
        )) {
            stageContent(
                sqlite,
                part
                    .map((stream) => toXtreamContentValue(stream, type, keys))
                    .filter((row): row is XtreamContentValue => row !== null)
            );
            await checkpointOperation(control);
        }
        return await applyStagedCatalog(db, sqlite, request, control);
    } finally {
        dropCatalogStaging(sqlite);
    }
}
