// Live feed: WebSocket stream of journal events, newest on top, in a virtualized list.
// Backfills the gap after (re)connect from GET /events?after=, pages older rows with
// GET /events?before=, updates rows in place when stage results arrive. What a message changes
// is decided in feed-state.js; this file holds the state and draws it.

import { html } from 'htm/preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Chips, ErrorBox, eventHref, Loading, Meter, packageHref, Verdict } from '../components.js';
import { logError } from '../errors.js';
import { FILTERS, filterParams, merge, onEvent, onFetched, onStage } from '../feed-state.js';
import * as f from '../format.js';
import { Icon } from '../icons.js';
import { Page } from '../layout.js';
import { buildQuery } from '../router.js';
import { VirtualList } from '../virtual-list.js';
import { subscribe, wsState } from '../ws.js';

function FeedRow({ row: r, fresh }) {
  const s1 = r.stage1,
    s2 = r.stage2;
  const chips = [...(s1?.features ?? []).filter((x) => x.weight > 0 || x.id === 'watchlist'), ...(s2?.features ?? [])];
  return html`<div class=${`frow${s2?.alert ? ' alert' : ''}${fresh ? ' fresh' : ''}`}>
    <a class="t" href=${eventHref(r.seq)}>${f.clock(r.observed_at)}</a>
    <a class="p" href=${packageHref(r.package)} title=${r.package}>${r.package}${r.deleted && html` <span class="muted">· deleted</span>`}</a>
    <div class="f">${chips.length ? html`<${Chips} features=${chips} withValue=${true} />` : html`<span class="muted">—</span>`}</div>
    <div class="m">${s2 ? html`<${Meter} value=${s2.final_score} scaleMax=${10} threshold=${4} hot=${s2.alert} />` : s1 ? html`<${Meter} value=${s1.prescore} scaleMax=${3} threshold=${2} />` : html`<span class="muted mono fs-xs">rev ${String(r.rev).split('-')[0]}</span>`}</div>
    <div class="v"><${Verdict} row=${r} /></div>
  </div>`;
}

const measureRow = () => (matchMedia('(max-width: 760px)').matches ? (matchMedia('(pointer: coarse)').matches ? 6.25 : 4.5) : 3.5) * parseFloat(getComputedStyle(document.documentElement).fontSize);

const EMPTY = { rows: [], buffer: [] };

export function FeedView({ query, nav }) {
  const filter = FILTERS.some(([k]) => k === query.filter) ? query.filter : 'all';
  const pkg = query.package || '';
  const view = { filter, pkg };
  // rows on the screen and rows held back while the reader is paused or scrolled away; the ref
  // holds the same value for the handlers of the stream, which must not read a stale render
  const [lists, setLists] = useState(EMPTY);
  const listsRef = useRef(EMPTY);
  const update = useCallback((fn) => {
    listsRef.current = fn(listsRef.current);
    setLists(listsRef.current);
  }, []);
  const { rows, buffer } = lists;
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exhausted, setExhausted] = useState(false);
  const [older, setOlder] = useState('idle'); // idle | loading | failed: the page of older rows
  const [state, setState] = useState(wsState());
  const [count, setCount] = useState(0); // live events seen since page open
  const freshRef = useRef(new Set());
  const atTop = useRef(true);
  const loadingOlder = useRef(false);
  const listRef = useRef(null);
  // rows are 3.5rem high, 4.5rem on a narrow screen, 6.25rem on a phone (two 44 px targets): the list needs the same figure in pixels
  // the figure follows the breakpoint: a rotation or a resized window changes the row of the stylesheet
  const [rowHeight, setRowHeight] = useState(measureRow);
  useEffect(() => {
    const queries = [matchMedia('(max-width: 760px)'), matchMedia('(pointer: coarse)')];
    const update = () => setRowHeight(measureRow());
    for (const q of queries) q.addEventListener('change', update);
    return () => {
      for (const q of queries) q.removeEventListener('change', update);
    };
  }, []);

  // Initial page and whenever the filter changes.
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    update(() => EMPTY);
    setExhausted(false);
    setOlder('idle');
    api
      .events(filterParams(view))
      .then((res) => {
        if (!alive) return;
        update((l) => ({ rows: merge(res.items, l.rows), buffer: l.buffer }));
        setExhausted(res.next_before === null || res.next_before === undefined);
      })
      .catch((e) => alive && setError(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [filter, pkg, update]);

  // Live stream.
  useEffect(() => {
    let alive = true;
    const held = () => pausedRef.current || !atTop.current;
    const unsubscribe = subscribe((m) => {
      if (m.type === '_state') return setState(m.state);
      if (m.type === '_resume') {
        // Reconnected: fetch what happened while the socket was down.
        if (m.from !== null && m.last_seq !== null && m.last_seq > m.from) {
          api
            .events({ ...filterParams(view), after: m.from, limit: 500 })
            .then((res) => alive && update((l) => ({ rows: merge(l.rows, res.items), buffer: l.buffer })))
            .catch((e) => logError('feed: resume', e));
        }
        return;
      }
      if (m.type === 'event') {
        const step = onEvent(listsRef.current, m.event, view, held());
        if (step.counted) setCount((c) => c + 1);
        if (!step.added) return;
        freshRef.current.add(m.event.seq);
        setTimeout(() => freshRef.current.delete(m.event.seq), 1500);
        update(() => step.lists);
        return;
      }
      if (m.type === 'stage1' || m.type === 'stage2') {
        const step = onStage(listsRef.current, m, view);
        update(() => step.lists);
        // the row is not in the lists and the result makes it match the stage filter: read the
        // event, then onFetched applies the package filter
        if (step.fetchSeq !== null) {
          api
            .event(step.fetchSeq)
            .then((card) => alive && update((l) => onFetched(l, { ...card.event, stage1: card.stage1, stage2: card.stage2 }, m, view, held())))
            .catch((e) => logError('feed: stage result', e));
        }
      }
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [filter, pkg, update]);

  const release = useCallback(() => {
    update((l) => ({ rows: merge(l.rows, l.buffer), buffer: [] }));
    const el = listRef.current?.querySelector('.vlist');
    if (el) el.scrollTop = 0;
  }, [update]);

  const loadOlder = useCallback(() => {
    const current = listsRef.current.rows;
    if (loadingOlder.current || exhausted || current.length === 0) return;
    loadingOlder.current = true;
    setOlder('loading');
    api
      .events({ ...filterParams(view), before: current[current.length - 1].seq })
      .then((res) => {
        update((l) => ({ rows: merge(l.rows, res.items), buffer: l.buffer }));
        if (res.next_before === null || res.next_before === undefined || res.items.length === 0) setExhausted(true);
        setOlder('idle');
      })
      .catch((e) => {
        logError('feed: older rows', e);
        setOlder('failed');
      })
      .finally(() => {
        loadingOlder.current = false;
      });
  }, [exhausted, filter, pkg, update]);
  // a failed page is not asked for again on every scroll event: the reader repeats it with the button
  const onNearEnd = useCallback(() => {
    if (older !== 'failed') loadOlder();
  }, [older, loadOlder]);

  const onScrollTop = useCallback((top) => {
    atTop.current = top;
  }, []);
  const setFilter = (k) => nav.go(`/feed${buildQuery({ filter: k === 'all' ? null : k, package: pkg || null })}`);
  const onSearch = (e) => {
    e.preventDefault();
    nav.go(`/feed${buildQuery({ filter: filter === 'all' ? null : filter, package: String(new FormData(e.currentTarget).get('package') ?? '').trim() || null })}`);
  };

  const hero = html`
    <div class="row-between">
      <div><h1>Live feed</h1><p class="lead">Every change of the npm registry as the collector sees it · stage results attach to rows as they arrive${pkg && html` · package <span class="mono">${pkg}</span>`}</p></div>
      <p class=${`pill ${state === 'open' ? 'ok' : 'warn'}`}>${state === 'open' ? html`<${Icon} name="check" size=${16} stroke=${2.4} />Live · ${f.int(count)} events since open` : html`<${Icon} name="clock" size=${16} stroke=${2.2} />${state === 'connecting' ? 'Connecting…' : 'Reconnecting…'}`}</p>
    </div>
    <div class="filters">
      ${FILTERS.map(([k, label]) => html`<button type="button" class="fpill" key=${k} aria-pressed=${filter === k ? 'true' : 'false'} onClick=${() => setFilter(k)}>${label}</button>`)}
      <button type="button" class="fpill" aria-pressed=${paused ? 'true' : 'false'} onClick=${() => {
        setPaused(!paused);
        if (paused) release();
      }} aria-label=${paused ? 'Resume the feed' : 'Pause the feed'}><${Icon} name=${paused ? 'play' : 'pause'} size=${14} />${paused ? 'Resume' : 'Pause'}</button>
      <form class="inline" onSubmit=${onSearch} role="search">
        <label class="sr" for="feed-pkg">Package</label><input id="feed-pkg" type="search" name="package" value=${pkg} placeholder="filter by package" autocomplete="off" />
        <button class="btn-ghost" type="submit">Filter</button>
      </form>
    </div>`;

  const header = buffer.length > 0 && html`<button type="button" class="banner" onClick=${release}><span role="status">${f.int(buffer.length)} new ${buffer.length === 1 ? 'event' : 'events'} — show</span></button>`;
  return html`<${Page} hero=${hero} mainClass="feed-main">
    <section ref=${listRef}>
      ${error && html`<${ErrorBox} error=${error} />`}
      <div class="panel feed-wrap">
        <div class="feed-head" aria-hidden="true"><span>Time</span><span>Package</span><span>Features</span><span>Score</span><span>Verdict</span></div>
        ${
          loading && rows.length === 0
            ? html`<${Loading} text="Loading the feed…" lines=${6} />`
            : html`<${VirtualList} items=${rows} rowHeight=${rowHeight} header=${header} onNearEnd=${onNearEnd} onScrollTop=${onScrollTop}
              renderRow=${(r) => html`<${FeedRow} row=${r} fresh=${freshRef.current.has(r.seq)} key=${r.seq} />`} />`
        }
      </div>
      ${older === 'loading' && html`<p class="feed-more" role="status"><span class="spinner" aria-hidden="true"></span>Loading older events…</p>`}
      ${older === 'failed' && html`<p class="feed-more" role="alert">Older events did not load. <button type="button" class="btn-link" onClick=${loadOlder}>Try again</button></p>`}
      <p class="muted m-0 fs-s">${f.int(rows.length)} rows loaded${exhausted ? ' · start of the journal reached' : ' · scroll down for older events'}${paused ? ' · paused' : ''}.</p>
    </section>
  </${Page}>`;
}
