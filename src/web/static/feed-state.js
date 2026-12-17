// @ts-check
// State of the live feed, without the DOM and without the network: which rows are shown, which
// wait in the buffer, and what a message of the stream changes. The view (views/feed.js) holds
// one value of this state and calls these functions; the tests call them with every pair of
// filter and message (test/client-feed.test.ts).

/** @typedef {import('./api-types.d.ts').Event} Row */
/** @typedef {import('./api-types.d.ts').StreamMessage} StreamMessage */
/** @typedef {'all' | 'flagged' | 'candidates' | 'alerts'} Filter */
/** @typedef {{ filter: Filter, pkg: string }} View  the filter pills and the package filter */
/** @typedef {{ rows: Row[], buffer: Row[] }} Lists  shown rows and rows held back, newest first */

export const PAGE = 200;
export const MAX_ROWS = 50_000;
/** @type {[Filter, string][]} */
export const FILTERS = [
  ['all', 'All events'],
  ['flagged', 'Stage 1 hits'],
  ['candidates', 'Candidates'],
  ['alerts', 'Alerts'],
];

/** The stage filter alone. @param {Pick<Row, 'stage1' | 'stage2'>} row @param {Filter} filter */
export function matches(row, filter) {
  if (filter === 'flagged') return (row.stage1?.features?.length ?? 0) > 0;
  if (filter === 'candidates') return row.stage1?.candidate === true;
  if (filter === 'alerts') return row.stage2?.alert === true;
  return true;
}

/** Both filters: the row belongs to this view. @param {Row} row @param {View} view */
export function admits(row, view) {
  return (!view.pkg || row.package === view.pkg) && matches(row, view.filter);
}

/** Query of GET /events for this view. @param {View} view */
export function filterParams({ filter, pkg }) {
  /** @type {{ limit: number, package?: string, flagged?: true, candidate?: true, alert?: true }} */
  const q = { limit: PAGE };
  if (pkg) q.package = pkg;
  if (filter === 'flagged') q.flagged = true;
  if (filter === 'candidates') q.candidate = true;
  if (filter === 'alerts') q.alert = true;
  return q;
}

/** Inserts rows; the result is sorted by seq, newest first, without duplicates. @param {Row[]} rows @param {Row[]} incoming */
export function merge(rows, incoming) {
  if (incoming.length === 0) return rows;
  const map = new Map(rows.map((r) => [r.seq, r]));
  for (const r of incoming) {
    const known = map.get(r.seq);
    map.set(r.seq, known ? { ...known, ...r } : r);
  }
  return [...map.values()].sort((a, b) => b.seq - a.seq).slice(0, MAX_ROWS);
}

/** A stage message written into the row it belongs to. @param {Row} row @param {StreamMessage} msg @returns {Row} */
export function withStage(row, msg) {
  if (msg.type === 'stage1' && row.seq === msg.seq) return { ...row, stage1: msg.stage1 };
  if (msg.type === 'stage2' && row.seq === msg.seq) return { ...row, stage2: msg.stage2 };
  return row;
}

const has = (/** @type {Lists} */ lists, /** @type {number} */ seq) => lists.rows.some((r) => r.seq === seq) || lists.buffer.some((r) => r.seq === seq);

/** A row goes to the list, or to the buffer while the reader is paused or scrolled away. @param {Lists} lists @param {Row} row @param {boolean} held @returns {Lists} */
export function place(lists, row, held) {
  return held ? { rows: lists.rows, buffer: merge(lists.buffer, [row]) } : { rows: merge(lists.rows, [row]), buffer: lists.buffer };
}

/**
 * A new journal event. It has no stage result yet, so a view with a stage filter does not take
 * it now: the row comes later, with the stage message (see onStage).
 * @param {Lists} lists @param {Row} event @param {View} view @param {boolean} held
 * @returns {{ lists: Lists, counted: boolean, added: boolean }}
 */
export function onEvent(lists, event, view, held) {
  if (view.pkg && event.package !== view.pkg) return { lists, counted: false, added: false };
  if (!matches(event, view.filter)) return { lists, counted: true, added: false };
  return { lists: place(lists, event, held), counted: true, added: true };
}

/**
 * A stage result. A row that is in the lists gets it in place. A row that is not there may
 * belong to the view only now: an event becomes a candidate with its stage-1 result and an
 * alert with its stage-2 result. The message has no package name, so the caller must read
 * the event (`fetchSeq`) and pass it to onFetched, which applies the package filter.
 * @param {Lists} lists @param {StreamMessage} msg @param {View} view
 * @returns {{ lists: Lists, fetchSeq: number | null }}
 */
export function onStage(lists, msg, view) {
  if (msg.type !== 'stage1' && msg.type !== 'stage2') return { lists, fetchSeq: null };
  if (has(lists, msg.seq)) return { lists: { rows: lists.rows.map((r) => withStage(r, msg)), buffer: lists.buffer.map((r) => withStage(r, msg)) }, fetchSeq: null };
  if (view.filter === 'all') return { lists, fetchSeq: null }; // an unfiltered view got the row with its event message
  const probe = { stage1: msg.type === 'stage1' ? msg.stage1 : null, stage2: msg.type === 'stage2' ? msg.stage2 : null };
  return { lists, fetchSeq: matches(probe, view.filter) ? msg.seq : null };
}

/**
 * The event that onStage asked for. The message is applied over what the server stored: the
 * two can differ by a moment, and the message is the newer one.
 * @param {Lists} lists @param {Row} row @param {StreamMessage} msg @param {View} view @param {boolean} held
 * @returns {Lists}
 */
export function onFetched(lists, row, msg, view, held) {
  const current = withStage(row, msg);
  if (has(lists, current.seq) || !admits(current, view)) return lists;
  return place(lists, current, held);
}
