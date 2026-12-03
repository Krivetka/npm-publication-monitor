// Names that several processes must spell the same way.

// The row of collector_state that holds the position in the npm change feed.
export const FEED_NAME = 'npm';

// The row of stage_cursor that holds the position of stage 1.
export const STAGE1_NAME = 'stage1';

// NOTIFY channels of the database: the writer of a table announces new rows, the web process
// listens. 'feed' carries the last seq of a page, 'stage1' a JSON array of seqs, 'stage2' one seq.
export const CHANNEL = { feed: 'feed', stage1: 'stage1', stage2: 'stage2' } as const;

// The stage-1 feature that marks a package of the watchlist; stage 2 orders its queue by it.
export const WATCHLIST_FEATURE = 'watchlist';
