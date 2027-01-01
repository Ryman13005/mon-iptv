import { TestBed } from '@angular/core/testing';
import {
    patchState,
    signalStore,
    signalStoreFeature,
    withComputed,
    withState,
} from '@ngrx/signals';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { XTREAM_DATA_SOURCE } from '../../data-sources/xtream-data-source.interface';
import type { XtreamContentLoadStateByType } from '../../xtream-state';
import { withCatalogPreview } from './with-catalog-preview.feature';
import type { ContentState } from './with-content.feature';
import type { PlaybackPositionsState } from './with-playback-positions.feature';
import { withSelection } from './with-selection.feature';

const movie = (id: number, category: number) => ({
    id,
    xtream_id: id,
    category_id: category,
    title: `Movie ${id}`,
    added: String(id),
    rating: String(id % 10),
});
const allMovies = Array.from({ length: 300 }, (_, i) =>
    movie(300 - i, (i % 2) + 1)
);
const LOADING: XtreamContentLoadStateByType = {
    live: 'loading',
    vod: 'loading',
    series: 'loading',
};

type TestState = Pick<
    ContentState,
    | 'areCategoriesWithheld'
    | 'catalogPreview'
    | 'contentLoadStateByType'
    | 'isImporting'
    | 'vodCategories'
    | 'vodCategoriesPlaylistId'
> &
    PlaybackPositionsState & {
        playlistId: string | null;
        currentPlaylist: { id: string } | null;
        vodStreams: ReturnType<typeof movie>[];
        blocked: boolean;
    };

const withTestContent = () =>
    signalStoreFeature(
        withState<TestState>({
            playlistId: 'a',
            currentPlaylist: { id: 'a' },
            vodStreams: [],
            vodCategories: [],
            vodCategoriesPlaylistId: null,
            catalogPreview: null,
            contentLoadStateByType: LOADING,
            isImporting: false,
            areCategoriesWithheld: false,
            blocked: false,
            playbackPositions: new Map(),
            seriesPositions: new Map(),
            positionsPlaylistId: 'a',
            positionsLoadState: 'ready',
        }),
        withComputed(({ blocked }) => ({ isContentBlocked: blocked }))
    );

const TestStore = signalStore(
    { protectedState: false },
    withTestContent(),
    withSelection(),
    withCatalogPreview()
);

describe('withCatalogPreview', () => {
    const categories = [{ id: 1 }, { id: 2 }];
    const getCatalogPreview = jest.fn();
    const getCachedCategories = jest.fn();

    async function settle(): Promise<void> {
        TestBed.tick();
        for (let i = 0; i < 5; i++) await Promise.resolve();
        TestBed.tick();
    }
    function createStore(
        dataSource: object = {
            getCatalogPreview,
            getCachedCategories,
        }
    ) {
        TestBed.configureTestingModule({
            providers: [
                TestStore,
                { provide: XTREAM_DATA_SOURCE, useValue: dataSource },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsXtreamSqliteDataSource: true },
                },
            ],
        });
        return TestBed.inject(TestStore);
    }
    const ids = (store: InstanceType<typeof TestStore>) =>
        store.getPaginatedContent().map((row) => row.xtream_id);

    beforeEach(() => {
        getCachedCategories.mockReset().mockResolvedValue(categories);
        getCatalogPreview
            .mockReset()
            .mockImplementation(async (_id: string, category: number | null) =>
                category === null
                    ? { items: allMovies.slice(0, 200), complete: false }
                    : {
                          items: allMovies.filter(
                              (row) => row.category_id === category
                          ),
                          complete: true,
                      }
            );
    });

    it('shows the newest movies and the categories before the catalog is read', async () => {
        const store = createStore();
        expect(store.isPaginatedContentLoading()).toBe(true);
        await settle();

        expect(store.isPaginatedContentLoading()).toBe(false);
        expect(store.hasCatalogPreview()).toBe(true);
        expect(store.isContentPartial()).toBe(true);
        expect(ids(store)).toEqual(
            allMovies.slice(0, 50).map((row) => row.xtream_id)
        );
        expect(store.vodCategories()).toEqual(categories);
        expect(store.selectedTypeCountsReady()).toBe(false);
    });

    it('keeps the same first movies when the catalog replaces the preview', async () => {
        const store = createStore();
        await settle();
        const before = ids(store);

        patchState(store, {
            vodStreams: allMovies,
            contentLoadStateByType: { ...LOADING, vod: 'ready' },
        });
        expect(ids(store)).toEqual(before);
        await settle();

        expect(ids(store)).toEqual(before);
        expect(store.catalogPreview()).toBeNull();
        expect(store.selectItemsFromSelectedCategory()).toHaveLength(300);
        expect(store.isContentPartial()).toBe(false);
    });

    it('opens a category from its own rows, sortable and searchable at once', async () => {
        const store = createStore();
        await settle();
        store.setSelectedCategory(2);
        expect(store.isPaginatedContentLoading()).toBe(true);
        expect(store.hasCatalogPreview()).toBe(true);
        await settle();

        expect(store.selectItemsFromSelectedCategory()).toHaveLength(150);
        store.setContentSortMode('name-asc');
        expect(store.isPaginatedContentLoading()).toBe(false);
        expect(ids(store)[0]).toBe(1);
        store.setCategorySearchTerm('Movie 299');
        expect(ids(store)).toEqual([299]);
    });

    it.each([
        ['another order', 'sort'],
        ['a search', 'search'],
        ['a rating filter', 'rating'],
    ])('does not answer %s from a partial list', async (_label, kind) => {
        const store = createStore();
        await settle();
        if (kind === 'sort') store.setContentSortMode('name-asc');
        if (kind === 'search') store.setCategorySearchTerm('Movie 3');
        if (kind === 'rating') store.setMinRating(8);

        expect(store.isPaginatedContentLoading()).toBe(true);
        expect(store.getPaginatedContent()).toEqual([]);
    });

    it('ignores the answer for a category the user has left', async () => {
        const store = createStore();
        await settle();
        let answer!: (rows: unknown) => void;
        getCatalogPreview.mockReturnValueOnce(
            new Promise((resolve) => (answer = resolve))
        );
        store.setSelectedCategory(1);
        await settle();
        store.setSelectedCategory(2);
        await settle();
        answer({ items: [movie(1, 1)], complete: true });
        await settle();

        expect(store.catalogPreview()?.categoryId).toBe(2);
    });

    it.each([
        ['an import is running', { isImporting: true }],
        [
            'the parental lock withholds the lists',
            { areCategoriesWithheld: true },
        ],
        ['the source is blocked', { blocked: true }],
        ['another source is opening', { playlistId: 'b' }],
        [
            'the catalog is already loaded',
            { contentLoadStateByType: { ...LOADING, vod: 'ready' as const } },
        ],
    ])('reads nothing while %s', async (_label, state) => {
        const store = createStore();
        patchState(store, state);
        await settle();
        expect(getCatalogPreview).not.toHaveBeenCalled();
    });

    it('drops an answer that arrives after the lists were withheld', async () => {
        let answer!: (rows: unknown) => void;
        getCatalogPreview.mockReturnValueOnce(
            new Promise((resolve) => (answer = resolve))
        );
        const store = createStore();
        await settle();
        patchState(store, { areCategoriesWithheld: true });
        await settle();
        answer({ items: allMovies, complete: true });
        await settle();

        expect(store.catalogPreview()).toBeNull();
        expect(store.vodCategories()).toEqual([]);
    });

    it('only reads for the movies, and never without a data source for it', async () => {
        const store = createStore();
        store.setSelectedContentType('series');
        await settle();
        expect(getCatalogPreview).not.toHaveBeenCalled();

        TestBed.resetTestingModule();
        const web = createStore({ getCachedCategories });
        await settle();
        expect(web.isPaginatedContentLoading()).toBe(true);
        expect(getCachedCategories).not.toHaveBeenCalled();
    });

    it('has a changed section read again on its next visit', () => {
        const store = createStore();
        const ready = { ...LOADING, vod: 'ready' as const };

        // Still being read: the caller has to come back.
        expect(store.expireCatalog('a', 'vod')).toBe(false);
        patchState(store, { contentLoadStateByType: ready });
        expect(store.expireCatalog('another', 'vod')).toBe(true);
        expect(store.contentLoadStateByType()).toEqual(ready);
        expect(store.expireCatalog('a', 'vod')).toBe(true);
        expect(store.contentLoadStateByType()).toEqual({
            ...LOADING,
            vod: 'idle',
        });
    });

    it('keeps waiting when the preview fails', async () => {
        getCatalogPreview.mockRejectedValue(new Error('locked'));
        const store = createStore();
        await settle();
        expect(store.isPaginatedContentLoading()).toBe(true);
    });
});
