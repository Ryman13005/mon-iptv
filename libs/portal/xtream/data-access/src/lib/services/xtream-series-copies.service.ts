import { Injectable } from '@angular/core';
import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';

const DATABASE = 'xtream-series-copies';
const STORE = 'copies';
const BY_USE = 'usedAt';
/** Least recently opened series beyond this many are dropped. */
export const MAX_SERIES_COPIES = 100;

export interface SeriesCopyOwner {
    readonly id: string;
    readonly serverUrl: string;
    readonly username: string;
    readonly password: string;
}

interface SeriesCopy {
    readonly key: string;
    readonly json: string;
    readonly usedAt: number;
}

/**
 * The text form a series is saved and compared in. Addresses that can carry
 * the account's login are blanked: a copy holds what the page shows, never a
 * way into the source.
 */
export function serializeSeriesDetails(
    details: XtreamSerieDetails,
    { password }: Pick<SeriesCopyOwner, 'password'>
): string {
    const secret = password.trim();
    return JSON.stringify(details, (key, value: unknown) =>
        typeof value === 'string' &&
        (key === 'direct_source' ||
            (secret && value.includes('://') && value.includes(secret)))
            ? ''
            : value
    );
}

/** Only answers with episodes are worth a copy; an empty one is a hiccup. */
export function hasEpisodes(
    details: XtreamSerieDetails | null | undefined
): boolean {
    return Object.values(details?.episodes ?? {}).some(
        (season) => Array.isArray(season) && season.length > 0
    );
}

/** Tells two accounts apart without writing either of them down. */
function fingerprint({ serverUrl, username }: SeriesCopyOwner): string {
    let hash = 0x811c9dc5;
    for (const char of `${serverUrl.trim()}\n${username.trim()}`) {
        hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
    }
    return (hash >>> 0).toString(36);
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function finished(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = transaction.onerror = () =>
            reject(transaction.error);
    });
}

/**
 * Copies of the series already opened, so that opening one again does not
 * wait for the provider. They only save time: every failure here means "no
 * copy" and is never reported.
 */
@Injectable({ providedIn: 'root' })
export class XtreamSeriesCopiesService {
    private database: Promise<IDBDatabase> | null = null;

    async read(
        owner: SeriesCopyOwner,
        seriesId: string | number
    ): Promise<string | null> {
        return (await this.find(owner, seriesId))?.json ?? null;
    }

    /** Milliseconds since the provider last confirmed the copy. */
    async ageOf(
        owner: SeriesCopyOwner,
        seriesId: string | number
    ): Promise<number> {
        const copy = await this.find(owner, seriesId);
        return copy ? Date.now() - copy.usedAt : Infinity;
    }

    /** Keeps an answer obtained elsewhere; false when it was not kept. */
    async save(
        owner: SeriesCopyOwner,
        seriesId: string | number,
        details: XtreamSerieDetails
    ): Promise<boolean> {
        return (
            hasEpisodes(details) &&
            this.write(owner, seriesId, serializeSeriesDetails(details, owner))
        );
    }

    async write(
        owner: SeriesCopyOwner,
        seriesId: string | number,
        json: string
    ): Promise<boolean> {
        try {
            const database = await this.open();
            const transaction = database.transaction(STORE, 'readwrite');
            const done = finished(transaction);
            const store = transaction.objectStore(STORE);
            store.put({
                key: this.keyOf(owner, seriesId),
                json,
                usedAt: Date.now(),
            } satisfies SeriesCopy);
            const count = store.count();
            count.onsuccess = () => {
                const excess = count.result - MAX_SERIES_COPIES;
                if (excess <= 0) return;
                const oldest = store.index(BY_USE).getAllKeys(null, excess);
                oldest.onsuccess = () =>
                    oldest.result.forEach((key) => store.delete(key));
            };
            await done;
            return true;
        } catch {
            // The next opening asks the provider, as it would without copies.
            return false;
        }
    }

    /** Drops one source's copies, or every copy without a source. */
    async forget(playlistId?: string): Promise<void> {
        try {
            const database = await this.open();
            const transaction = database.transaction(STORE, 'readwrite');
            const done = finished(transaction);
            const store = transaction.objectStore(STORE);
            if (playlistId === undefined) {
                store.clear();
            } else {
                store.delete(
                    IDBKeyRange.bound(`${playlistId}|`, `${playlistId}|\uffff`)
                );
            }
            await done;
        } catch {
            // Without a database there is nothing to drop.
        }
    }

    private async find(
        owner: SeriesCopyOwner,
        seriesId: string | number
    ): Promise<SeriesCopy | null> {
        try {
            const database = await this.open();
            const copy = await settled<SeriesCopy | undefined>(
                database
                    .transaction(STORE)
                    .objectStore(STORE)
                    .get(this.keyOf(owner, seriesId))
            );
            return copy ?? null;
        } catch {
            return null;
        }
    }

    private keyOf(owner: SeriesCopyOwner, seriesId: string | number): string {
        return `${owner.id}|${fingerprint(owner)}|${seriesId}`;
    }

    private open(): Promise<IDBDatabase> {
        this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(DATABASE, 1);
            request.onupgradeneeded = () =>
                request.result
                    .createObjectStore(STORE, { keyPath: 'key' })
                    .createIndex(BY_USE, BY_USE);
            request.onsuccess = () => {
                const database = request.result;
                database.onversionchange = database.onclose = () => {
                    database.close();
                    this.database = null;
                };
                resolve(database);
            };
            request.onerror = () => reject(request.error);
        }).catch((error) => {
            this.database = null;
            throw error;
        });
        return this.database;
    }
}
