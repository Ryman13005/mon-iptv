import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';
import {
    serializeSeriesDetails,
    XtreamSeriesCopiesService,
} from './xtream-series-copies.service';

const OWNER = {
    id: 'source-1',
    serverUrl: 'http://portal.example',
    username: 'demo',
    password: '2023',
};

describe('XtreamSeriesCopiesService', () => {
    it('never writes the login down, and keeps ordinary text that matches it', () => {
        const json = serializeSeriesDetails(
            {
                info: {
                    name: 'Series 2023',
                    cover: 'http://img.example/1.jpg',
                },
                seasons: [],
                episodes: {
                    '1': [
                        {
                            id: '7',
                            title: 'Pilot',
                            direct_source:
                                'http://portal.example/series/demo/2023/7.mkv',
                            custom_sid: 'http://portal.example/demo/2023/7',
                        },
                    ],
                },
            } as unknown as XtreamSerieDetails,
            OWNER
        );

        expect(json).not.toContain('/2023/');
        expect(JSON.parse(json)).toMatchObject({
            info: { name: 'Series 2023', cover: 'http://img.example/1.jpg' },
            episodes: {
                '1': [
                    {
                        id: '7',
                        title: 'Pilot',
                        direct_source: '',
                        custom_sid: '',
                    },
                ],
            },
        });
    });

    it('answers "no copy" when the storage is unavailable', async () => {
        // jsdom has no IndexedDB.
        const copies = new XtreamSeriesCopiesService();

        await expect(copies.write(OWNER, 1, '{}')).resolves.toBe(false);
        await expect(copies.read(OWNER, 1)).resolves.toBeNull();
        await expect(copies.ageOf(OWNER, 1)).resolves.toBe(Infinity);
        await expect(copies.forget('source-1')).resolves.toBeUndefined();
    });
});
