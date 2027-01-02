import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import http, { type IncomingMessage, type ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import path from 'path';
import { isRelayedPlayback, VodRelay } from './vod-relay';
import { pruneVodRelayCache, vodRelayCacheFile } from './vod-relay-cache';

const MB = 1024 * 1024;
const OWNER = 'session-1';

function file(size: number, seed: number): Buffer {
    const data = Buffer.alloc(size);
    for (let at = 0; at < size; at += 4) {
        data.writeUInt32LE((at * 31 + seed) >>> 0, at);
    }
    return data;
}

describe('VodRelay', () => {
    let directory: string;
    let provider: http.Server;
    let base: string;
    let content: Buffer;
    let asked: string[];
    let closed: string[];
    /** Takes over the provider's answer; true when it did. */
    let answer: (req: IncomingMessage, res: ServerResponse) => boolean;
    let relay: VodRelay;

    beforeEach(async () => {
        directory = mkdtempSync(path.join(tmpdir(), 'vod-relay-'));
        content = file(24 * MB, 1);
        asked = [];
        closed = [];
        answer = () => false;
        provider = http.createServer((req, res) => {
            const line = `${req.url} ${req.headers.range}`;
            asked.push(line);
            res.on('close', () => closed.push(line));
            if (answer(req, res)) {
                return;
            }
            if (req.url?.startsWith('/series/')) {
                res.writeHead(302, { location: '/file.mkv?token=a' }).end();
                return;
            }
            const start = Number(/\d+/.exec(req.headers.range ?? '')?.[0] ?? 0);
            res.writeHead(206, {
                'content-type': 'video/x-matroska',
                'content-length': content.length - start,
                'content-range': `bytes ${start}-${content.length - 1}/${content.length}`,
            });
            res.end(content.subarray(start));
        });
        await new Promise<void>((done) =>
            provider.listen(0, '127.0.0.1', done)
        );
        base = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
        relay = await started();
    });

    afterEach(async () => {
        relay.stop();
        provider.closeAllConnections();
        await new Promise((done) => provider.close(done));
        await settle(50);
        rmSync(directory, { recursive: true, force: true });
    });

    const settle = (ms: number) => new Promise((done) => setTimeout(done, ms));

    async function started(patienceMs?: number): Promise<VodRelay> {
        const created = new VodRelay(() => directory, patienceMs);
        created.start();
        while (created.route('probe', episode()).streamUrl === url()) {
            await settle(5);
        }
        created.release('probe');
        return created;
    }

    const url = () => `${base}/series/user/pass/1.mkv`;
    const episode = (streamUrl = url()): ResolvedPortalPlayback => ({
        streamUrl,
        title: 'Episode',
        isLive: false,
    });

    /** Reads `length` bytes from `start` like the player: then hangs up. */
    function read(
        address: string,
        start: number,
        length: number
    ): Promise<{ status: number; body: Buffer; location?: string }> {
        return new Promise((resolve, reject) => {
            const request = http.get(
                address,
                {
                    agent: false,
                    headers: { range: `bytes=${start}-`, 'user-agent': 'TV' },
                },
                (response) => {
                    const chunks: Buffer[] = [];
                    let size = 0;
                    const finish = () => {
                        resolve({
                            status: response.statusCode ?? 0,
                            body: Buffer.concat(chunks).subarray(0, length),
                            location: response.headers.location,
                        });
                        response.destroy();
                    };
                    response.on('data', (chunk: Buffer) => {
                        chunks.push(chunk);
                        size += chunk.length;
                        if (size >= length) {
                            finish();
                        }
                    });
                    response.on('end', finish);
                    response.on('error', () => undefined);
                }
            );
            request.on('error', reject);
        });
    }

    const same = (start: number, body: Buffer) =>
        body.length > 0 &&
        body.equals(content.subarray(start, start + body.length));

    it('relays movies and episodes only', () => {
        const contentInfo = {
            playlistId: 'p',
            contentXtreamId: 1,
            contentType: 'vod' as const,
        };
        expect(isRelayedPlayback(episode())).toBe(true);
        expect(
            isRelayedPlayback({ ...episode(), isLive: undefined, contentInfo })
        ).toBe(true);
        expect(isRelayedPlayback({ ...episode(), isLive: undefined })).toBe(
            false
        );
        expect(isRelayedPlayback({ ...episode(), isLive: true })).toBe(false);
        for (const other of [
            `${base}/movie/u/p/1.m3u8`,
            `${base}/movie/u/p/1.ts`,
            'file:///C:/films/1.mkv',
            'C:\\films\\1.mkv',
        ]) {
            expect(isRelayedPlayback(episode(other))).toBe(false);
        }
    });

    it('serves the same bytes, and asks for the redirect only once', async () => {
        const { streamUrl } = relay.route(OWNER, episode());
        expect(streamUrl).not.toContain('pass');
        expect(relay.originalUrl(OWNER, streamUrl)).toBe(url());

        const first = await read(streamUrl, 0, MB);
        const second = await read(streamUrl, 10 * MB, MB);

        expect(first.status).toBe(206);
        expect(same(0, first.body)).toBe(true);
        expect(same(10 * MB, second.body)).toBe(true);
        expect(asked).toEqual([
            '/series/user/pass/1.mkv bytes=0-',
            '/file.mkv?token=a bytes=0-',
            `/file.mkv?token=a bytes=${10 * MB}-`,
        ]);
    });

    it('resumes a known episode with a single read from the provider', async () => {
        const index = content.length - MB;
        let { streamUrl } = relay.route(OWNER, episode());
        await read(streamUrl, 0, 2 * MB);
        await read(streamUrl, index, MB);
        relay.release(OWNER);
        await settle(300);
        relay.stop();

        relay = await started();
        asked.length = 0;
        ({ streamUrl } = relay.route(OWNER, episode()));
        const head = await read(streamUrl, 0, MB);
        const tail = await read(streamUrl, index, MB);
        expect(same(0, head.body)).toBe(true);
        expect(same(index, tail.body)).toBe(true);
        expect(asked).toEqual([]);

        const video = await read(streamUrl, 12 * MB, MB);
        expect(same(12 * MB, video.body)).toBe(true);
        expect(asked).toEqual([
            `/series/user/pass/1.mkv bytes=${12 * MB}-`,
            `/file.mkv?token=a bytes=${12 * MB}-`,
        ]);
    });

    it('goes on with the provider where the stored beginning stops', async () => {
        let { streamUrl } = relay.route(OWNER, episode());
        await read(streamUrl, 0, 2 * MB);
        relay.release(OWNER);
        await settle(300);
        ({ streamUrl } = relay.route(OWNER, episode()));

        const { body } = await read(streamUrl, 0, 8 * MB);

        expect(body.length).toBe(8 * MB);
        expect(same(0, body)).toBe(true);
    });

    it('closes the previous read at the provider before the next one', async () => {
        const { streamUrl } = relay.route(OWNER, episode());
        const open = http.get(streamUrl, { agent: false });
        open.on('error', () => undefined);
        await new Promise((done) => open.once('response', done));

        await read(streamUrl, 10 * MB, MB);

        expect(closed).toContain('/file.mkv?token=a bytes=0-');
        open.destroy();
    });

    it('passes refusals on', async () => {
        const { streamUrl } = relay.route(OWNER, episode());
        answer = (_, res) => {
            res.writeHead(403).end();
            return true;
        };
        expect((await read(streamUrl, 0, 1)).status).toBe(403);

        answer = (_, res) => {
            res.writeHead(200, { 'content-length': 0 }).end();
            return true;
        };
        expect(await read(streamUrl, 0, 1)).toMatchObject({
            status: 200,
            body: Buffer.alloc(0),
        });
        // In the middle of a file an empty answer must not pass for its end.
        expect((await read(streamUrl, 9 * MB, 1)).status).toBe(503);
        expect(readdirSync(directory)).toEqual([]);
    });

    it('serves nothing else once the provider refused to go on', async () => {
        const { streamUrl } = relay.route(OWNER, episode());
        await read(streamUrl, 0, 2 * MB);
        answer = (_, res) => {
            res.writeHead(200, { 'content-length': 0 }).end();
            return true;
        };
        expect(relay.isRefused(OWNER)).toBe(false);
        expect((await read(streamUrl, 6 * MB, 1)).status).toBe(503);
        expect(relay.isRefused(OWNER)).toBe(true);
        answer = () => false;

        // mpv then looks at the end of the file, or at the stored beginning.
        expect((await read(streamUrl, 23 * MB, 1)).status).toBe(503);
        expect((await read(streamUrl, 0, 1)).status).toBe(503);
        // The same position may still succeed, and so may a seek or a retry.
        expect((await read(streamUrl, 6 * MB, 1)).status).toBe(206);
        expect(relay.isRefused(OWNER)).toBe(false);

        answer = (_, res) => {
            res.destroy();
            return true;
        };
        expect((await read(streamUrl, 6 * MB, 1)).status).toBe(502);
        expect(relay.isRefused(OWNER)).toBe(true);
        relay.onUserSeek(OWNER);
        expect(relay.isRefused(OWNER)).toBe(false);
        await read(streamUrl, 6 * MB, 1);
        expect(relay.route(OWNER, episode()).streamUrl).toBe(streamUrl);
        expect(relay.isRefused(OWNER)).toBe(false);
    });

    it('asks the provider again when the remembered address expired', async () => {
        const { streamUrl } = relay.route(OWNER, episode());
        await read(streamUrl, 0, MB);
        let uses = 0;
        answer = (req, res) => {
            if (!req.url?.startsWith('/file') || uses++ > 0) {
                return false;
            }
            res.writeHead(403).end();
            return true;
        };

        const { status, body } = await read(streamUrl, 9 * MB, MB);

        expect(status).toBe(206);
        expect(same(9 * MB, body)).toBe(true);
    });

    it('forgets what it stored of a file the provider replaced', async () => {
        let { streamUrl } = relay.route(OWNER, episode());
        await read(streamUrl, 0, 2 * MB);
        relay.release(OWNER);
        await settle(300);
        content = file(25 * MB, 7);
        ({ streamUrl } = relay.route(OWNER, episode()));

        const middle = await read(streamUrl, 9 * MB, MB);
        const head = await read(streamUrl, 0, MB);

        expect(same(9 * MB, middle.body)).toBe(true);
        expect(same(0, head.body)).toBe(true);
    });

    it('sends the player back while a slow provider has not answered', async () => {
        relay.stop();
        relay = await started(50);
        answer = (_, res) => {
            setTimeout(() => {
                res.writeHead(206, {
                    'content-length': content.length,
                    'content-range': `bytes 0-${content.length - 1}/${content.length}`,
                });
                res.end(content);
            }, 120);
            return true;
        };
        const { streamUrl } = relay.route(OWNER, episode());

        let result = await read(streamUrl, 0, MB);
        let rounds = 0;
        while (result.status === 307) {
            rounds += 1;
            expect(new URL(result.location ?? '', streamUrl).href).toBe(
                streamUrl
            );
            result = await read(streamUrl, 0, MB);
        }

        expect(rounds).toBeGreaterThan(0);
        expect(same(0, result.body)).toBe(true);
        expect(asked).toHaveLength(1);
    });

    it('leaves to the player an address Node cannot open', async () => {
        const secure = url().replace('http:', 'https:');
        const { streamUrl } = relay.route(OWNER, episode(secure));

        expect(await read(streamUrl, 0, 1)).toMatchObject({
            status: 307,
            location: secure,
        });
    });

    it('answers only for the playbacks the app opened', async () => {
        const { streamUrl } = relay.route(OWNER, episode());
        expect((await read(`${streamUrl}x`, 0, 1)).status).toBe(404);
        relay.release(OWNER);
        expect((await read(streamUrl, 0, 1)).status).toBe(404);
        expect(asked).toEqual([]);
    });

    it('keeps the titles opened last once the folder is full', async () => {
        for (const name of ['a', 'b']) {
            const { streamUrl } = relay.route(
                OWNER,
                episode(`${base}/movie/${name}.mkv`)
            );
            await read(streamUrl, 0, 2 * MB);
            relay.release(OWNER);
            await settle(300);
        }
        const before = readdirSync(directory);
        expect(before).toHaveLength(2);

        await pruneVodRelayCache(directory, 3 * MB);

        expect(readdirSync(directory)).toEqual([
            path.basename(vodRelayCacheFile(directory, `${base}/movie/b.mkv`)),
        ]);
    });
});
