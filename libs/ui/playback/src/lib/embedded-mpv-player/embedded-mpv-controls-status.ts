import type {
    EmbeddedMpvReconnectInfo,
    EmbeddedMpvSession,
    EmbeddedMpvSupport,
} from '@iptvnator/shared/interfaces';
import type { TranslateService } from '@ngx-translate/core';
import type { PlayerControlsState } from '../player-controls/player-controls.model';

/**
 * What mpv reports when the server answered without a video (an empty body,
 * a text message) or refused the request. Shown raw, neither tells the viewer
 * anything.
 */
const STREAM_NOT_SENT_ERROR =
    /^(?:unrecognized file format|loading failed)\.?$/i;

export function embeddedMpvReconnectLabel(
    reconnect: EmbeddedMpvReconnectInfo,
    translate: TranslateService
): string {
    return translate.instant(
        reconnect.starting
            ? 'EMBEDDED_MPV.PLAYER.START_RETRYING'
            : 'EMBEDDED_MPV.PLAYER.RECONNECTING',
        { attempt: reconnect.attempt, maxAttempts: reconnect.maxAttempts }
    );
}

export function embeddedMpvErrorLabel(
    error: string | undefined,
    translate: TranslateService
): string {
    if (error && STREAM_NOT_SENT_ERROR.test(error.trim())) {
        return translate.instant('EMBEDDED_MPV.PLAYER.STREAM_NOT_SENT');
    }
    return error || translate.instant('EMBEDDED_MPV.PLAYER.PLAYBACK_FAILED');
}

export function mapEmbeddedMpvControlsStatus(
    support: EmbeddedMpvSupport | null,
    session: EmbeddedMpvSession | null,
    isLive: boolean,
    translate: TranslateService
): Pick<PlayerControlsState, 'status' | 'statusMessage'> {
    if (!support) {
        return {
            status: 'loading',
            statusMessage: translate.instant(
                'EMBEDDED_MPV.PLAYER.CHECKING_SUPPORT'
            ),
        };
    }

    if (!support.supported) {
        return {
            status: 'idle',
            statusMessage:
                support.reason ||
                translate.instant('EMBEDDED_MPV.PLAYER.NOT_AVAILABLE'),
        };
    }

    if (session?.reconnect) {
        // A dropped stream the main process is reloading: a spinner with
        // the attempt count reads better than the underlying mpv error.
        return {
            status: 'loading',
            statusMessage: embeddedMpvReconnectLabel(
                session.reconnect,
                translate
            ),
        };
    }

    if (!session || session.status === 'loading') {
        return {
            status: 'loading',
            statusMessage: translate.instant(
                'EMBEDDED_MPV.PLAYER.LOADING_STREAM'
            ),
        };
    }

    switch (session.status) {
        case 'playing':
        case 'paused':
        case 'idle':
            return { status: session.status, statusMessage: '' };
        case 'ended':
        case 'closed':
            if (session.status === 'ended' && isLive) {
                // A broadcast never ends on its own: surface it like an
                // error so the shared controls offer a way back.
                return {
                    status: 'error',
                    statusMessage: translate.instant(
                        'EMBEDDED_MPV.PLAYER.STREAM_ENDED'
                    ),
                };
            }
            return { status: 'ended', statusMessage: '' };
        case 'error':
            return {
                status: 'error',
                statusMessage: embeddedMpvErrorLabel(session.error, translate),
            };
    }
}
