import { computed, Signal } from '@angular/core';
import type { XtreamCatalogPreview } from '../../xtream-state';
import type {
    ParentSelectionStoreLike,
    SelectionState,
    XtreamSelectionItem,
} from './with-selection.models';

type SelectionSignals = {
    [K in keyof SelectionState]: Signal<SelectionState[K]>;
} & { currentPlaylist: Signal<{ id: string } | null> };

/** The saved rows that stand in for a catalog still being read. */
export function createSelectionPreview(
    store: SelectionSignals & Pick<ParentSelectionStoreLike, 'catalogPreview'>,
    isLoading: Signal<boolean>
) {
    /** The rows on hand for the open section, whatever the category. */
    const sectionPreview = computed<XtreamCatalogPreview | null>(() => {
        const preview = store.catalogPreview?.();
        return preview &&
            isLoading() &&
            preview.type === store.selectedContentType() &&
            preview.playlistId === store.currentPlaylist()?.id
            ? preview
            : null;
    });
    /**
     * The preview that answers the open view. The newest rows of a longer
     * list cannot stand in for another order, a search or a filter: those
     * wait for the whole catalog.
     */
    const activePreview = computed<XtreamCatalogPreview | null>(() => {
        const preview = sectionPreview();
        if (preview?.categoryId !== store.selectedCategoryId()) {
            return null;
        }
        const needsWholeList =
            store.contentSortMode() !== 'date-desc' ||
            store.categorySearchTerm().trim() !== '' ||
            (store.minRating() ?? 0) > 0 ||
            store.watchStateFilter() !== null;
        return preview.complete || !needsWholeList ? preview : null;
    });
    return {
        /** Rows can be shown although the section still loads. */
        hasCatalogPreview: computed(() => sectionPreview() !== null),
        /** The list on screen is only the start of a longer one. */
        isContentPartial: computed(() => activePreview()?.complete === false),
        previewRows: computed(
            () =>
                (activePreview()?.items ?? null) as unknown as
                    XtreamSelectionItem[] | null
        ),
    };
}
