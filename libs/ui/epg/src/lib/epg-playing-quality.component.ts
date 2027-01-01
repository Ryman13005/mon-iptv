import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PlayingVideoQualityService } from '@iptvnator/services';

/** The picture quality of the channel on screen, under its name. */
@Component({
    selector: 'app-epg-playing-quality',
    template: `{{ label() }}`,
    styles: `
        :host {
            display: block;
            color: color-mix(in srgb, var(--app-on-surface) 82%, transparent);
            font-size: var(--app-text-2xs);
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EpgPlayingQualityComponent {
    readonly label = inject(PlayingVideoQualityService).label;
}
