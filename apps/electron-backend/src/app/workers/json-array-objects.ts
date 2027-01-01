const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_ARRAY = 0x5b;
const CLOSE_ARRAY = 0x5d;
const OPEN_OBJECT = 0x7b;
const CLOSE_OBJECT = 0x7d;
/** Space, line breaks, tab and the three bytes of a UTF-8 BOM. */
const BEFORE_ARRAY = new Set([0x20, 0x0a, 0x0d, 0x09, 0xef, 0xbb, 0xbf]);

/**
 * Cuts a JSON array of objects into those objects while it is still arriving,
 * so a list of hundreds of megabytes is never held in memory. Works on bytes:
 * every delimiter is ASCII, which no multi-byte UTF-8 character contains.
 */
export class JsonArrayObjects {
    private depth = 0;
    private closed = false;
    private inString = false;
    private escaped = false;
    private inObject = false;
    private pending: Buffer[] = [];

    /** Returns the objects this chunk completes; unreadable ones are left out. */
    push(chunk: Buffer): Record<string, unknown>[] {
        const objects: Record<string, unknown>[] = [];
        let start = 0;

        for (let index = 0; index < chunk.length; index += 1) {
            const byte = chunk[index];
            if (this.inString) {
                if (this.escaped) this.escaped = false;
                else if (byte === BACKSLASH) this.escaped = true;
                else if (byte === QUOTE) this.inString = false;
                continue;
            }
            if (this.depth === 0) {
                if (BEFORE_ARRAY.has(byte)) continue;
                if (byte !== OPEN_ARRAY || this.closed) {
                    throw new Error('The source did not return a list.');
                }
                this.depth = 1;
                continue;
            }
            if (byte === QUOTE) {
                this.inString = true;
            } else if (byte === OPEN_OBJECT || byte === OPEN_ARRAY) {
                if (this.depth === 1 && byte === OPEN_OBJECT) {
                    this.inObject = true;
                    start = index;
                }
                this.depth += 1;
            } else if (byte === CLOSE_OBJECT || byte === CLOSE_ARRAY) {
                this.depth -= 1;
                if (this.depth === 1 && this.inObject) {
                    this.inObject = false;
                    this.pending.push(chunk.subarray(start, index + 1));
                    const text = Buffer.concat(this.pending).toString('utf8');
                    this.pending = [];
                    try {
                        objects.push(JSON.parse(text));
                    } catch {
                        // One broken entry must not cost all the others.
                    }
                } else if (this.depth === 0) {
                    this.closed = true;
                }
            }
        }
        if (this.inObject) {
            this.pending.push(Buffer.from(chunk.subarray(start)));
        }
        return objects;
    }

    /** A connection cut halfway must not pass for a shorter list. */
    assertComplete(): void {
        if (!this.closed) {
            throw new Error('The source returned an unfinished list.');
        }
    }
}
