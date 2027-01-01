import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import { embeddedMpvVideoQuality } from './embedded-mpv-video-quality';

function session(
    videoWidth?: number,
    videoHeight?: number,
    stats?: EmbeddedMpvSession['stats']
): EmbeddedMpvSession {
    return { videoWidth, videoHeight, stats } as EmbeddedMpvSession;
}

describe('embeddedMpvVideoQuality', () => {
    it.each([
        [1280, 720, 50, '720p · 50 fps'],
        [1920, 1080, 25, '1080p · 25 fps'],
        [3840, 2160, 50, '2160p · 50 fps'],
        [720, 576, 25, '576p · 25 fps'],
        [1440, 1080, 25, '1080p · 25 fps'],
        [1920, 816, 23.976, '1080p · 24 fps'],
        [1280, 720, 59.94, '720p · 60 fps'],
        [1280, 720, 15, '720p · 15 fps'],
    ])('names %ix%i at %d', (width, height, containerFps, expected) => {
        expect(
            embeddedMpvVideoQuality(session(width, height, { containerFps }))
        ).toBe(expected);
    });

    it('prefers the declared rate over the measured one', () => {
        expect(
            embeddedMpvVideoQuality(
                session(1280, 720, { fps: 41, containerFps: 50 })
            )
        ).toBe('720p · 50 fps');
        expect(embeddedMpvVideoQuality(session(1280, 720, { fps: 49.8 }))).toBe(
            '720p · 50 fps'
        );
    });

    it('goes without the rate, but never without the size', () => {
        expect(embeddedMpvVideoQuality(session(1280, 720))).toBe('720p');
        expect(
            embeddedMpvVideoQuality(session(undefined, undefined, { fps: 50 }))
        ).toBeNull();
        expect(embeddedMpvVideoQuality(null)).toBeNull();
    });
});
