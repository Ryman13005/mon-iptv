import type { EpgItem } from '@iptvnator/shared/interfaces';
import { keepOneProgrammePerSlot } from './xtream-epg-overlap';

const DAY = '2027-01-01T';

function programme(
    id: number,
    guide: string,
    start: string,
    stop: string
): EpgItem {
    return {
        id: String(id),
        epg_id: guide,
        title: `${guide} ${start}`,
        description: '',
        lang: 'fr',
        start: `${DAY}${start}:00.000Z`,
        end: `${DAY}${stop}:00.000Z`,
        stop: `${DAY}${stop}:00.000Z`,
        channel_id: 'canal.fr',
        start_timestamp: '',
        stop_timestamp: '',
    };
}

function titles(items: EpgItem[]): string[] {
    return keepOneProgrammePerSlot(items).map((item) => item.title);
}

describe('keepOneProgrammePerSlot', () => {
    it('keeps one guide when two cover the same hours', () => {
        expect(
            titles([
                programme(1, 'a', '14:41', '16:22'),
                programme(9, 'b', '14:43', '16:25'),
                programme(2, 'a', '16:26', '18:07'),
                programme(10, 'b', '16:28', '18:11'),
                programme(3, 'a', '18:31', '20:13'),
            ])
        ).toEqual(['a 14:41', 'a 16:26', 'a 18:31']);
    });

    it('fills the gaps of the main guide with the other one', () => {
        expect(
            titles([
                programme(1, 'a', '14:00', '15:00'),
                programme(9, 'b', '14:02', '15:02'),
                programme(10, 'b', '15:02', '16:00'),
                programme(2, 'a', '16:00', '17:00'),
                programme(3, 'a', '17:00', '18:00'),
            ])
        ).toEqual(['a 14:00', 'b 15:02', 'a 16:00', 'a 17:00']);
    });

    it('keeps the latest revision of one guide', () => {
        expect(
            titles([
                programme(1, 'a', '14:41', '16:22'),
                programme(21, 'a', '14:43', '16:25'),
                programme(2, 'a', '16:26', '18:07'),
                programme(22, 'a', '16:28', '18:11'),
            ])
        ).toEqual(['a 14:43', 'a 16:28']);
    });

    it('drops a programme that swallows the ones after it', () => {
        expect(
            titles([
                programme(1, 'a', '14:00', '18:00'),
                programme(2, 'a', '15:00', '16:00'),
                programme(3, 'a', '16:00', '17:00'),
            ])
        ).toEqual(['a 15:00', 'a 16:00']);
    });

    it('leaves programmes alone that only run a little late', () => {
        const items = [
            programme(1, 'a', '14:00', '15:05'),
            programme(2, 'a', '15:00', '15:10'),
            programme(3, 'a', '15:08', '16:00'),
        ];

        expect(keepOneProgrammePerSlot(items)).toBe(items);
    });

    it('leaves programmes without usable times alone', () => {
        const items = [
            { ...programme(1, 'a', '14:00', '15:00'), stop: '' },
            programme(2, 'a', '14:00', '15:00'),
        ];

        expect(keepOneProgrammePerSlot(items)).toBe(items);
    });
});
