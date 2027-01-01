import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';
import { hasEpisodes } from '../services/xtream-series-copies.service';

/** The provider answered, but not with a series. */
export class NoSeriesAnswerError extends Error {
    override readonly name = 'NoSeriesAnswerError';
}

export interface SeriesDetailsLoad {
    /** Asks the provider. */
    readonly request: () => Promise<XtreamSerieDetails>;
    readonly serialize: (details: XtreamSerieDetails) => string;
    readonly readCopy: () => Promise<string | null>;
    readonly writeCopy: (json: string) => Promise<unknown>;
    /** False once the user left the page or opened another series. */
    readonly isCurrent: () => boolean;
    readonly show: (details: XtreamSerieDetails) => void;
    readonly retryDelayMs: number;
}

/** An aborted request or a refusal (HTTP 4xx) would only be repeated. */
function isWorthRetrying(error: unknown): boolean {
    const { name, status } = (error ?? {}) as {
        name?: string;
        status?: unknown;
    };
    return (
        name !== 'AbortError' &&
        !(typeof status === 'number' && status >= 400 && status < 500)
    );
}

async function requestDetails({
    request,
}: SeriesDetailsLoad): Promise<XtreamSerieDetails> {
    const details = await request();
    // An overloaded panel answers `[]`; the page would wait on it for ever.
    if (!details?.info) {
        throw new NoSeriesAnswerError('The source did not return this series.');
    }
    return details;
}

async function requestWithRetry(
    load: SeriesDetailsLoad
): Promise<XtreamSerieDetails> {
    try {
        return await requestDetails(load);
    } catch (error) {
        if (!load.isCurrent() || !isWorthRetrying(error)) {
            throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, load.retryDelayMs));
        if (!load.isCurrent()) {
            throw error;
        }
        return requestDetails(load);
    }
}

/**
 * Shows the saved copy of a series at once and the provider's answer when it
 * arrives, unless both say the same: showing it again would only make the
 * page flicker. Rejects only when there is nothing to show.
 */
export async function loadSeriesDetails(
    load: SeriesDetailsLoad
): Promise<void> {
    let answered = false;
    let shown: string | null = null;
    const copyShown = load
        .readCopy()
        .then((json) => {
            if (json === null || answered || !load.isCurrent()) {
                return false;
            }
            const details = JSON.parse(json) as XtreamSerieDetails;
            shown = json;
            load.show(details);
            return true;
        })
        .catch(() => false);

    let details: XtreamSerieDetails;
    try {
        details = await requestWithRetry(load);
    } catch (error) {
        if (await copyShown) {
            return;
        }
        throw error;
    }

    // Only answers with episodes are saved, so an empty one is a hiccup of
    // the provider whenever a copy exists.
    if (!hasEpisodes(details)) {
        if (!(await copyShown) && load.isCurrent()) {
            load.show(details);
        }
        return;
    }

    answered = true;
    const json = load.serialize(details);
    void load.writeCopy(json);
    if (load.isCurrent() && json !== shown) {
        load.show(details);
    }
}
