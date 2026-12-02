// State of the live feed (src/web/static/feed-state.js): every pair of view and message.
// The view has two filters, the stage filter and the package filter; a message of the stream is
// an event, a stage-1 result or a stage-2 result; the row is already in the lists or it is not.
// A defect in one cell of this table reached an expert review (a candidate did not appear when
// both filters were set), so the table is walked in full, not by examples.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Event, Stage1Summary, Stage2Summary, StreamMessage } from '../src/web/static/api-types.d.ts';
import { admits, FILTERS, filterParams, MAX_ROWS, matches, merge, onEvent, onFetched, onStage, place } from '../src/web/static/feed-state.js';

type Filter = 'all' | 'flagged' | 'candidates' | 'alerts';
const ALL_FILTERS = FILTERS.map(([k]) => k) as Filter[];
const PACKAGES = ['', 'left-pad', 'other-package'];

const feature = { id: 'rate_package', lane: 'temporal' as const, weight: 2, value: 3 };
const s1 = (candidate: boolean, flagged = true): Stage1Summary => ({ prescore: candidate ? 2 : 1, candidate, features: flagged ? [feature] : [], engine: 'v3:test' });
const s2 = (alert: boolean): Stage2Summary => ({ kind: 'publish', versions: ['1.0.0'], final_score: alert ? 5 : 1, alert, features: [], enriched_at: '2026-12-01T10:01:00.000Z' });
const event = (seq: number, pkg = 'left-pad', extra: Partial<Event> = {}): Event => ({ seq, package: pkg, rev: '3-abc', deleted: false, observed_at: '2026-12-01T10:00:00.000Z', stage1: null, stage2: null, ...extra });
const empty = { rows: [] as Event[], buffer: [] as Event[] };
const seqs = (rows: Event[]) => rows.map((r) => r.seq);

// What the stage filter must say about a row with these results: written out by hand, so that
// the table below does not test the function with itself.
const expected = (filter: Filter, stage1: Stage1Summary | null, stage2: Stage2Summary | null): boolean => {
  if (filter === 'all') return true;
  if (filter === 'flagged') return (stage1?.features.length ?? 0) > 0;
  if (filter === 'candidates') return stage1?.candidate === true;
  return stage2?.alert === true;
};

describe('feed state', () => {
  it('the stage filter: all, stage-1 hits, candidates, alerts', () => {
    const states: [Stage1Summary | null, Stage2Summary | null][] = [
      [null, null],
      [s1(false, false), null],
      [s1(false), null],
      [s1(true), null],
      [s1(true), s2(false)],
      [s1(true), s2(true)],
    ];
    for (const filter of ALL_FILTERS) for (const [a, b] of states) assert.equal(matches({ stage1: a, stage2: b }, filter), expected(filter, a, b), `${filter} ${JSON.stringify([a?.candidate, a?.features.length, b?.alert])}`);
  });

  it('the query of GET /events carries both filters', () => {
    assert.deepEqual(filterParams({ filter: 'all', pkg: '' }), { limit: 200 });
    assert.deepEqual(filterParams({ filter: 'flagged', pkg: '' }), { limit: 200, flagged: true });
    assert.deepEqual(filterParams({ filter: 'candidates', pkg: 'left-pad' }), { limit: 200, package: 'left-pad', candidate: true });
    assert.deepEqual(filterParams({ filter: 'alerts', pkg: 'left-pad' }), { limit: 200, package: 'left-pad', alert: true });
  });

  it('merge keeps the newest first, has no duplicates, updates a known row and has a limit', () => {
    const rows = merge([event(5), event(3)], [event(4), event(3, 'left-pad', { stage1: s1(true) }), event(9)]);
    assert.deepEqual(seqs(rows), [9, 5, 4, 3]);
    assert.equal(rows[3]?.stage1?.candidate, true);
    assert.equal(merge(rows, []), rows, 'nothing to add: the same array, no re-render');
    const many = merge(
      [],
      Array.from({ length: MAX_ROWS + 10 }, (_, i) => event(i + 1)),
    );
    assert.equal(many.length, MAX_ROWS);
    assert.equal(many[0]?.seq, MAX_ROWS + 10, 'the oldest rows are dropped, not the newest');
  });

  it('a new event: every view, with and without the package filter', () => {
    for (const filter of ALL_FILTERS) {
      for (const pkg of PACKAGES) {
        const view = { filter, pkg };
        const step = onEvent(empty, event(7), view, false);
        const ofPackage = pkg === '' || pkg === 'left-pad';
        assert.equal(step.counted, ofPackage, `counted, ${filter}/${pkg}`);
        // an event has no stage result yet: only the unfiltered view shows it at once
        assert.equal(step.added, ofPackage && filter === 'all', `added, ${filter}/${pkg}`);
        assert.deepEqual(seqs(step.lists.rows), step.added ? [7] : []);
      }
    }
  });

  it('a new event waits in the buffer while the reader is paused or scrolled away', () => {
    const step = onEvent({ rows: [event(1)], buffer: [] }, event(2), { filter: 'all', pkg: '' }, true);
    assert.deepEqual(seqs(step.lists.rows), [1]);
    assert.deepEqual(seqs(step.lists.buffer), [2]);
  });

  it('a stage result of a row that is shown is written into the row, in the list and in the buffer', () => {
    const lists = { rows: [event(2), event(1)], buffer: [event(3)] };
    for (const filter of ALL_FILTERS) {
      const a = onStage(lists, { type: 'stage1', seq: 1, stage1: s1(true) }, { filter, pkg: '' });
      assert.equal(a.fetchSeq, null);
      assert.equal(a.lists.rows[1]?.stage1?.candidate, true);
      assert.equal(a.lists.rows[0]?.stage1, null, 'the other row is untouched');
      const b = onStage(lists, { type: 'stage2', seq: 3, stage2: s2(true) }, { filter, pkg: '' });
      assert.equal(b.fetchSeq, null);
      assert.equal(b.lists.buffer[0]?.stage2?.alert, true);
    }
  });

  // The table of the review defect. A row that is not in the lists must be asked for exactly
  // when the result makes it match the stage filter, with or without a package filter: the
  // message has no package name, so the package filter cannot be applied before the event is read.
  it('a stage result of a row that is not shown: when the event is asked for', () => {
    const messages: [string, StreamMessage][] = [
      ['stage 1, no feature', { type: 'stage1', seq: 7, stage1: s1(false, false) }],
      ['stage 1, a hit', { type: 'stage1', seq: 7, stage1: s1(false) }],
      ['stage 1, candidate', { type: 'stage1', seq: 7, stage1: s1(true) }],
      ['stage 2, no alert', { type: 'stage2', seq: 7, stage2: s2(false) }],
      ['stage 2, alert', { type: 'stage2', seq: 7, stage2: s2(true) }],
    ];
    for (const filter of ALL_FILTERS) {
      for (const pkg of PACKAGES) {
        for (const [name, msg] of messages) {
          const step = onStage(empty, msg, { filter, pkg });
          const stage1 = msg.type === 'stage1' ? msg.stage1 : null;
          const stage2 = msg.type === 'stage2' ? msg.stage2 : null;
          const wanted = filter !== 'all' && expected(filter, stage1, stage2);
          assert.equal(step.fetchSeq, wanted ? 7 : null, `${filter} / package "${pkg}" / ${name}`);
          assert.equal(step.lists, empty, 'the lists change only when the event has been read');
        }
      }
    }
  });

  it('the event that was asked for enters the view only when both filters admit it', () => {
    const msg: StreamMessage = { type: 'stage1', seq: 7, stage1: s1(true) };
    // the server stored the row a moment before the message: the message is applied over it
    const stored = event(7, 'left-pad', { stage1: null });
    for (const pkg of PACKAGES) {
      const lists = onFetched(empty, stored, msg, { filter: 'candidates', pkg }, false);
      assert.deepEqual(seqs(lists.rows), pkg === 'other-package' ? [] : [7], `package "${pkg}"`);
      if (lists.rows[0]) assert.equal(lists.rows[0].stage1?.candidate, true);
    }
    // the review case in one line: package filter and Candidates together
    assert.deepEqual(seqs(onFetched(empty, stored, msg, { filter: 'candidates', pkg: 'left-pad' }, false).rows), [7]);
    // paused: the row waits in the buffer
    assert.deepEqual(seqs(onFetched(empty, stored, msg, { filter: 'candidates', pkg: '' }, true).buffer), [7]);
    // the row arrived by another way meanwhile: no duplicate
    const known = { rows: [event(7, 'left-pad', { stage1: s1(true) })], buffer: [] };
    assert.equal(onFetched(known, stored, msg, { filter: 'candidates', pkg: '' }, false), known);
    // a result that does not match is not added (a stage-2 result without an alert in the alerts view)
    assert.deepEqual(onFetched(empty, stored, { type: 'stage2', seq: 7, stage2: s2(false) }, { filter: 'alerts', pkg: '' }, false), empty);
  });

  it('both filters together', () => {
    const row = event(1, 'left-pad', { stage1: s1(true), stage2: s2(true) });
    for (const filter of ALL_FILTERS) {
      assert.equal(admits(row, { filter, pkg: '' }), true);
      assert.equal(admits(row, { filter, pkg: 'left-pad' }), true);
      assert.equal(admits(row, { filter, pkg: 'other-package' }), false);
    }
    assert.equal(admits(event(2), { filter: 'candidates', pkg: 'left-pad' }), false);
  });

  it('place puts a row into the list or into the buffer, never into both', () => {
    assert.deepEqual(place(empty, event(1), false), { rows: [event(1)], buffer: [] });
    assert.deepEqual(place(empty, event(1), true), { rows: [], buffer: [event(1)] });
  });

  it('other messages change nothing', () => {
    const lists = { rows: [event(1)], buffer: [] };
    assert.equal(onStage(lists, { type: '_state', state: 'open' }, { filter: 'alerts', pkg: '' }).lists, lists);
    assert.equal(onStage(lists, { type: '_resume', from: 1, last_seq: 2 }, { filter: 'alerts', pkg: '' }).fetchSeq, null);
  });
});
