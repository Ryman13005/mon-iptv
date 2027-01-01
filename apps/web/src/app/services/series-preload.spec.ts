import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import {
    XtreamApiService,
    XtreamSeriesCopiesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { DatabaseService } from '@iptvnator/services';
import { Injector } from '@angular/core';
import { Store } from '@ngrx/store';
import {
    SERIES_PRELOAD_FIRST_PASS_MS,
    SERIES_PRELOAD_INTERVAL_MS,
    SERIES_PRELOAD_LIMIT,
    SERIES_PRELOAD_PAUSE_MS,
    startSeriesPreload,
} from './series-preload';

const SOURCE = {
    _id: 'source-1',
    serverUrl: 'http://portal.example',
    username: 'demo',
    password: 'secret',
};
const row = (xtream_id: number, type = 'series', playlist_id = SOURCE._id) => ({
    xtream_id,
    type,
    playlist_id,
});

describe('startSeriesPreload', () => {
    const activeSession = signal<unknown>(null);
    const isLoadingDetails = signal(false);
    const activeImportSessionId = signal<string | null>(null);
    let recent: unknown[];
    let favorites: unknown[];
    let ages: Record<number, number>;
    let getSeriesInfo: jest.Mock;
    let save: jest.Mock;
    let stop: () => void;

    beforeEach(() => {
        jest.useFakeTimers();
        activeSession.set(null);
        isLoadingDetails.set(false);
        activeImportSessionId.set(null);
        recent = [];
        favorites = [];
        ages = {};
        getSeriesInfo = jest.fn().mockResolvedValue({ info: {}, episodes: {} });
        save = jest.fn().mockResolvedValue(true);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DatabaseService,
                    useValue: {
                        getGlobalRecentlyViewed: async () => recent,
                        getAllGlobalFavorites: async () => favorites,
                    },
                },
                { provide: XtreamApiService, useValue: { getSeriesInfo } },
                {
                    provide: XtreamSeriesCopiesService,
                    useValue: {
                        ageOf: async (_: unknown, id: number) =>
                            ages[id] ?? Infinity,
                        save,
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: { isLoadingDetails, activeImportSessionId },
                },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession },
                },
                {
                    provide: Store,
                    useValue: { selectSignal: () => signal([SOURCE]) },
                },
            ],
        });
        stop = startSeriesPreload(TestBed.inject(Injector));
    });

    afterEach(() => {
        stop();
        document.body.innerHTML = '';
        jest.useRealTimers();
    });

    const asked = () => getSeriesInfo.mock.calls.map(([, id]) => id);

    it('prepares recent series, then favourites, each once', async () => {
        recent = [row(1), row(2, 'movie'), row(3, 'series', 'gone')];
        favorites = [row(1), row(4), row(5, 'live')];

        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_FIRST_PASS_MS - 1);
        expect(asked()).toEqual([]);
        await jest.advanceTimersByTimeAsync(1);
        expect(asked()).toEqual([1]);
        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_PAUSE_MS);
        expect(asked()).toEqual([1, 4]);
        expect(save).toHaveBeenCalledTimes(2);

        // The next pass has nothing old enough to ask for.
        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_INTERVAL_MS * 2);
        expect(asked()).toEqual([1, 4]);
    });

    it('leaves a fresh copy alone and bounds a pass', async () => {
        ages = { 1: 60_000 };
        recent = Array.from({ length: 60 }, (_, index) => row(index + 1));

        await jest.advanceTimersByTimeAsync(
            SERIES_PRELOAD_FIRST_PASS_MS + SERIES_PRELOAD_PAUSE_MS * 80
        );
        expect(asked()).toHaveLength(SERIES_PRELOAD_LIMIT - 1);
        expect(asked()).not.toContain(1);
    });

    it.each([
        [
            'a video plays',
            () => {
                document.body.innerHTML =
                    '<app-embedded-mpv-player></app-embedded-mpv-player>';
                return () => (document.body.innerHTML = '');
            },
        ],
        [
            'an external player is open',
            () => {
                activeSession.set({ status: 'playing' });
                return () => activeSession.set({ status: 'closed' });
            },
        ],
        [
            'the user opens a series',
            () => {
                isLoadingDetails.set(true);
                return () => isLoadingDetails.set(false);
            },
        ],
        [
            'a catalogue loads',
            () => {
                activeImportSessionId.set('session');
                return () => activeImportSessionId.set(null);
            },
        ],
    ])('waits while %s', async (_, begin) => {
        recent = [row(1)];
        const end = begin();

        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_FIRST_PASS_MS * 3);
        expect(asked()).toEqual([]);

        end();
        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_PAUSE_MS);
        expect(asked()).toEqual([1]);
    });

    it('stops a pass at the first failure and tries again later', async () => {
        recent = [row(1), row(2)];
        getSeriesInfo.mockRejectedValueOnce(new Error('timeout'));

        await jest.advanceTimersByTimeAsync(
            SERIES_PRELOAD_FIRST_PASS_MS + SERIES_PRELOAD_PAUSE_MS * 5
        );
        expect(asked()).toEqual([1]);

        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_INTERVAL_MS);
        expect(asked()).toEqual([1, 1, 2]);
    });

    it('asks for nothing once stopped', async () => {
        recent = [row(1)];
        stop();

        await jest.advanceTimersByTimeAsync(SERIES_PRELOAD_INTERVAL_MS);
        expect(asked()).toEqual([]);
    });
});
