import http, { type IncomingHttpHeaders, type IncomingMessage } from 'http';
import https from 'https';

/** Same limit as the player's own `network-timeout`, for each server. */
const RESPONSE_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Belong to one connection, or are set by the relay itself. */
const DROPPED_HEADERS = new Set([
    'connection',
    'host',
    'keep-alive',
    'proxy-connection',
    'range',
]);

export interface VodUpstreamRequest {
    url: string;
    /** First byte wanted; the rest of the file is asked for. */
    start: number;
    headers: IncomingHttpHeaders;
    signal: AbortSignal;
}

export interface VodUpstreamAnswer {
    response: IncomingMessage;
    /** The address that answered, after the provider's redirects. */
    url: string;
}

export async function openVodUpstream(
    request: VodUpstreamRequest
): Promise<VodUpstreamAnswer> {
    let url = request.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const response = await get(url, request);
        const location = response.headers.location;
        if (!REDIRECTS.has(response.statusCode ?? 0) || !location) {
            return { response, url };
        }
        response.destroy();
        url = new URL(location, url).toString();
    }
    throw new Error('Too many redirects');
}

/** The size of the whole file, when the answer really starts at `start`. */
export function vodFileSize(
    response: IncomingMessage,
    start: number
): number | null {
    const { headers, statusCode } = response;
    if (statusCode === 206) {
        const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(
            headers['content-range'] ?? ''
        );
        return range && Number(range[1]) === start ? Number(range[2]) : null;
    }
    // Some servers answer 200 to a read from the start, yet support ranges.
    return statusCode === 200 &&
        start === 0 &&
        headers['accept-ranges'] === 'bytes'
        ? Number(headers['content-length']) || null
        : null;
}

/**
 * The player opens what Node refuses: it accepts any certificate and sloppier
 * answers. Those addresses are left to it.
 */
export function isLeftToPlayer(error: unknown): boolean {
    const code = (error as NodeJS.ErrnoException | null)?.code ?? '';
    return /^(?:HPE_|CERT_|ERR_TLS|ERR_SSL|EPROTO|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_|ERR_INVALID|ERR_UNESCAPED|INVALID_)/.test(
        code
    );
}

function get(
    url: string,
    { start, headers, signal }: VodUpstreamRequest
): Promise<IncomingMessage> {
    const forwarded = Object.fromEntries(
        Object.entries(headers).filter(([name]) => !DROPPED_HEADERS.has(name))
    );
    return new Promise((resolve, reject) => {
        const client = new URL(url).protocol === 'https:' ? https : http;
        const request = client.get(url, {
            agent: false,
            headers: { ...forwarded, range: `bytes=${start}-` },
            insecureHTTPParser: true,
            signal,
        });
        const timer = setTimeout(
            () => request.destroy(new Error('The provider did not answer')),
            RESPONSE_TIMEOUT_MS
        );
        request.once('response', (response) => {
            clearTimeout(timer);
            resolve(response);
        });
        request.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
    });
}
