import { createHash } from 'crypto';
import {
    mkdir,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    utimes,
    writeFile,
} from 'fs/promises';
import path from 'path';

/** Start of the file kept: container header, and an index stored up front. */
export const VOD_RELAY_HEAD_BYTES = 4 * 1024 * 1024;
/** How close to the end a read must start to be taken for an index read. */
export const VOD_RELAY_TAIL_WINDOW_BYTES = 16 * 1024 * 1024;
const TAIL_SEGMENT_BYTES = 4 * 1024 * 1024;
const MAX_TAIL_SEGMENTS = 2;
const MAX_CACHE_BYTES = 300 * 1024 * 1024;
const SAVE_DELAY_MS = 1_000;

interface Segment {
    start: number;
    length: number;
    limit: number;
    chunks: Buffer[];
}

interface StoredHeader {
    version: 1;
    size: number;
    contentType: string | null;
    segments: { start: number; length: number }[];
}

/** The file behind an address, as the provider announced it. */
export interface VodRelayFileInfo {
    size: number;
    contentType: string | null;
}

/**
 * The parts of one movie or episode a player reads before it can start: the
 * beginning, and the index near the end. Kept on disk so that resuming it
 * later only asks the provider for the video itself.
 */
export class VodRelayCacheEntry {
    private info: VodRelayFileInfo | null = null;
    private segments: Segment[] = [];
    private dirty = false;
    private saveTimer: NodeJS.Timeout | null = null;
    private saving: Promise<void> = Promise.resolve();
    readonly ready: Promise<void>;

    constructor(private readonly file: string) {
        this.ready = this.load();
    }

    get fileInfo(): VodRelayFileInfo | null {
        return this.info;
    }

    /** The stored bytes from `position` on, or null when none are. */
    read(position: number): Buffer | null {
        const segment = this.find(position, false);
        if (!segment) {
            return null;
        }
        return this.bytes(segment).subarray(position - segment.start);
    }

    /**
     * Compare with what the provider just announced. False when the file was
     * replaced there: everything stored belonged to the old one. Only the size
     * counts: the servers of one provider date the same file differently.
     */
    confirm(info: VodRelayFileInfo): boolean {
        const known = this.info;
        const same = known === null || known.size === info.size;
        if (!same) {
            this.segments = [];
        }
        if (!same || known === null) {
            this.info = info;
            this.dirty = true;
        }
        return same;
    }

    /**
     * Where to record a read that starts at `position`; null when that part
     * is not worth keeping.
     */
    recorder(position: number): ((chunk: Buffer) => void) | null {
        if (!this.info) {
            return null;
        }
        let segment = this.find(position, true);
        if (!segment) {
            const isHead = position === 0;
            const tails = this.segments.filter(({ start }) => start > 0);
            if (
                !isHead &&
                (position < this.info.size - VOD_RELAY_TAIL_WINDOW_BYTES ||
                    tails.length >= MAX_TAIL_SEGMENTS)
            ) {
                return null;
            }
            segment = {
                start: position,
                length: 0,
                limit: isHead ? VOD_RELAY_HEAD_BYTES : TAIL_SEGMENT_BYTES,
                chunks: [],
            };
            this.segments.push(segment);
        }
        const target = segment;
        let offset = position;
        return (chunk) => {
            const end = target.start + target.length;
            const fresh = chunk.subarray(Math.max(0, end - offset));
            offset += chunk.length;
            const room = target.limit - target.length;
            if (fresh.length === 0 || room <= 0) {
                return;
            }
            // A copy: the chunk may be a view on a much larger pooled buffer.
            const kept = Buffer.from(fresh.subarray(0, room));
            target.chunks.push(kept);
            target.length += kept.length;
            this.dirty = true;
            if (target.length >= target.limit) {
                this.scheduleSave();
            }
        };
    }

    scheduleSave(): void {
        if (!this.dirty || this.saveTimer !== null) {
            return;
        }
        this.saveTimer = setTimeout(() => {
            this.saveTimer = null;
            void this.save();
        }, SAVE_DELAY_MS);
        this.saveTimer.unref();
    }

    save(): Promise<void> {
        this.saving = this.saving
            .then(() => this.write())
            .catch(() => {
                // A full or read-only disk only costs the faster next start.
            });
        return this.saving;
    }

    private find(position: number, orAtEnd: boolean): Segment | null {
        return (
            this.segments.find(
                ({ start, length }) =>
                    position >= start &&
                    (position < start + length ||
                        (orAtEnd && length > 0 && position === start + length))
            ) ?? null
        );
    }

    private bytes(segment: Segment): Buffer {
        if (segment.chunks.length !== 1) {
            segment.chunks = [Buffer.concat(segment.chunks)];
        }
        return segment.chunks[0];
    }

    private async load(): Promise<void> {
        try {
            const content = await readFile(this.file);
            const headerEnd = content.indexOf('\n');
            const header = JSON.parse(
                content.subarray(0, headerEnd).toString('utf8')
            ) as StoredHeader;
            const total = header.segments.reduce(
                (sum, { length }) => sum + length,
                0
            );
            if (
                header.version !== 1 ||
                !(header.size > 0) ||
                content.length !== headerEnd + 1 + total
            ) {
                return;
            }
            let offset = headerEnd + 1;
            this.segments = header.segments.map(({ start, length }) => {
                const data = content.subarray(offset, offset + length);
                offset += length;
                return {
                    start,
                    length,
                    limit:
                        start === 0 ? VOD_RELAY_HEAD_BYTES : TAIL_SEGMENT_BYTES,
                    chunks: [data],
                };
            });
            this.info = {
                size: header.size,
                contentType: header.contentType,
            };
            const now = new Date();
            await utimes(this.file, now, now);
        } catch {
            // Never opened before, or unreadable: start without it.
        }
    }

    private async write(): Promise<void> {
        if (!this.dirty || !this.info) {
            return;
        }
        this.dirty = false;
        const kept = this.segments.filter(({ length }) => length > 0);
        const header: StoredHeader = {
            version: 1,
            ...this.info,
            segments: kept.map(({ start, length }) => ({ start, length })),
        };
        const content = Buffer.concat([
            Buffer.from(`${JSON.stringify(header)}\n`),
            ...kept.map((segment) => this.bytes(segment)),
        ]);
        const directory = path.dirname(this.file);
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const temporary = `${this.file}.tmp`;
        await writeFile(temporary, content, { mode: 0o600 });
        await rename(temporary, this.file);
        await pruneVodRelayCache(directory);
    }
}

/** The address carries the account, so only its digest names the file. */
export function vodRelayCacheFile(directory: string, url: string): string {
    const digest = createHash('sha256').update(url).digest('hex');
    return path.join(directory, `${digest}.part`);
}

/** Drop the titles opened longest ago once the folder gets too big. */
export async function pruneVodRelayCache(
    directory: string,
    maxBytes = MAX_CACHE_BYTES
): Promise<void> {
    const names = (await readdir(directory)).filter((name) =>
        name.endsWith('.part')
    );
    const files = await Promise.all(
        names.map(async (name) => {
            const file = path.join(directory, name);
            const { size, mtimeMs } = await stat(file);
            return { file, size, mtimeMs };
        })
    );
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    let total = 0;
    for (const { file, size } of files) {
        total += size;
        if (total > maxBytes) {
            await rm(file, { force: true });
        }
    }
}
