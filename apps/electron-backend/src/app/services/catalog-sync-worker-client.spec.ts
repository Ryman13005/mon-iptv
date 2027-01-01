import type { XtreamCatalogSyncRequest } from '@iptvnator/shared/interfaces';
import { CatalogSyncWorkerClient } from './catalog-sync-worker-client';

const mockRequest = jest.fn();
const mockCancel = jest.fn();
const mockShutdown = jest.fn();
const mockCreated = jest.fn();

jest.mock('./database-worker-client', () => ({
    DatabaseWorkerClient: class {
        request = mockRequest;
        cancel = mockCancel;
        shutdown = mockShutdown;
        constructor() {
            mockCreated();
        }
    },
}));

const request = (operationId: string): XtreamCatalogSyncRequest => ({
    playlistId: 'p',
    type: 'movie',
    operationId,
    lockedCategoryXtreamIds: [],
});

describe('CatalogSyncWorkerClient', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockRequest.mockResolvedValue({ status: 'synced' });
        mockCancel.mockResolvedValue({ success: true });
        mockShutdown.mockResolvedValue(undefined);
    });

    it('starts a worker for a sync and stops it afterwards', async () => {
        const client = new CatalogSyncWorkerClient();
        expect(mockCreated).not.toHaveBeenCalled();

        await expect(client.sync(request('a'))).resolves.toEqual({
            status: 'synced',
        });
        expect(mockRequest).toHaveBeenCalledWith(
            'DB_SYNC_XTREAM_CATALOG',
            request('a')
        );
        expect(mockShutdown).toHaveBeenCalledTimes(1);

        mockRequest.mockRejectedValue(new Error('offline'));
        await expect(client.sync(request('b'))).rejects.toThrow('offline');
        expect(mockCreated).toHaveBeenCalledTimes(2);
        expect(mockShutdown).toHaveBeenCalledTimes(2);
    });

    it('cancels only its own operations', async () => {
        const client = new CatalogSyncWorkerClient();
        let finish: (value: unknown) => void = () => undefined;
        mockRequest.mockReturnValue(new Promise((done) => (finish = done)));
        const running = client.sync(request('a'));

        expect(client.cancel('other')).toBeNull();
        await expect(client.cancel('a')).resolves.toEqual({ success: true });
        finish({ status: 'synced' });
        await running;
        expect(client.cancel('a')).toBeNull();
    });

    it('starts nothing once the app is closing', async () => {
        const client = new CatalogSyncWorkerClient();
        await client.shutdown();
        await expect(client.sync(request('a'))).rejects.toThrow('shut down');
        expect(mockCreated).not.toHaveBeenCalled();
    });
});
