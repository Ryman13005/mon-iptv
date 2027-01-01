import type { Readable } from 'node:stream';
import {
    XTREAM_CLIENT_USER_AGENT,
    XtreamCodeActions,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';
import { requestWithValidatedRedirects } from '../util/validated-axios';
import { buildXtreamApiUrl } from '../util/xtream-api-url';
import { JsonArrayObjects } from './json-array-objects';

/** Some providers need most of a minute to put a whole list together. */
const SILENCE_LIMIT_MS = 120_000;

export interface XtreamCatalogConnection {
    serverUrl: string;
    username: string;
    password: string;
    userAgent?: string;
}

const ACTIONS = {
    live: {
        categories: XtreamCodeActions.GetLiveCategories,
        content: XtreamCodeActions.GetLiveStreams,
    },
    movie: {
        categories: XtreamCodeActions.GetVodCategories,
        content: XtreamCodeActions.GetVodStreams,
    },
    series: {
        categories: XtreamCodeActions.GetSeriesCategories,
        content: XtreamCodeActions.GetSeries,
    },
} as const;

/** Yields the provider's list in the pieces it arrives in. */
export async function* downloadXtreamList(
    connection: XtreamCatalogConnection,
    type: XtreamContentType,
    list: 'categories' | 'content',
    silenceLimitMs = SILENCE_LIMIT_MS
): AsyncGenerator<Record<string, unknown>[]> {
    const url = buildXtreamApiUrl(connection.serverUrl, {
        username: connection.username,
        password: connection.password,
        action: ACTIONS[type][list],
    });
    const response = await requestWithValidatedRedirects<Readable>(
        url.toString(),
        {
            method: 'GET',
            headers: {
                'User-Agent':
                    connection.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
                Accept: 'application/json',
            },
            responseType: 'stream',
            timeout: silenceLimitMs,
        },
        { allowPrivateNetworks: true }
    );
    const body = response.data;
    const silence = setTimeout(
        () => body.destroy(new Error('The source stopped answering.')),
        silenceLimitMs
    );

    try {
        const objects = new JsonArrayObjects();
        for await (const chunk of body) {
            silence.refresh();
            yield objects.push(chunk as Buffer);
            silence.refresh();
        }
        objects.assertComplete();
    } finally {
        clearTimeout(silence);
        body.destroy();
    }
}
