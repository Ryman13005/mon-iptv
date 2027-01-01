import type { Injector } from '@angular/core';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';

const PLAYER_SELECTOR = 'app-web-player-view, app-embedded-mpv-player';

/** Tells whether a video is open, inside the app or in an external player. */
export function watchForVideo(injector: Injector): () => boolean {
    const externalPlayback = injector.get(PORTAL_EXTERNAL_PLAYBACK);

    return () => {
        // The last external session stays in place after its player is gone.
        const status = externalPlayback.activeSession()?.status;
        return (
            document.querySelector(PLAYER_SELECTOR) !== null ||
            (status !== undefined && !['closed', 'error'].includes(status))
        );
    };
}
