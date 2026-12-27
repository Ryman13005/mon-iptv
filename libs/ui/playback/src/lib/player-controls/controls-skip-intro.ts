import { Signal, computed, signal } from '@angular/core';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerMediaTitle,
    PlayerTimelineSegment,
} from './player-controls.model';

/** Jump used when the file names no intro chapter: a usual opening's length. */
export const SKIP_INTRO_SECONDS = 85;
/** Without a chapter, the button is offered only this early in an episode. */
export const SKIP_INTRO_WINDOW_SECONDS = 10 * 60;
/** Shorter videos (clips, trailers) have no opening worth skipping. */
export const SKIP_INTRO_MIN_DURATION_SECONDS = 8 * 60;

const INTRO_TITLE =
    /^(?:intro(?:duction)?|opening(?: credits| theme)?|op ?\d*|g[ée]n[ée]rique(?: de d[ée]but)?|vorspann|sigla|apertura|abertura)$/i;

export interface ControlsSkipIntroDeps {
    state: Signal<PlayerControlsState>;
    capabilities: Signal<PlayerControlsCapabilities>;
    showControls: Signal<boolean>;
    /** Whether the dock is on screen: the unnamed jump follows it. */
    controlsVisible: Signal<boolean>;
    /** The settings panel covers the button's corner; it yields while open. */
    settingsOpen: Signal<boolean>;
    segments: Signal<readonly PlayerTimelineSegment[] | null>;
    mediaTitle: Signal<PlayerMediaTitle | null>;
}

/**
 * When the "Skip intro" button shows and where it jumps. A chapter titled as
 * an opening is exact: the button stays up for that chapter and lands on its
 * end. Without one the opening's place is unknown, so the button only comes
 * with the dock, early in the episode, and jumps a usual opening's length.
 */
export class ControlsSkipIntro {
    constructor(private readonly deps: ControlsSkipIntroDeps) {}

    /** The last unnamed jump, so the button is not offered again after it. */
    private readonly used = signal<{ episode: string; from: number } | null>(
        null
    );

    private readonly episode = computed(() => {
        const title = this.deps.mediaTitle();
        return `${title?.primary ?? ''}|${title?.secondary ?? ''}`;
    });

    private readonly introChapter = computed(() => {
        const duration = this.deps.state().durationSeconds ?? 0;
        return (
            this.deps
                .segments()
                ?.find(
                    (segment) =>
                        INTRO_TITLE.test(segment.title?.trim() ?? '') &&
                        segment.endSeconds > segment.startSeconds &&
                        segment.startSeconds < duration / 2
                ) ?? null
        );
    });

    /** Where the button jumps, or null while it is not offered. */
    readonly targetSeconds = computed<number | null>(() => {
        const state = this.deps.state();
        const capabilities = this.deps.capabilities();
        const duration = state.durationSeconds;
        if (
            !capabilities.seriesNavigation ||
            !capabilities.seek ||
            !state.canSeek ||
            state.isLive ||
            state.status === 'ended' ||
            typeof duration !== 'number' ||
            !Number.isFinite(duration) ||
            duration < SKIP_INTRO_MIN_DURATION_SECONDS ||
            !this.deps.showControls() ||
            this.deps.settingsOpen()
        ) {
            return null;
        }

        const position = Math.max(0, state.positionSeconds);
        const chapter = this.introChapter();
        if (chapter) {
            return position >= chapter.startSeconds &&
                position < chapter.endSeconds - 1
                ? chapter.endSeconds
                : null;
        }

        const used = this.used();
        const alreadyUsed =
            used?.episode === this.episode() && position >= used.from;
        return this.deps.controlsVisible() &&
            position < SKIP_INTRO_WINDOW_SECONDS &&
            !alreadyUsed
            ? position + SKIP_INTRO_SECONDS
            : null;
    });

    readonly visible = computed(() => this.targetSeconds() !== null);

    /** Records the jump and returns its target; null when nothing to skip. */
    take(): number | null {
        const target = this.targetSeconds();
        if (target !== null && !this.introChapter()) {
            this.used.set({
                episode: this.episode(),
                from: Math.max(0, this.deps.state().positionSeconds),
            });
        }
        return target;
    }
}
