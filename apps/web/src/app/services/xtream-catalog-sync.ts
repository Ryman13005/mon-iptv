import { DestroyRef, type Injector } from '@angular/core';
import { Router } from '@angular/router';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    DatabaseService,
    ParentalLockService,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import { XtreamSelectedCatalogRefreshService } from '@iptvnator/services/xtream-catalog-refresh';
import {
    isXtreamAccountPlaylist,
    normalizeXtreamContentTypes,
    xtreamCatalogSyncKey,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { Store } from '@ngrx/store';
import { watchForVideo } from './video-watch';

/** Leaves the start of the app to the page the user opens. */
export const CATALOG_SYNC_FIRST_PASS_MS = 60_000;
export const CATALOG_SYNC_INTERVAL_MS = 60_000;
/** Less than a day, so that the same evening hour counts as the next day. */
export const CATALOG_SYNC_MAX_AGE_MS = 20 * 60 * 60_000;
export const CATALOG_SYNC_RETRY_MS = 60 * 60_000;
/** How soon a video that starts is noticed. */
export const CATALOG_SYNC_WATCH_MS = 500;

const SECTIONS = { movie: 'vod', series: 'series' } as const;
/** These pages read every catalog, whatever the section they are about. */
const SHARED_SECTIONS = ['search', 'recently-added', 'actor', 'discover'];

/**
 * Brings the movies and series of auto-refreshed Xtream sources up to date
 * once a day, in the background and never during a video. Only differences are
 * written, so the saved catalog stays usable all along. Returns the function
 * that stops it.
 */
export function startXtreamCatalogSync(injector: Injector): () => void {
    const database = injector.get(DatabaseService);
    const locks = injector.get(ParentalLockService);
    const activity = injector.get(SourceActivityService);
    const pending = injector.get(XtreamPendingRestoreService);
    const refresh = injector.get(XtreamSelectedCatalogRefreshService);
    const xtreamStore = injector.get(XtreamStore);
    const router = injector.get(Router);
    const playlists = injector.get(Store).selectSignal(selectAllPlaylistsMeta);
    const isVideoOpen = watchForVideo(injector);
    const failedAt = new Map<string, number>();
    /** Lists in memory that no longer match the saved ones. */
    const outdated = new Map<
        string,
        { playlistId: string; section: 'vod' | 'series' }
    >();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelRunning: (() => void) | undefined;

    const mustWait = () => isVideoOpen() || refresh.progress() !== null;

    /** A list on screen is left alone: it is read again on the next visit. */
    function dropOutdatedLists(): void {
        for (const [key, { playlistId, section }] of outdated) {
            const [, id, openSection] =
                /\/xtreams\/([^/?#]+)\/([^/?#]+)/.exec(router.url) ?? [];
            const isOpen =
                id === encodeURIComponent(playlistId) &&
                [section, ...SHARED_SECTIONS].includes(openSection);
            if (!isOpen && xtreamStore.expireCatalog(playlistId, section)) {
                outdated.delete(key);
            }
        }
    }

    async function syncCatalog(
        source: PlaylistMeta,
        type: keyof typeof SECTIONS
    ): Promise<void> {
        const key = xtreamCatalogSyncKey(source._id, type);
        const last = Math.max(
            Date.parse((await database.getAppState(key)) ?? '') || 0,
            (failedAt.get(key) ?? 0) -
                CATALOG_SYNC_MAX_AGE_MS +
                CATALOG_SYNC_RETRY_MS
        );
        if (Date.now() - last < CATALOG_SYNC_MAX_AGE_MS) return;
        if (stopped || mustWait() || activity.isBusy(source._id)) return;
        await locks.initialize();
        if (!locks.locksReadable() || pending.get(source._id)) return;

        const operationId = crypto.randomUUID();
        const markOutdated = () =>
            outdated.set(key, {
                playlistId: source._id,
                section: SECTIONS[type],
            });
        let cancelled = false;
        cancelRunning = () => {
            if (cancelled) return;
            cancelled = true;
            void window.electron
                .dbCancelOperation(operationId)
                .catch(() => undefined);
        };
        const watch = setInterval(() => {
            if (mustWait()) cancelRunning?.();
        }, CATALOG_SYNC_WATCH_MS);
        try {
            const result = await window.electron.dbSyncXtreamCatalog?.({
                playlistId: source._id,
                type,
                operationId,
                lockedCategoryXtreamIds: locks.lockedXtreamIds(
                    source._id,
                    type === 'movie' ? 'movies' : 'series'
                ),
            });
            if (result?.status !== 'synced') {
                failedAt.set(key, Date.now());
            } else if (result.changed) {
                markOutdated();
                window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            }
        } catch {
            // Stopped for a video, it goes on as soon as that one is closed.
            // The saved list keeps working: nothing here is worth a message.
            if (cancelled) markOutdated();
            else failedAt.set(key, Date.now());
        } finally {
            clearInterval(watch);
            cancelRunning = undefined;
        }
    }

    async function runPass(): Promise<void> {
        for (const source of playlists()) {
            if (
                source.autoRefresh !== true ||
                source.portalUrl ||
                !isXtreamAccountPlaylist(source)
            ) {
                continue;
            }
            const loaded = normalizeXtreamContentTypes(
                source.xtreamContentTypes
            );
            for (const type of ['movie', 'series'] as const) {
                if (stopped || mustWait()) return;
                if (loaded.includes(type)) await syncCatalog(source, type);
            }
        }
    }

    const schedule = (ms: number) => {
        if (stopped) return;
        timer = setTimeout(() => {
            void runPass()
                .catch(() => undefined)
                .then(() => {
                    dropOutdatedLists();
                    schedule(CATALOG_SYNC_INTERVAL_MS);
                });
        }, ms);
    };
    const navigation = router.events.subscribe(() => dropOutdatedLists());
    const stop = () => {
        stopped = true;
        clearTimeout(timer);
        navigation.unsubscribe();
        cancelRunning?.();
    };
    injector.get(DestroyRef).onDestroy(stop);
    schedule(CATALOG_SYNC_FIRST_PASS_MS);
    return stop;
}
