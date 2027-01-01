import { TestBed } from '@angular/core/testing';
import { ParentalLockService } from '@iptvnator/services';
import {
    ElectronXtreamDataSourceHarness,
    setupElectronXtreamDataSource,
} from './electron-xtream-data-source.test-helpers';

describe('ElectronXtreamDataSource catalog preview', () => {
    let harness: ElectronXtreamDataSourceHarness;
    const rows = (count: number) =>
        Array.from({ length: count }, (_, id) => ({
            id,
            title: `Movie ${id}`,
        }));

    beforeEach(() => {
        harness = setupElectronXtreamDataSource();
        harness.dbService.getXtreamImportStatus.mockResolvedValue('completed');
    });

    it('reads the newest visible movies of the section', async () => {
        harness.dbService.getXtreamContentPage.mockResolvedValue(rows(200));
        const preview = await harness.dataSource.getCatalogPreview('p', null);

        expect(preview?.items).toHaveLength(200);
        expect(preview?.complete).toBe(false);
        expect(harness.dbService.getXtreamContentPage).toHaveBeenCalledWith({
            playlistId: 'p',
            type: 'movie',
            limit: 200,
            visibleOnly: true,
        });
    });

    it('reads one category whole when it fits', async () => {
        harness.dbService.getXtreamContentPage.mockResolvedValue(rows(3));
        await expect(
            harness.dataSource.getCatalogPreview('p', 7)
        ).resolves.toEqual({ items: rows(3), complete: true });
        expect(harness.dbService.getXtreamContentPage).toHaveBeenCalledWith(
            expect.objectContaining({ categoryId: 7, limit: 2_000 })
        );
    });

    it.each(['idle', 'pending', 'failed'])(
        'shows nothing of an import that is %s',
        async (status) => {
            harness.dbService.getXtreamImportStatus.mockResolvedValue(status);
            await expect(
                harness.dataSource.getCatalogPreview('p', null)
            ).resolves.toBeNull();
            expect(
                harness.dbService.getXtreamContentPage
            ).not.toHaveBeenCalled();
        }
    );

    it('drops rows read before the parental lock changed', async () => {
        const version = jest.fn().mockReturnValueOnce(1).mockReturnValue(2);
        Object.defineProperty(TestBed.inject(ParentalLockService), 'version', {
            configurable: true,
            value: version,
        });
        harness.dbService.getXtreamContentPage.mockResolvedValue(rows(3));
        await expect(
            harness.dataSource.getCatalogPreview('p', null)
        ).resolves.toBeNull();
    });

    it('reads nothing while the lock withholds everything', async () => {
        Object.defineProperty(
            TestBed.inject(ParentalLockService),
            'withholdsEverything',
            { configurable: true, value: () => true }
        );
        await expect(
            harness.dataSource.getCatalogPreview('p', null)
        ).resolves.toBeNull();
        expect(harness.dbService.getXtreamContentPage).not.toHaveBeenCalled();
    });
});
