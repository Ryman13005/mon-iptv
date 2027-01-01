import { DestroyRef, type Injector } from '@angular/core';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import {
    XtreamApiService,
    XtreamSeriesCopiesService,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { DatabaseService } from '@iptvnator/services';
import { Store } from '@ngrx/store';

/** Leaves the start of the app to the page the user opens. */
export const SERIES_PRELOAD_FIRST_PASS_MS = 15_000;
export const SERIES_PRELOAD_INTERVAL_MS = 10 * 60_000;
/** Between two requests, and while the user keeps the source busy. */
export const SERIES_PRELOAD_PAUSE_MS = 2_000;
/** A copy confirmed this recently is not asked for again. */
export const SERIES_PRELOAD_MAX_AGE_MS = 6 * 60 * 60_000;
/** Well under the number of copies kept, so preloading never evicts itself. */
export const SERIES_PRELOAD_LIMIT = 40;

const PLAYER_SELECTOR = 'app-web-player-view, app-embedded-mpv-player';

/**
 * Keeps copies of the recently watched and favourite series up to date while
 * the app is open, one at a time and never during playback, so that opening
 * one does not wait for the provider. Returns the function that stops it.
 */
export function startSeriesPreload(injector: Injector): () => void {
    const database = injector.get(DatabaseService);
    const api = injector.get(XtreamApiService);
    const copies = injector.get(XtreamSeriesCopiesService);
    const xtreamStore = injector.get(XtreamStore);
    const externalPlayback = injector.get(PORTAL_EXTERNAL_PLAYBACK);
    const playlists = injector.get(Store).selectSignal(selectAllPlaylistsMeta);
    /** Also remembers answers that left no copy, such as an empty series. */
    const askedAt = new Map<string, number>();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake: (() => void) | undefined;

    const pause = (ms: number) =>
        new Promise<void>((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, ms);
        });
    // The last external session stays in place after its player is gone.
    const isExternalPlayerOpen = () => {
        const status = externalPlayback.activeSession()?.status;
        return status !== undefined && !['closed', 'error'].includes(status);
    };
    const isBusy = () =>
        document.querySelector(PLAYER_SELECTOR) !== null ||
        isExternalPlayerOpen() ||
        xtreamStore.isLoadingDetails() ||
        xtreamStore.activeImportSessionId() !== null;

    async function runPass(): Promise<void> {
        const rows = [
            ...(await database.getGlobalRecentlyViewed()),
            ...(await database.getAllGlobalFavorites()),
        ].filter((row) => row.type === 'series');
        const series = new Map(
            rows.map((row) => [`${row.playlist_id}|${row.xtream_id}`, row])
        );

        for (const [key, row] of [...series].slice(0, SERIES_PRELOAD_LIMIT)) {
            const source = playlists().find(
                ({ _id }) => _id === row.playlist_id
            );
            if (!source?.serverUrl || !source.username || !source.password) {
                continue;
            }
            const owner = {
                id: source._id,
                serverUrl: source.serverUrl,
                username: source.username,
                password: source.password,
            };
            const age = Math.min(
                await copies.ageOf(owner, row.xtream_id),
                Date.now() - (askedAt.get(key) ?? -Infinity)
            );
            if (age < SERIES_PRELOAD_MAX_AGE_MS) {
                continue;
            }
            while (!stopped && isBusy()) {
                await pause(SERIES_PRELOAD_PAUSE_MS);
            }
            if (stopped) return;

            const details = await api.getSeriesInfo(
                {
                    ...owner,
                    userAgent: source.userAgent?.trim() || undefined,
                },
                row.xtream_id,
                { suppressErrorLog: true }
            );
            askedAt.set(key, Date.now());
            await copies.save(owner, row.xtream_id, details);
            await pause(SERIES_PRELOAD_PAUSE_MS);
            if (stopped) return;
        }
    }

    const stop = () => {
        stopped = true;
        clearTimeout(timer);
        wake?.();
    };
    injector.get(DestroyRef).onDestroy(stop);

    void (async () => {
        await pause(SERIES_PRELOAD_FIRST_PASS_MS);
        while (!stopped) {
            // A source that fails is left alone until the next pass.
            await runPass().catch(() => undefined);
            await pause(SERIES_PRELOAD_INTERVAL_MS);
        }
    })();
    return stop;
}
