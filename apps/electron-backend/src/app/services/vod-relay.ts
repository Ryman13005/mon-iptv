import { randomUUID } from 'crypto';
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'http';
import type { AddressInfo } from 'net';
import { setTimeout as delay } from 'timers/promises';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { VodRelayCacheEntry, vodRelayCacheFile } from './vod-relay-cache';
import {
    isLeftToPlayer,
    openVodUpstream,
    type VodUpstreamAnswer,
    vodFileSize,
} from './vod-relay-upstream';

const CONTAINERS = /\.(?:avi|m4v|mkv|mov|mp4|webm)$/i;
const CHUNK_BYTES = 64 * 1024;
/**
 * The player often leaves the stored beginning for another position. Wait for
 * that before asking the provider for what follows.
 */
const AFTER_STORED_DELAY_MS = 300;
/** Before the player's own 10 s limit: it is asked to come back instead. */
const PATIENCE_MS = 8_000;
/** How long an unanswered request survives the player that left it. */
const ABANDONED_MS = 3_000;

interface PendingUpstream {
    start: number;
    answer: Promise<VodUpstreamAnswer>;
    abort: AbortController;
}

interface RelayedPlayback {
    id: string;
    url: string;
    cache: VodRelayCacheEntry;
    /** Where the provider's redirects led; spares them on the next read. */
    resolvedUrl: string | null;
    pending: PendingUpstream | null;
    /** Aborts the read being served: providers often allow only one. */
    active: AbortController | null;
    /** Start of the read the provider last refused in the middle of the file. */
    refusedAt: number | null;
    /** The relay cannot open this address; the player does it alone. */
    bypass: boolean;
}

/**
 * Local relay between the embedded player and the provider, for movies and
 * episodes. Starting one in the middle takes the player three reads: the
 * beginning of the file, its index near the end, then the position itself,
 * each behind the provider's redirects. The relay keeps the first two on disk
 * and remembers the redirects, which leaves a single wait.
 *
 * It listens on the loopback interface only, and serves only the addresses
 * the app registered, under a random name.
 */
export class VodRelay {
    private server: Server | null = null;
    private port: number | null = null;
    private readonly playbacks = new Map<string, RelayedPlayback>();

    constructor(
        private readonly cacheDirectory: () => string,
        private readonly patienceMs = PATIENCE_MS
    ) {}

    /** Until it listens, playbacks simply keep their own address. */
    start(): void {
        if (this.server) {
            return;
        }
        const server = createServer((request, response) => {
            void this.handle(request, response);
        });
        this.server = server;
        server.on('error', () => {
            this.server = null;
            this.port = null;
        });
        server.listen(0, '127.0.0.1', () => {
            this.port = (server.address() as AddressInfo).port;
        });
        server.unref();
    }

    /** The playback the engine should open for `owner`. */
    route(
        owner: string,
        playback: ResolvedPortalPlayback
    ): ResolvedPortalPlayback {
        if (this.port === null || !isRelayedPlayback(playback)) {
            this.release(owner);
            return playback;
        }
        const current = this.playbacks.get(owner);
        if (current?.url === playback.streamUrl) {
            // An automatic retry: a remembered address may have expired.
            current.resolvedUrl = null;
            current.refusedAt = null;
        } else {
            this.release(owner);
            this.playbacks.set(owner, {
                id: randomUUID(),
                url: playback.streamUrl,
                cache: new VodRelayCacheEntry(
                    vodRelayCacheFile(this.cacheDirectory(), playback.streamUrl)
                ),
                resolvedUrl: null,
                pending: null,
                active: null,
                refusedAt: null,
                bypass: false,
            });
        }
        return { ...playback, streamUrl: this.localUrl(owner) };
    }

    isRelaying(owner: string): boolean {
        return this.playbacks.has(owner);
    }

    /** Whether the provider refused to go on, and has not changed its mind. */
    isRefused(owner: string): boolean {
        return (this.playbacks.get(owner)?.refusedAt ?? null) !== null;
    }

    /** The viewer asked for another position: it deserves a fresh try. */
    onUserSeek(owner: string): void {
        const playback = this.playbacks.get(owner);
        if (playback) {
            playback.refusedAt = null;
        }
    }

    /** The provider's address for what the engine reports it is playing. */
    originalUrl(owner: string, url: string): string {
        const playback = this.playbacks.get(owner);
        return playback && url === this.localUrl(owner) ? playback.url : url;
    }

    release(owner: string): void {
        const playback = this.playbacks.get(owner);
        if (!playback) {
            return;
        }
        this.playbacks.delete(owner);
        playback.active?.abort();
        dropPending(playback);
        void playback.cache.save();
    }

    stop(): void {
        [...this.playbacks.keys()].forEach((owner) => this.release(owner));
        this.server?.close();
        this.server?.closeAllConnections();
        this.server = null;
        this.port = null;
    }

    private localUrl(owner: string): string {
        const id = this.playbacks.get(owner)?.id;
        return `http://127.0.0.1:${this.port}/${id}`;
    }

    private async handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        response.on('error', () => undefined);
        const playback = [...this.playbacks.values()].find(
            ({ id }) => request.url === `/${id}`
        );
        const range = /^bytes=(\d+)-$/.exec(
            request.headers.range ?? 'bytes=0-'
        );
        if (!playback || request.method !== 'GET' || !range) {
            response.writeHead(playback ? 400 : 404).end();
            return;
        }
        if (playback.bypass) {
            redirect(response, playback.url);
            return;
        }
        const start = Number(range[1]);
        if (playback.refusedAt !== null && playback.refusedAt !== start) {
            // Refused where it was, mpv looks for the end of the file. Serving
            // that would make it look like the episode is over.
            response.writeHead(503).end();
            return;
        }
        playback.active?.abort();
        const active = new AbortController();
        playback.active = active;
        response.on('close', () => active.abort());
        try {
            await this.serve(playback, request, response, {
                start,
                signal: active.signal,
            });
        } catch (error) {
            if (!response.headersSent && !active.signal.aborted && start > 0) {
                playback.refusedAt = start;
            }
            if (response.headersSent || active.signal.aborted) {
                // The player sees a dropped connection, as it would without
                // the relay, and asks again from where it stopped.
                response.destroy();
            } else if (isLeftToPlayer(error)) {
                playback.bypass = true;
                redirect(response, playback.url);
            } else {
                response.writeHead(502).end();
            }
        } finally {
            playback.cache.scheduleSave();
        }
    }

    private async serve(
        playback: RelayedPlayback,
        request: IncomingMessage,
        response: ServerResponse,
        read: { start: number; signal: AbortSignal }
    ): Promise<void> {
        const { cache } = playback;
        await cache.ready;
        let position = read.start;
        const stored = cache.read(position);
        const info = cache.fileInfo;
        if (stored && info) {
            response.writeHead(206, {
                'accept-ranges': 'bytes',
                'content-length': info.size - position,
                'content-range': `bytes ${position}-${info.size - 1}/${info.size}`,
                ...(info.contentType
                    ? { 'content-type': info.contentType }
                    : {}),
            });
            for (let at = 0; at < stored.length; at += CHUNK_BYTES) {
                await send(
                    response,
                    stored.subarray(at, at + CHUNK_BYTES),
                    read.signal
                );
            }
            position += stored.length;
            if (position >= info.size) {
                response.end();
                return;
            }
            await delay(AFTER_STORED_DELAY_MS, undefined, {
                signal: read.signal,
            });
        }

        const pending = this.ask(playback, request, position);
        const answer = await Promise.race([
            pending.answer,
            waitOrLeave(
                response,
                pending,
                playback,
                this.patienceMs,
                read.signal
            ),
        ]);
        if (!answer) {
            redirect(response, `/${playback.id}`);
            return;
        }
        playback.pending = null;
        const upstream = answer.response;
        read.signal.addEventListener('abort', () => upstream.destroy());
        if (read.signal.aborted) {
            upstream.destroy();
            return;
        }

        const size = vodFileSize(upstream, position);
        if (position > 0) {
            playback.refusedAt = size === null ? position : null;
        }
        const unchanged =
            size === null ||
            cache.confirm({
                size,
                contentType: upstream.headers['content-type'] ?? null,
            });
        if (response.headersSent && (size === null || !unchanged)) {
            upstream.destroy();
            throw new Error('The provider sent another file');
        }
        if (!response.headersSent) {
            if (position > 0 && upstream.headers['content-length'] === '0') {
                // An empty "success" is how a busy provider refuses.
                upstream.destroy();
                response.writeHead(503).end();
                return;
            }
            response.writeHead(
                upstream.statusCode ?? 502,
                relayedHeaders(upstream)
            );
        }
        const record = size === null ? null : cache.recorder(position);
        for await (const chunk of upstream as AsyncIterable<Buffer>) {
            record?.(chunk);
            await send(response, chunk, read.signal);
        }
        if (!upstream.complete) {
            throw new Error('The provider closed the connection');
        }
        response.end();
    }

    /** The provider's answer from `start` on, shared with a patient retry. */
    private ask(
        playback: RelayedPlayback,
        request: IncomingMessage,
        start: number
    ): PendingUpstream {
        if (playback.pending?.start === start) {
            return playback.pending;
        }
        dropPending(playback);
        const abort = new AbortController();
        const open = (url: string) =>
            openVodUpstream({
                url,
                start,
                headers: request.headers,
                signal: abort.signal,
            });
        const answer = (async () => {
            const known = playback.resolvedUrl;
            if (known) {
                const direct = await open(known).catch(() => null);
                if (direct && vodFileSize(direct.response, start) !== null) {
                    return direct;
                }
                // Expired or for one use only: ask the provider again.
                direct?.response.destroy();
                playback.resolvedUrl = null;
            }
            const resolved = await open(playback.url);
            if (
                resolved.url !== playback.url &&
                vodFileSize(resolved.response, start) !== null
            ) {
                playback.resolvedUrl = resolved.url;
            }
            return resolved;
        })();
        answer.catch(() => undefined);
        playback.pending = { start, answer, abort };
        return playback.pending;
    }
}

export function isRelayedPlayback(playback: ResolvedPortalPlayback): boolean {
    if (playback.isLive ?? !playback.contentInfo) {
        return false;
    }
    // FFmpeg would send even loopback requests through a configured proxy.
    if (process.env['http_proxy'] || !URL.canParse(playback.streamUrl)) {
        return false;
    }
    const { protocol, pathname } = new URL(playback.streamUrl);
    return /^https?:$/.test(protocol) && CONTAINERS.test(pathname);
}

/**
 * Null once the provider has kept the player waiting for almost as long as it
 * accepts to. When the player leaves first, its request is given up later:
 * the player may come back for the same position.
 */
async function waitOrLeave(
    response: ServerResponse,
    pending: PendingUpstream,
    playback: RelayedPlayback,
    patienceMs: number,
    signal: AbortSignal
): Promise<null> {
    const leave = () => {
        setTimeout(() => {
            if (playback.pending === pending && playback.active?.signal.aborted)
                dropPending(playback);
        }, ABANDONED_MS).unref();
    };
    signal.addEventListener('abort', leave, { once: true });
    await delay(patienceMs, undefined, { signal });
    if (response.headersSent) {
        await new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(signal.reason))
        );
    }
    return null;
}

function dropPending(playback: RelayedPlayback): void {
    const { pending } = playback;
    playback.pending = null;
    pending?.abort.abort();
}

function redirect(response: ServerResponse, location: string): void {
    response.writeHead(307, { location, 'content-length': 0 }).end();
}

function relayedHeaders({ headers }: IncomingMessage): Record<string, string> {
    return Object.fromEntries(
        [
            'accept-ranges',
            'content-length',
            'content-range',
            'content-type',
        ].flatMap((name) => {
            const value = headers[name];
            return typeof value === 'string' ? [[name, value]] : [];
        })
    );
}

/** Resolves once the player has room for more. */
function send(
    response: ServerResponse,
    chunk: Buffer,
    signal: AbortSignal
): Promise<void> {
    signal.throwIfAborted();
    if (response.write(chunk)) {
        return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
        const settle = () => {
            response.off('drain', settle);
            signal.removeEventListener('abort', settle);
            if (signal.aborted) {
                reject(signal.reason);
            } else {
                resolve();
            }
        };
        response.on('drain', settle);
        signal.addEventListener('abort', settle);
    });
}
