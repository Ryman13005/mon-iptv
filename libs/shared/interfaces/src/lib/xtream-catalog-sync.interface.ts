import type { XtreamContentType } from './xtream-content-selection';

export interface XtreamCatalogSyncRequest {
    playlistId: string;
    type: XtreamContentType;
    /** Lets the caller stop the work, through `dbCancelOperation`. */
    operationId: string;
    /** Provider category ids a parental lock covers, for new categories. */
    lockedCategoryXtreamIds: number[];
}

export interface XtreamCatalogSyncResult {
    /**
     * `kept`: the reply was empty or far too short, so nothing was touched.
     * `skipped`: the source has no finished import of this type to compare.
     */
    status: 'synced' | 'kept' | 'skipped';
    added: number;
    updated: number;
    removed: number;
    /** False when the saved catalog already matched the provider's. */
    changed: boolean;
}

/** Holds the ISO date of the last completed sync. */
export function xtreamCatalogSyncKey(
    playlistId: string,
    type: XtreamContentType
): string {
    return `xtream-catalog-sync:${playlistId}:${type}`;
}
