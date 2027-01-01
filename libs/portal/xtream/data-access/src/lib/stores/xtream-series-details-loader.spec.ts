import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';
import {
    loadSeriesDetails,
    NoSeriesAnswerError,
    type SeriesDetailsLoad,
} from './xtream-series-details-loader';

function series(name: string, episodes = 1): XtreamSerieDetails {
    return {
        info: { name },
        seasons: [],
        episodes: {
            '1': Array.from({ length: episodes }, (_, id) => ({ id })),
        },
    } as unknown as XtreamSerieDetails;
}

function setup(overrides: Partial<SeriesDetailsLoad> = {}) {
    const load = {
        request: jest.fn().mockResolvedValue(series('Fresh')),
        serialize: (details: XtreamSerieDetails) => JSON.stringify(details),
        readCopy: jest.fn().mockResolvedValue(null),
        writeCopy: jest.fn().mockResolvedValue(undefined),
        isCurrent: () => true,
        show: jest.fn(),
        retryDelayMs: 0,
        ...overrides,
    };
    const names = () =>
        (load.show as jest.Mock).mock.calls.map(([shown]) => shown.info.name);
    return { load, names };
}

const copyOf = (details: XtreamSerieDetails) =>
    jest.fn().mockResolvedValue(JSON.stringify(details));

describe('loadSeriesDetails', () => {
    it('shows the copy while the provider is still answering', async () => {
        let answer!: (details: XtreamSerieDetails) => void;
        const { load, names } = setup({
            readCopy: copyOf(series('Copy')),
            request: () => new Promise((resolve) => (answer = resolve)),
        });

        const loading = loadSeriesDetails(load);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(names()).toEqual(['Copy']);

        answer(series('Copy', 2));
        await loading;
        expect(names()).toEqual(['Copy', 'Copy']);
        expect(load.writeCopy).toHaveBeenCalledWith(
            JSON.stringify(series('Copy', 2))
        );
    });

    it('does not show an unchanged answer again', async () => {
        const { load, names } = setup({
            readCopy: copyOf(series('Same')),
            request: () =>
                new Promise((resolve) =>
                    setTimeout(() => resolve(series('Same')), 5)
                ),
        });

        await loadSeriesDetails(load);
        expect(names()).toEqual(['Same']);
    });

    it('ignores a copy read after the provider answered', async () => {
        const { load, names } = setup({
            readCopy: () =>
                new Promise((resolve) =>
                    setTimeout(() => resolve(JSON.stringify(series('Copy'))), 5)
                ),
        });

        await loadSeriesDetails(load);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(names()).toEqual(['Fresh']);
    });

    it('asks once more after a failure', async () => {
        const request = jest
            .fn()
            .mockRejectedValueOnce(new Error('timeout'))
            .mockResolvedValueOnce(series('Fresh'));
        const { load, names } = setup({ request });

        await loadSeriesDetails(load);
        expect(request).toHaveBeenCalledTimes(2);
        expect(names()).toEqual(['Fresh']);
    });

    it('treats an answer without a series as a failure', async () => {
        const request = jest.fn().mockResolvedValue([]);
        const { load, names } = setup({ request });

        await expect(loadSeriesDetails(load)).rejects.toThrow(
            NoSeriesAnswerError
        );
        expect(request).toHaveBeenCalledTimes(2);
        expect(names()).toEqual([]);
    });

    it.each([
        [
            'a refusal',
            Object.assign(new Error('HTTP Error 403'), { status: 403 }),
        ],
        ['a cancellation', Object.assign(new Error(), { name: 'AbortError' })],
    ])('does not repeat %s', async (_, error) => {
        const request = jest.fn().mockRejectedValue(error);
        const { load } = setup({ request });

        await expect(loadSeriesDetails(load)).rejects.toBe(error);
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('stops asking once the user left', async () => {
        const request = jest.fn().mockRejectedValue(new Error('timeout'));
        const { load } = setup({ request, isCurrent: () => false });

        await expect(loadSeriesDetails(load)).rejects.toThrow('timeout');
        expect(request).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['fails', () => Promise.reject(new Error('timeout'))],
        ['loses its episodes', () => Promise.resolve(series('Empty', 0))],
    ])('keeps the copy when the provider %s', async (_, request) => {
        const { load, names } = setup({
            readCopy: copyOf(series('Copy')),
            request,
        });

        await loadSeriesDetails(load);
        expect(names()).toEqual(['Copy']);
        expect(load.writeCopy).not.toHaveBeenCalled();
    });

    it('shows a series without episodes when there is no copy', async () => {
        const { load, names } = setup({
            request: () => Promise.resolve(series('Empty', 0)),
        });

        await loadSeriesDetails(load);
        expect(names()).toEqual(['Empty']);
        expect(load.writeCopy).not.toHaveBeenCalled();
    });
});
