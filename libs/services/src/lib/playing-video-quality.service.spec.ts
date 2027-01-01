import { PlayingVideoQualityService } from './playing-video-quality.service';

describe('PlayingVideoQualityService', () => {
    it('shows the first player until it closes', () => {
        const service = new PlayingVideoQualityService();
        const main = {};
        const companion = {};
        expect(service.label()).toBeNull();

        service.report(main, '720p · 50 fps');
        service.report(companion, '576p · 25 fps');
        expect(service.label()).toBe('720p · 50 fps');

        service.report(main, '1080p · 25 fps');
        expect(service.label()).toBe('1080p · 25 fps');

        service.report(main, null);
        expect(service.label()).toBe('576p · 25 fps');

        service.report(companion, null);
        expect(service.label()).toBeNull();
    });
});
