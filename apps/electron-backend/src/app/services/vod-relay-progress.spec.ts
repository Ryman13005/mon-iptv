import type { NativeEmbeddedMpvSessionSnapshot } from './embedded-mpv-native.service';
import {
    createVodRelayProgress,
    readRelayedSnapshot,
} from './vod-relay-progress';

describe('relayed playback progress', () => {
    const at = (
        status: NativeEmbeddedMpvSessionSnapshot['status'],
        positionSeconds: number
    ) =>
        ({
            status,
            positionSeconds,
            durationSeconds: 900,
        }) as NativeEmbeddedMpvSessionSnapshot;

    it('is loading until the position leaves the start', () => {
        const progress = createVodRelayProgress(480);

        expect(
            readRelayedSnapshot(progress, at('playing', 480), false).status
        ).toBe('loading');
        expect(
            readRelayedSnapshot(progress, at('playing', 480.2), false).status
        ).toBe('playing');
        // A seek back to the start later on is no new wait.
        readRelayedSnapshot(progress, at('playing', 480), false);
        expect(
            readRelayedSnapshot(progress, at('playing', 480), false).status
        ).toBe('playing');
    });

    it('keeps a pause asked for while it loads', () => {
        const progress = createVodRelayProgress();
        expect(
            readRelayedSnapshot(progress, at('paused', 0), false).status
        ).toBe('paused');
    });

    it.each(['playing', 'ended', 'loading'] as const)(
        'reports a refused resume as a failed start while mpv says %s',
        (status) => {
            const progress = createVodRelayProgress(480);

            expect(
                readRelayedSnapshot(progress, at(status, 900), true)
            ).toMatchObject({
                status: 'error',
                error: 'loading failed',
                positionSeconds: 480,
            });
        }
    );

    it('never takes a refusal in the middle of an episode for its end', () => {
        const progress = createVodRelayProgress();
        readRelayedSnapshot(progress, at('playing', 300), false);

        // What mpv had buffered still plays.
        expect(
            readRelayedSnapshot(progress, at('playing', 301), true)
        ).toMatchObject({ status: 'playing', positionSeconds: 301 });
        expect(
            readRelayedSnapshot(progress, at('playing', 900), true)
        ).toMatchObject({ status: 'playing', positionSeconds: 301 });
        expect(
            readRelayedSnapshot(progress, at('ended', 900), true)
        ).toMatchObject({ status: 'error', positionSeconds: 301 });
    });

    it('does not publish the position of the previous try while it reloads', () => {
        const progress = createVodRelayProgress(700);
        expect(
            readRelayedSnapshot(progress, at('loading', 900), false)
        ).toMatchObject({ status: 'loading', positionSeconds: 700 });
    });

    it('leaves the real end alone', () => {
        const progress = createVodRelayProgress();
        readRelayedSnapshot(progress, at('playing', 899), false);
        expect(readRelayedSnapshot(progress, at('ended', 900), false)).toEqual(
            at('ended', 900)
        );
    });
});
