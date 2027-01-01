import { computed, Injectable, signal } from '@angular/core';

/** The picture quality of the video on screen, such as "720p · 50 fps". */
@Injectable({ providedIn: 'root' })
export class PlayingVideoQualityService {
    private readonly players = signal<ReadonlyMap<object, string>>(new Map());

    /** The main player's: with several open, the one that reported first. */
    readonly label = computed<string | null>(
        () => this.players().values().next().value ?? null
    );

    /** Null when the player closed or does not know its picture size. */
    report(player: object, label: string | null): void {
        if ((this.players().get(player) ?? null) === label) {
            return;
        }
        const players = new Map(this.players());
        if (label === null) {
            players.delete(player);
        } else {
            players.set(player, label);
        }
        this.players.set(players);
    }
}
