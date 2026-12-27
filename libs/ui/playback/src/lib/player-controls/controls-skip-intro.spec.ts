import { WritableSignal, signal } from '@angular/core';
import { ControlsSkipIntro, SKIP_INTRO_SECONDS } from './controls-skip-intro';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerMediaTitle,
    PlayerTimelineSegment,
} from './player-controls.model';

describe('ControlsSkipIntro', () => {
    let state: WritableSignal<PlayerControlsState>;
    let capabilities: WritableSignal<PlayerControlsCapabilities>;
    let controlsVisible: WritableSignal<boolean>;
    let settingsOpen: WritableSignal<boolean>;
    let segments: WritableSignal<readonly PlayerTimelineSegment[] | null>;
    let mediaTitle: WritableSignal<PlayerMediaTitle | null>;
    let skipIntro: ControlsSkipIntro;

    const at = (positionSeconds: number, patch = {}) =>
        state.update((current) => ({ ...current, positionSeconds, ...patch }));

    beforeEach(() => {
        state = signal({
            ...createEmptyControlsState(),
            status: 'playing',
            canSeek: true,
            isLive: false,
            durationSeconds: 2700,
            positionSeconds: 60,
        });
        capabilities = signal({
            ...DEFAULT_PLAYER_CAPABILITIES,
            seek: true,
            seriesNavigation: true,
        });
        controlsVisible = signal(true);
        settingsOpen = signal(false);
        segments = signal(null);
        mediaTitle = signal({ primary: 'Example', secondary: 'S01E01' });
        skipIntro = new ControlsSkipIntro({
            state,
            capabilities,
            showControls: signal(true),
            controlsVisible,
            settingsOpen,
            segments,
            mediaTitle,
        });
    });

    it('jumps a usual opening when the file names none', () => {
        expect(skipIntro.take()).toBe(60 + SKIP_INTRO_SECONDS);
    });

    it('follows the dock and the start of the episode without a chapter', () => {
        controlsVisible.set(false);
        expect(skipIntro.visible()).toBe(false);
        controlsVisible.set(true);
        at(601);
        expect(skipIntro.visible()).toBe(false);
    });

    it('is offered once per episode, and again after going back', () => {
        skipIntro.take();
        at(150);
        expect(skipIntro.visible()).toBe(false);
        at(30);
        expect(skipIntro.visible()).toBe(true);
        at(150);
        mediaTitle.set({ primary: 'Example', secondary: 'S01E02' });
        expect(skipIntro.visible()).toBe(true);
    });

    it('uses the exact opening chapter, dock hidden or not', () => {
        segments.set([
            { startSeconds: 0, endSeconds: 120, title: 'Prologue' },
            { startSeconds: 120, endSeconds: 205, title: 'Générique' },
        ]);
        controlsVisible.set(false);
        expect(skipIntro.visible()).toBe(false);
        at(130);
        expect(skipIntro.take()).toBe(205);
        at(206);
        expect(skipIntro.visible()).toBe(false);
    });

    it.each([
        [
            'a film',
            () =>
                capabilities.update((c) => ({ ...c, seriesNavigation: false })),
        ],
        ['a live stream', () => at(60, { isLive: true })],
        ['an unseekable stream', () => at(60, { canSeek: false })],
        ['a short clip', () => at(60, { durationSeconds: 300 })],
        ['an unknown length', () => at(60, { durationSeconds: null })],
        ['an open settings panel', () => settingsOpen.set(true)],
    ])('stays away for %s', (_name, arrange) => {
        arrange();
        expect(skipIntro.take()).toBeNull();
    });
});
