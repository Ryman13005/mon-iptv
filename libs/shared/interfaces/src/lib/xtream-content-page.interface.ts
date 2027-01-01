/** Where the previous page of a catalog read ended. */
export interface XtreamContentPageCursor {
    added: string | null;
    id: number;
}

/** One page of a playlist's movies or series, newest first. */
export interface XtreamContentPageRequest {
    playlistId: string;
    type: 'movie' | 'series';
    limit: number;
    after?: XtreamContentPageCursor;
    /** Local category id (`categories.id`); every category when left out. */
    categoryId?: number;
    /** Leaves out the categories the user has hidden. */
    visibleOnly?: boolean;
}
