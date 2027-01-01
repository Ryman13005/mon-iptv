import { inject, Injectable } from '@angular/core';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import { DatabaseService } from './database-electron.service';
import { ParentalLockService } from './parental-lock';
import { PlaylistsService } from './playlists.service';
import { SourceActivityService } from './source-activity.service';
import {
    matchesXtreamStartupSource,
    XtreamCatalogCommitService,
} from './xtream-catalog-commit.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';

export type XtreamStartupRefreshResult = false | { updateDate: number };

@Injectable({ providedIn: 'root' })
export class XtreamStartupRefreshService {
    private readonly db = inject(DatabaseService);
    private readonly commit = inject(XtreamCatalogCommitService);
    private readonly activity = inject(SourceActivityService);
    private readonly locks = inject(ParentalLockService);
    private readonly pending = inject(XtreamPendingRestoreService);
    private readonly playlists = inject(PlaylistsService);
    private readonly publishedUpdates = new Map<string, number>();

    private readonly removedLiveCategories = new Map<string, Set<number>>();

    matchesUpdate(playlistId: string, updateDate: number): boolean {
        return this.publishedUpdates.get(playlistId) === updateDate;
    }

    wasLiveCategoryRemoved(
        playlistId: string,
        updateDate: number,
        localId: number
    ): boolean {
        return (
            this.matchesUpdate(playlistId, updateDate) &&
            (this.removedLiveCategories.get(playlistId)?.has(localId) ?? false)
        );
    }

    /**
     * Writes only what differs from the saved channels, so they stay usable
     * all along. Resolves to false when there is nothing new to show.
     */
    async refreshLive(
        playlist: PlaylistMeta
    ): Promise<XtreamStartupRefreshResult> {
        const { _id: id } = playlist;
        await this.locks.initialize();
        if (!this.locks.locksReadable()) {
            throw new Error('Could not read parental locks for the refresh.');
        }
        if (!(await this.isCurrent(playlist)) || this.pending.getOrThrow(id)) {
            return false;
        }

        const before = await this.readCategoryIds(id);
        try {
            const result = await window.electron.dbSyncXtreamCatalog?.({
                playlistId: id,
                type: 'live',
                operationId: crypto.randomUUID(),
                lockedCategoryXtreamIds: this.locks.lockedXtreamIds(id, 'live'),
            });
            if (!result?.changed) return false;
        } catch (error) {
            // A source edited or removed meanwhile is no failed refresh.
            if (!(await this.isCurrent(playlist))) return false;
            throw error;
        }

        // A route may still be reading the channels saved before. Announced
        // once it has finished, the new ones are read after them.
        return this.activity.runWhenIdle(id, async () => {
            const updateDate = await firstValueFrom(
                this.playlists.completeXtreamStartupRefresh(playlist)
            );
            if (updateDate === false) return false;
            const after = new Set(await this.readCategoryIds(id));
            this.publishedUpdates.set(id, updateDate);
            this.removedLiveCategories.set(
                id,
                new Set(before.filter((localId) => !after.has(localId)))
            );
            this.activity.notifyLiveCatalogReplacement(id);
            return { updateDate };
        });
    }

    private async isCurrent(playlist: PlaylistMeta): Promise<boolean> {
        return matchesXtreamStartupSource(
            playlist,
            await this.commit.readCurrentOrNull(playlist._id)
        );
    }

    private async readCategoryIds(playlistId: string): Promise<number[]> {
        const rows = await this.db.getAllXtreamCategories(playlistId, 'live');
        return rows.map((row) => row.id);
    }
}
