import type { TranslateService } from '@ngx-translate/core';
import {
    embeddedMpvErrorLabel,
    embeddedMpvReconnectLabel,
} from './embedded-mpv-controls-status';

const translate = {
    instant: (key: string, params?: object) =>
        params ? `${key} ${JSON.stringify(params)}` : key,
} as unknown as TranslateService;

describe('embedded MPV status labels', () => {
    it('tells a start that is retried from a dropped stream', () => {
        const info = { attempt: 2, maxAttempts: 4, nextAttemptAt: '' };

        expect(
            embeddedMpvReconnectLabel({ ...info, starting: true }, translate)
        ).toBe(
            'EMBEDDED_MPV.PLAYER.START_RETRYING {"attempt":2,"maxAttempts":4}'
        );
        expect(embeddedMpvReconnectLabel(info, translate)).toBe(
            'EMBEDDED_MPV.PLAYER.RECONNECTING {"attempt":2,"maxAttempts":4}'
        );
    });

    it.each(['unrecognized file format', 'loading failed', 'Loading failed.'])(
        'explains "%s" as a video the provider did not send',
        (error) => {
            expect(embeddedMpvErrorLabel(error, translate)).toBe(
                'EMBEDDED_MPV.PLAYER.STREAM_NOT_SENT'
            );
        }
    );

    it('keeps any other error, and a generic text without one', () => {
        expect(embeddedMpvErrorLabel('Render context lost', translate)).toBe(
            'Render context lost'
        );
        expect(embeddedMpvErrorLabel(undefined, translate)).toBe(
            'EMBEDDED_MPV.PLAYER.PLAYBACK_FAILED'
        );
    });
});
