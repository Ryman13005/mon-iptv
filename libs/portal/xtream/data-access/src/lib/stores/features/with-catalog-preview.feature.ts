import { effect, inject, Signal, untracked } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    type,
    withHooks,
    withMethods,
} from '@ngrx/signals';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import { XTREAM_DATA_SOURCE } from '../../data-sources/xtream-data-source.interface';
import type { ContentType } from '../../xtream-state';
import type { ContentState } from './with-content.feature';

interface PreviewProps {
    isContentBlocked: Signal<boolean>;
}

/**
 * Shows the saved movies of the open section or category at once, while the
 * whole catalog (hundreds of thousands of rows on some sources) is still
 * being read. The preview goes as soon as the catalog has arrived.
 */
export function withCatalogPreview() {
    return signalStoreFeature(
        {
            state: type<
                Pick<
                    ContentState,
                    | 'areCategoriesWithheld'
                    | 'catalogPreview'
                    | 'contentLoadStateByType'
                    | 'isImporting'
                    | 'vodCategories'
                    | 'vodCategoriesPlaylistId'
                > & {
                    currentPlaylist: { id: string } | null;
                    playlistId: string | null;
                    selectedCategoryId: number | null;
                    selectedContentType: ContentType;
                }
            >(),
            props: type<PreviewProps>(),
        },
        withMethods((store) => ({
            /**
             * Has the next visit read a section again after its saved rows
             * changed. Until then the rows in memory stay. Returns false
             * while the section is still being read.
             */
            expireCatalog(
                playlistId: string,
                section: 'vod' | 'series'
            ): boolean {
                const loadStates = store.contentLoadStateByType();
                if (store.playlistId() !== playlistId) return true;
                if (loadStates[section] === 'loading') return false;
                if (loadStates[section] === 'ready') {
                    patchState(store, {
                        contentLoadStateByType: {
                            ...loadStates,
                            [section]: 'idle',
                        },
                    });
                }
                return true;
            },
        })),
        withHooks((store) => {
            const dataSource = inject(XTREAM_DATA_SOURCE);
            const logger = createLogger('withCatalogPreview');
            let latestRequest = 0;

            const read = async (
                playlistId: string,
                categoryId: number | null
            ): Promise<void> => {
                const request = ++latestRequest;
                try {
                    const [rows, categories] = await Promise.all([
                        dataSource.getCatalogPreview?.(playlistId, categoryId),
                        store.vodCategories().length > 0
                            ? []
                            : dataSource.getCachedCategories(playlistId, 'vod'),
                    ]);
                    if (request !== latestRequest || !rows) return;
                    patchState(store, {
                        catalogPreview: {
                            ...rows,
                            playlistId,
                            type: 'vod',
                            categoryId,
                        },
                        // The full load may have published them meanwhile.
                        ...(store.vodCategories().length > 0
                            ? {}
                            : {
                                  vodCategories: categories,
                                  vodCategoriesPlaylistId: playlistId,
                              }),
                    });
                } catch (error) {
                    // The full load is still running and reports for itself.
                    logger.warn('Could not preview the catalog', error);
                }
            };

            return {
                onInit() {
                    if (!dataSource.getCatalogPreview) return;
                    effect(() => {
                        const playlistId = store.playlistId();
                        const categoryId = store.selectedCategoryId();
                        const loading =
                            store.contentLoadStateByType().vod === 'loading' &&
                            !store.isImporting() &&
                            !store.areCategoriesWithheld() &&
                            !store.isContentBlocked();
                        const wanted =
                            loading &&
                            store.selectedContentType() === 'vod' &&
                            playlistId !== null &&
                            store.currentPlaylist()?.id === playlistId;

                        untracked(() => {
                            const shown = store.catalogPreview();
                            if (!wanted) {
                                latestRequest++;
                                if (shown && !loading) {
                                    patchState(store, { catalogPreview: null });
                                }
                                return;
                            }
                            if (
                                shown?.playlistId === playlistId &&
                                shown.categoryId === categoryId
                            ) {
                                latestRequest++;
                                return;
                            }
                            void read(playlistId, categoryId);
                        });
                    });
                },
            };
        })
    );
}
