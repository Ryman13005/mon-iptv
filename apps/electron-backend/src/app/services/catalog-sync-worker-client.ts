import type {
    XtreamCatalogSyncRequest,
    XtreamCatalogSyncResult,
} from '@iptvnator/shared/interfaces';
import { DatabaseWorkerClient } from './database-worker-client';

/**
 * Runs catalog syncs in a database worker of their own, started for the work
 * and stopped after it, so neither the open page nor the memory pays for them.
 */
export class CatalogSyncWorkerClient {
    private client: DatabaseWorkerClient | null = null;
    private closed = false;
    private readonly running = new Set<string>();

    async sync(
        request: XtreamCatalogSyncRequest
    ): Promise<XtreamCatalogSyncResult> {
        if (this.closed) throw new Error('Database worker shut down');
        const client = (this.client ??= new DatabaseWorkerClient());
        this.running.add(request.operationId);
        try {
            return await client.request<XtreamCatalogSyncResult>(
                'DB_SYNC_XTREAM_CATALOG',
                request
            );
        } finally {
            this.running.delete(request.operationId);
            if (this.running.size === 0 && this.client === client) {
                this.client = null;
                void client.shutdown(true).catch(() => undefined);
            }
        }
    }

    /** Null when the operation is not one of these syncs. */
    cancel(operationId: string): Promise<{ success: boolean }> | null {
        return this.client && this.running.has(operationId)
            ? this.client.cancel(operationId)
            : null;
    }

    /** What a sync has not committed yet is simply found again next time. */
    async shutdown(): Promise<void> {
        this.closed = true;
        await this.client?.shutdown(true);
    }
}

export const catalogSyncWorkerClient = new CatalogSyncWorkerClient();
