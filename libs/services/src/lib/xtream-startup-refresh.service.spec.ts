import { TestBed } from '@angular/core/testing';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { DatabaseService } from './database-electron.service';
import { ParentalLockService } from './parental-lock';
import { PlaylistsService } from './playlists.service';
import { SourceActivityService } from './source-activity.service';
import { XtreamCatalogCommitService } from './xtream-catalog-commit.service';
import { XtreamPendingRestoreService } from './xtream-pending-restore.service';
import { XtreamStartupRefreshService } from './xtream-startup-refresh.service';

const source: PlaylistMeta = {
    _id: 'source',
    title: 'Synthetic source',
    serverUrl: 'https://startup.example.test',
    username: 'synthetic',
    password: 'synthetic',
    autoRefresh: true,
    count: 0,
    importDate: '2026-01-01',
};
const synced = { status: 'synced', added: 1, updated: 0, removed: 0 };

describe('Xtream startup refresh', () => {
    let service: XtreamStartupRefreshService;
    let activity: SourceActivityService;
    let replaced: jest.Mock;
    const db = { getAllXtreamCategories: jest.fn() };
    const locksReadable = jest.fn();
    const commit = { readCurrentOrNull: jest.fn() };
    const pending = { getOrThrow: jest.fn() };
    const playlists = { completeXtreamStartupRefresh: jest.fn() };
    const sync = jest.fn();
    const originalElectron = window.electron;

    beforeEach(() => {
        locksReadable.mockReset().mockReturnValue(true);
        commit.readCurrentOrNull.mockReset().mockResolvedValue(source);
        pending.getOrThrow.mockReset().mockReturnValue(null);
        playlists.completeXtreamStartupRefresh
            .mockReset()
            .mockReturnValue(of(42));
        db.getAllXtreamCategories
            .mockReset()
            .mockResolvedValue([{ id: 11, xtream_id: 4 }]);
        sync.mockReset().mockResolvedValue({ ...synced, changed: true });
        window.electron = {
            dbSyncXtreamCatalog: sync,
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            providers: [
                { provide: DatabaseService, useValue: db },
                { provide: XtreamCatalogCommitService, useValue: commit },
                { provide: XtreamPendingRestoreService, useValue: pending },
                { provide: PlaylistsService, useValue: playlists },
                {
                    provide: ParentalLockService,
                    useValue: {
                        initialize: async () => undefined,
                        locksReadable,
                        lockedXtreamIds: () => [7],
                    },
                },
            ],
        });
        activity = TestBed.inject(SourceActivityService);
        replaced = jest.fn();
        activity.liveCatalogReplacements$.subscribe(replaced);
        service = TestBed.inject(XtreamStartupRefreshService);
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    it('updates Live TV in place and announces the committed timestamp', async () => {
        await expect(service.refreshLive(source)).resolves.toEqual({
            updateDate: 42,
        });
        expect(sync).toHaveBeenCalledWith({
            playlistId: source._id,
            type: 'live',
            operationId: expect.any(String),
            lockedCategoryXtreamIds: [7],
        });
        expect(playlists.completeXtreamStartupRefresh).toHaveBeenCalledWith(
            source
        );
        expect(service.matchesUpdate(source._id, 42)).toBe(true);
        expect(replaced.mock.calls).toEqual([[[source._id, undefined]]]);
        expect(activity.isBusy(source._id)).toBe(false);
    });

    it('updates while a route reads the source, and announces after it', async () => {
        const release = activity.begin([source._id]);
        const result = service.refreshLive(source);
        await new Promise((resolve) => setTimeout(resolve));
        expect(sync).toHaveBeenCalledTimes(1);
        expect(playlists.completeXtreamStartupRefresh).not.toHaveBeenCalled();
        expect(replaced).not.toHaveBeenCalled();

        release();
        await expect(result).resolves.toEqual({ updateDate: 42 });
        expect(replaced).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['removed', null],
        ['opted out', { ...source, autoRefresh: false }],
        ['disabled Live TV', { ...source, xtreamContentTypes: ['movie'] }],
        [
            'changed provider',
            { ...source, serverUrl: 'https://provider.example.test' },
        ],
        ['invalid connection', { ...source, serverUrl: '' }],
        ['refreshed elsewhere', { ...source, updateDate: 100 }],
    ])(
        'does no provider work when a queued source is %s',
        async (_scenario, current) => {
            commit.readCurrentOrNull.mockResolvedValue(current);
            await expect(service.refreshLive(source)).resolves.toBe(false);
            expect(sync).not.toHaveBeenCalled();
        }
    );

    it('leaves a source with a pending restore to its import', async () => {
        pending.getOrThrow.mockReturnValue({});
        await expect(service.refreshLive(source)).resolves.toBe(false);
        expect(sync).not.toHaveBeenCalled();
    });

    it.each(['synced', 'kept', 'skipped'])(
        'announces nothing when no channel changed (%s)',
        async (status) => {
            sync.mockResolvedValue({ ...synced, status, changed: false });
            await expect(service.refreshLive(source)).resolves.toBe(false);
            expect(
                playlists.completeXtreamStartupRefresh
            ).not.toHaveBeenCalled();
            expect(replaced).not.toHaveBeenCalled();
        }
    );

    it('announces nothing when the source was edited before the commit', async () => {
        playlists.completeXtreamStartupRefresh.mockReturnValue(of(false));
        await expect(service.refreshLive(source)).resolves.toBe(false);
        expect(replaced).not.toHaveBeenCalled();
    });

    it('records the categories the provider removed', async () => {
        db.getAllXtreamCategories
            .mockResolvedValueOnce([
                { id: 11, xtream_id: 4 },
                { id: 22, xtream_id: 7 },
            ])
            .mockResolvedValueOnce([{ id: 11, xtream_id: 4 }]);
        await service.refreshLive(source);

        expect(service.wasLiveCategoryRemoved(source._id, 42, 11)).toBe(false);
        expect(service.wasLiveCategoryRemoved(source._id, 43, 22)).toBe(false);
        expect(service.wasLiveCategoryRemoved(source._id, 42, 22)).toBe(true);
    });

    it('leaves the catalog alone when parental locks cannot be read', async () => {
        locksReadable.mockReturnValue(false);
        await expect(service.refreshLive(source)).rejects.toThrow(
            'parental locks'
        );
        expect(sync).not.toHaveBeenCalled();
    });

    it('reports an unreachable provider, unless the source was edited', async () => {
        sync.mockRejectedValue(new Error('Provider offline'));
        await expect(service.refreshLive(source)).rejects.toThrow(
            'Provider offline'
        );
        commit.readCurrentOrNull
            .mockResolvedValueOnce(source)
            .mockResolvedValueOnce({ ...source, username: 'changed' });
        await expect(service.refreshLive(source)).resolves.toBe(false);
        expect(replaced).not.toHaveBeenCalled();
    });
});
