import type { ContentType } from '../../xtream-state';

/**
 * Removes and returns the type to load next. The section on screen goes
 * first, so its page opens without waiting for the whole catalog; the rest
 * keeps its order.
 */
export function takeNextImportType(
    pendingTypes: ContentType[],
    openType: ContentType | undefined
): ContentType {
    const openIndex = openType ? pendingTypes.indexOf(openType) : -1;
    return pendingTypes.splice(Math.max(openIndex, 0), 1)[0];
}
