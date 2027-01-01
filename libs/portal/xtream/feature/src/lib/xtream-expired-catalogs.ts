import type { XtreamStore } from '@iptvnator/portal/xtream/data-access';

type ExpiredCatalogStore = Pick<
    InstanceType<typeof XtreamStore>,
    'contentLoadStateByType' | 'hydrateCachedContent' | 'isContentInitialized'
>;

/**
 * Saved rows can change after the initial load, which then runs no more.
 * A catalog set back to `idle` is read from the saved rows again.
 */
export async function rereadExpiredCatalogs(
    store: ExpiredCatalogStore,
    section: string | null
): Promise<void> {
    if (!store.isContentInitialized()) return;
    // These pages match titles against both catalogs.
    const readsBoth = section === 'actor' || section === 'discover';
    for (const type of ['vod', 'series'] as const) {
        if (
            (readsBoth || section === type) &&
            store.contentLoadStateByType()[type] === 'idle'
        ) {
            await store.hydrateCachedContent(type);
        }
    }
}
