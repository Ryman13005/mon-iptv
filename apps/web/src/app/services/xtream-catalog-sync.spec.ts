import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    ParentalLockService,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { XtreamSelectedCatalogRefreshService } from '@iptvnator/services/xtream-catalog-refresh';
import { Store } from '@ngrx/store';
import { Subject } from 'rxjs';
import {
    CATALOG_SYNC_FIRST_PASS_MS,
    CATALOG_SYNC_INTERVAL_MS,
    CATALOG_SYNC_MAX_AGE_MS,
    CATALOG_SYNC_RETRY_MS,
    startXtreamCatalogSync,
} from './xtream-catalog-sync';

const SOURCE = {
    _id: 'source-1',
    serverUrl: 'http://portal.example',
    username: 'demo',
    password: 'secret',
    autoRefresh: true,
};
const SYNCED = {
    status: 'synced',
    added: 1,
    updated: 0,
    removed: 0,
    changed: true,
};

describe('startXtreamCatalogSync', () => {
    const activeSession = signal<unknown>(null);
    const progress = signal<unknown>(null);
    const playlists = signal<unknown[]>([]);
    const events = new Subject<unknown>();
    const router = { url: '/workspace/dashboard', events };
    const originalElectron = window.electron;
    let state: Record<string, string>;
    let busy: boolean;
    let readable: boolean;
    let pendingRestore: unknown;
    let sync: jest.Mock;
    let cancel: jest.Mock;
    let expireCatalog: jest.Mock;
    let stop: () => void;

    beforeEach(() => {
        jest.useFakeTimers();
        activeSession.set(null);
        progress.set(null);
        playlists.set([SOURCE]);
        router.url = '/workspace/dashboard';
        state = {};
        busy = false;
        readable = true;
        pendingRestore = null;
        // As the worker does: the date is part of a completed sync.
        sync = jest.fn(async ({ playlistId, type }) => {
            state[`xtream-catalog-sync:${playlistId}:${type}`] =
                new Date().toISOString();
            return SYNCED;
        });
        cancel = jest.fn().mockResolvedValue({ success: true });
        expireCatalog = jest.fn(() => true);
        window.electron = {
            dbSyncXtreamCatalog: sync,
            dbCancelOperation: cancel,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: DatabaseService,
                    useValue: {
                        getAppState: async (key: string) => state[key] ?? null,
                    },
                },
                {
                    provide: ParentalLockService,
                    useValue: {
                        initialize: async () => undefined,
                        locksReadable: () => readable,
                        lockedXtreamIds: (_: string, type: string) =>
                            type === 'movies' ? [7] : [],
                    },
                },
                {
                    provide: SourceActivityService,
                    useValue: { isBusy: () => busy },
                },
                {
                    provide: XtreamPendingRestoreService,
                    useValue: { get: () => pendingRestore },
                },
                {
                    provide: XtreamSelectedCatalogRefreshService,
                    useValue: { progress },
                },
                { provide: XtreamStore, useValue: { expireCatalog } },
                { provide: Router, useValue: router },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { activeSession },
                },
                {
                    provide: Store,
                    useValue: { selectSignal: () => playlists },
                },
            ],
        });
        stop = startXtreamCatalogSync(TestBed.inject(Injector));
    });

    afterEach(() => {
        stop();
        document.body.innerHTML = '';
        window.electron = originalElectron;
        jest.useRealTimers();
    });

    const asked = () => sync.mock.calls.map(([request]) => request.type);
    const openVideo = () =>
        (document.body.innerHTML =
            '<app-embedded-mpv-player></app-embedded-mpv-player>');

    it('updates movies then series once a day', async () => {
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_FIRST_PASS_MS - 1);
        expect(asked()).toEqual([]);
        await jest.advanceTimersByTimeAsync(1);
        expect(asked()).toEqual(['movie', 'series']);
        expect(sync).toHaveBeenCalledWith(
            expect.objectContaining({
                playlistId: SOURCE._id,
                type: 'movie',
                lockedCategoryXtreamIds: [7],
            })
        );

        const syncedAt = Date.now();
        jest.setSystemTime(syncedAt + CATALOG_SYNC_MAX_AGE_MS / 2);
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_INTERVAL_MS);
        expect(asked()).toHaveLength(2);
        jest.setSystemTime(syncedAt + CATALOG_SYNC_MAX_AGE_MS);
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_INTERVAL_MS);
        expect(asked()).toHaveLength(4);
    });

    it('only asks for the sources and catalogs that want it', async () => {
        playlists.set([
            { ...SOURCE, _id: 'manual', autoRefresh: false },
            { _id: 'm3u', autoRefresh: true, url: 'http://list.example' },
            { ...SOURCE, _id: 'live', xtreamContentTypes: ['live'] },
            { ...SOURCE, _id: 'shows', xtreamContentTypes: ['series'] },
        ]);
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_FIRST_PASS_MS);
        expect(
            sync.mock.calls.map(([{ playlistId, type }]) => [playlistId, type])
        ).toEqual([['shows', 'series']]);
    });

    it.each([
        [
            'a video is open',
            () => {
                openVideo();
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
            'the catalog is being replaced',
            () => {
                progress.set({});
                return () => progress.set(null);
            },
        ],
        [
            'the source is busy',
            () => {
                busy = true;
                return () => (busy = false);
            },
        ],
        [
            'the locks cannot be read',
            () => {
                readable = false;
                return () => (readable = true);
            },
        ],
        [
            'a restore is waiting',
            () => {
                pendingRestore = {};
                return () => (pendingRestore = null);
            },
        ],
    ])('waits while %s', async (_, begin) => {
        const end = begin();
        await jest.advanceTimersByTimeAsync(
            CATALOG_SYNC_FIRST_PASS_MS + CATALOG_SYNC_INTERVAL_MS * 5
        );
        expect(asked()).toEqual([]);

        end();
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_INTERVAL_MS);
        expect(asked()).toEqual(['movie', 'series']);
    });

    it('stops for a video and starts over once it is closed', async () => {
        let fail: (error: Error) => void = () => undefined;
        sync.mockImplementationOnce(
            () => new Promise((_, reject) => (fail = reject))
        );
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_FIRST_PASS_MS);
        expect(cancel).not.toHaveBeenCalled();

        openVideo();
        await jest.advanceTimersByTimeAsync(2_000);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledWith(sync.mock.calls[0][0].operationId);
        fail(new Error('cancelled'));
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_INTERVAL_MS * 3);
        expect(asked()).toEqual(['movie']);

        document.body.innerHTML = '';
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_INTERVAL_MS);
        expect(asked()).toEqual(['movie', 'movie', 'series']);
    });

    it.each([
        ['fails', () => Promise.reject(new Error('offline'))],
        ['is refused', async () => ({ ...SYNCED, status: 'kept' })],
    ])('tries again an hour after a sync that %s', async (_, answer) => {
        sync.mockImplementation(answer as never);
        await jest.advanceTimersByTimeAsync(
            CATALOG_SYNC_FIRST_PASS_MS + CATALOG_SYNC_RETRY_MS / 2
        );
        expect(asked()).toEqual(['movie', 'series']);
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_RETRY_MS);
        expect(asked()).toEqual(['movie', 'series', 'movie', 'series']);
        expect(expireCatalog).not.toHaveBeenCalled();
    });

    it('reloads a changed section, but never the one on screen', async () => {
        router.url = '/workspace/xtreams/source-1/vod/12';
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_FIRST_PASS_MS);
        expect(expireCatalog.mock.calls).toEqual([['source-1', 'series']]);

        router.url = '/workspace/dashboard';
        events.next({});
        expect(expireCatalog.mock.calls).toEqual([
            ['source-1', 'series'],
            ['source-1', 'vod'],
        ]);
        events.next({});
        expect(expireCatalog).toHaveBeenCalledTimes(2);
    });

    it('leaves the lists alone when nothing changed', async () => {
        sync.mockResolvedValue({ ...SYNCED, changed: false });
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_FIRST_PASS_MS);
        expect(expireCatalog).not.toHaveBeenCalled();
    });

    it('cancels its work when the app closes', async () => {
        sync.mockImplementation(() => new Promise(() => undefined));
        await jest.advanceTimersByTimeAsync(CATALOG_SYNC_FIRST_PASS_MS);
        stop();
        expect(cancel).toHaveBeenCalledTimes(1);
    });
});
