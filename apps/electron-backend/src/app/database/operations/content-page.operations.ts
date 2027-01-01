import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { XtreamContentPageRequest } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { unlockedCategoryCondition } from '../parental-lock-state';
import { selectContentFields } from './content-fields';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/**
 * One page of a type's rows, newest first, in the order of `getContent`.
 * The worker answers other requests between two pages, so a huge catalog
 * no longer keeps them waiting until it is read whole.
 */
export async function getContentPage(
    db: AppDatabase,
    request: XtreamContentPageRequest
) {
    const { playlistId, type, categoryId, visibleOnly, after } = request;
    const limit = Math.max(1, Math.trunc(request.limit));
    const read = async (position: SQL | undefined, count: number) =>
        db
            .select(selectContentFields())
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.content.type, type),
                    categoryId === undefined
                        ? undefined
                        : eq(schema.content.categoryId, categoryId),
                    visibleOnly
                        ? eq(schema.categories.hidden, false)
                        : undefined,
                    enabledXtreamCatalogCondition(),
                    unlockedCategoryCondition(),
                    position
                )
            )
            .orderBy(desc(schema.content.added), desc(schema.content.id))
            .limit(count);
    const undatedAfter = (id: number) =>
        and(isNull(schema.content.added), sql`${schema.content.id} < ${id}`);

    if (!after) {
        return read(undefined, limit);
    }
    if (after.added === null) {
        return read(undatedAfter(after.id), limit);
    }

    // A row value compares as NULL when `added` is: undated rows, which sort
    // last, are read on their own once the dated ones run out.
    const dated = await read(
        sql`(${schema.content.added}, ${schema.content.id}) < (${after.added}, ${after.id})`,
        limit
    );
    if (dated.length === limit) {
        return dated;
    }
    return [
        ...dated,
        ...(await read(isNull(schema.content.added), limit - dated.length)),
    ];
}
