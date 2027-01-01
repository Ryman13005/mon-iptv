import {
    Injector,
    runInInjectionContext,
    type DestroyableInjector,
} from '@angular/core';
import type { XtreamContentPageRequest } from '@iptvnator/shared/interfaces';
import { DatabaseService } from './database-electron.service';
import { PlaylistStorageBackend } from './playlist-storage-backend';

describe('DatabaseService movie pages', () => {
    const originalBridge = Object.getOwnPropertyDescriptor(window, 'electron');
    let injector: DestroyableInjector;
    let service: DatabaseService;

    beforeEach(() => {
        injector = Injector.create({
            providers: [{ provide: PlaylistStorageBackend, useValue: {} }],
        });
        service = runInInjectionContext(injector, () => new DatabaseService());
    });
    afterEach(() => {
        injector.destroy();
        if (originalBridge) {
            Object.defineProperty(window, 'electron', originalBridge);
        } else {
            Reflect.deleteProperty(window, 'electron');
        }
    });
    function setBridge(bridge: object): void {
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: bridge,
        });
    }

    it.each([0, 2_499, 2_500, 25_000])(
        'reads %i movies once each, in order',
        async (total) => {
            const all = Array.from({ length: total }, (_, i) => ({
                id: total - i,
                added: i < 15_000 ? '5' : null,
            }));
            const dbGetContentPage = jest.fn(
                async ({ after, limit }: XtreamContentPageRequest) => {
                    const start = after
                        ? all.findIndex((row) => row.id === after.id) + 1
                        : 0;
                    return all.slice(start, start + limit);
                }
            );
            setBridge({ dbGetContentPage });

            await expect(
                service.getXtreamContent('p', 'movie')
            ).resolves.toEqual(all);
            expect(dbGetContentPage).toHaveBeenCalledTimes(
                Math.floor(total / 2_500) + 1
            );
        }
    );

    it('keeps the single read for other types and older bridges', async () => {
        const dbGetContent = jest.fn().mockResolvedValue([{ id: 1 }]);
        setBridge({ dbGetContent, dbGetContentPage: jest.fn() });
        await service.getXtreamContent('p', 'series');
        setBridge({ dbGetContent });
        await service.getXtreamContent('p', 'movie');
        expect(dbGetContent.mock.calls).toEqual([
            ['p', 'series'],
            ['p', 'movie'],
        ]);
    });
});
