import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import { toPlayerStreamStats } from './embedded-mpv-stream-stats';

const STANDARD_FRAME_RATES = [24, 25, 30, 50, 60];
/** 23.976, 29.97 and a measured 49.8 all read as the rate they stand for. */
const FRAME_RATE_TOLERANCE = 0.02;

/**
 * The picture quality as viewers name it: "720p · 50 fps". A cinema picture
 * keeps the name of its width, so 1920x816 is 1080p. Null until the player
 * knows the size.
 */
export function embeddedMpvVideoQuality(
    session: EmbeddedMpvSession | null | undefined
): string | null {
    const stats = toPlayerStreamStats(session);
    if (!stats?.width || !stats.height) {
        return null;
    }
    const lines = Math.max(stats.height, Math.round((stats.width * 9) / 16));
    const fps = frameRate(stats.nominalFps ?? stats.fps);
    return fps ? `${lines}p · ${fps} fps` : `${lines}p`;
}

function frameRate(fps: number | null): number | null {
    if (!fps || fps <= 0) {
        return null;
    }
    return (
        STANDARD_FRAME_RATES.find(
            (rate) => Math.abs(rate - fps) <= rate * FRAME_RATE_TOLERANCE
        ) ?? Math.round(fps)
    );
}
