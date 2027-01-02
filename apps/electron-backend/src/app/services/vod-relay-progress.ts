import type { NativeEmbeddedMpvSessionSnapshot } from './embedded-mpv-native.service';

/** The position is exact until the first picture, then it moves. */
const MOVED_SECONDS = 0.05;
/** More than playback can advance between two snapshots. */
const JUMP_SECONDS = 10;
/** mpv's own words for an address that does not open. */
const LOADING_FAILED = 'loading failed';

/** How far a relayed playback got, kept between two snapshots. */
export interface VodRelayProgress {
    /** No video has come from the provider yet. */
    opening: boolean;
    /** Last position really played, or where playback is to start. */
    playedSeconds: number;
}

export function createVodRelayProgress(startTime = 0): VodRelayProgress {
    return { opening: true, playedSeconds: startTime };
}

/**
 * What the engine reports, corrected for what only the relay knows.
 *
 * The stored beginning lets mpv report `playing` before the provider has sent
 * any video: the viewer is still waiting. And when the provider refuses a
 * read in the middle of a file, mpv takes it for the end of the file and jumps
 * there, which would mark the episode as watched and start the next one.
 */
export function readRelayedSnapshot(
    progress: VodRelayProgress,
    snapshot: NativeEmbeddedMpvSessionSnapshot,
    refused: boolean
): NativeEmbeddedMpvSessionSnapshot {
    const { status, positionSeconds } = snapshot;
    const moved = Math.abs(positionSeconds - progress.playedSeconds);
    if (refused) {
        if (progress.opening || status === 'ended') {
            return {
                ...snapshot,
                status: 'error',
                error: LOADING_FAILED,
                positionSeconds: progress.playedSeconds,
            };
        }
        if (moved > JUMP_SECONDS) {
            return { ...snapshot, positionSeconds: progress.playedSeconds };
        }
    }
    if (progress.opening && status === 'loading') {
        // After a reload mpv still gives the position of the previous try.
        return { ...snapshot, positionSeconds: progress.playedSeconds };
    }
    if (status === 'playing') {
        if (progress.opening && moved <= MOVED_SECONDS) {
            return { ...snapshot, status: 'loading' };
        }
        progress.opening = false;
        progress.playedSeconds = positionSeconds;
    }
    return snapshot;
}
