import type { EpgItem } from '@iptvnator/shared/interfaces';

interface Slot {
    readonly item: EpgItem;
    readonly start: number;
    readonly stop: number;
}

/**
 * Keeps one programme per slot. Panels can answer with two guides for one
 * channel, or with a schedule and its outdated revision, a few minutes apart.
 * Drawn together they cover each other.
 *
 * The guide with the most programmes wins and the others only fill its gaps.
 * Within a guide the row written last (highest id) wins. Programmes that
 * merely run a little into the next one all stay.
 */
export function keepOneProgrammePerSlot(items: EpgItem[]): EpgItem[] {
    const guideSizes = new Map<string, number>();
    for (const item of items) {
        guideSizes.set(item.epg_id, (guideSizes.get(item.epg_id) ?? 0) + 1);
    }

    const slots = items
        .map((item) => ({
            item,
            start: Date.parse(item.start),
            stop: Date.parse(item.stop),
        }))
        .sort(
            (left, right) =>
                (guideSizes.get(right.item.epg_id) ?? 0) -
                    (guideSizes.get(left.item.epg_id) ?? 0) ||
                left.item.epg_id.localeCompare(right.item.epg_id) ||
                (Number(right.item.id) || 0) - (Number(left.item.id) || 0)
        );

    const kept: Slot[] = [];
    const dropped = new Set<EpgItem>();
    for (const slot of slots) {
        if (kept.some((other) => coversSameSlot(slot, other))) {
            dropped.add(slot.item);
        } else {
            kept.push(slot);
        }
    }
    return dropped.size ? items.filter((item) => !dropped.has(item)) : items;
}

/** Whether two programmes share more than half of the shorter one. */
function coversSameSlot(left: Slot, right: Slot): boolean {
    const shared =
        Math.min(left.stop, right.stop) - Math.max(left.start, right.start);
    const shorter = Math.min(left.stop - left.start, right.stop - right.start);
    return shared > 0 && shared * 2 > shorter;
}
