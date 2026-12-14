// State of the pipeline and the two time series of the dashboard. Read-only, plain SQL: these
// queries have no table form (generated series, estimates of the planner), and the health
// check of the containers uses the first one without the ORM.

import type { Sql } from '../db.ts';
import { FEED_NAME as FEED, STAGE1_NAME as STAGE1 } from '../lib/names.ts';

export interface Status {
  collector: { lastSeq: number; headSeq: number | null; polledAt: Date; advancedAt: Date } | null;
  stage1: { lastSeq: number; updatedAt: Date; lag: number } | null;
  stage2: { queue: number; lastAt: Date | null };
  popular: { snapshot: string | null; names: number };
  journal: { first: Date | null; estimate: number };
}

export async function status(sql: Sql): Promise<Status> {
  const [c] = await sql<{ last_seq: string; head_seq: string | null; polled_at: Date; advanced_at: Date }[]>`
    select last_seq, head_seq, polled_at, advanced_at from collector_state where feed = ${FEED}`;
  const [s1] = await sql<{ last_seq: string; updated_at: Date }[]>`select last_seq, updated_at from stage_cursor where stage = ${STAGE1}`;
  const [lag] = s1 ? await sql<{ n: number }[]>`select count(*)::int as n from feed_event where seq > ${s1.last_seq}` : [{ n: 0 }];
  const [q] = await sql<{ n: number; last: Date | null }[]>`
    select (select count(*)::int from stage1_result r
            where r.candidate and not exists (select 1 from stage2_result s where s.seq = r.seq)) as n,
           (select max(enriched_at) from stage2_result) as last`;
  const [p] = await sql<{ s: string | null; n: number }[]>`
    select max(snapshot)::text as s,
           (select count(*)::int from popular_package where snapshot = (select max(snapshot) from popular_package)) as n
    from popular_package`;
  // feed_event is partitioned: the planner estimate lives on the partitions, not the parent
  const [j] = await sql<{ first: Date | null; estimate: string }[]>`
    select (select min(observed_at) from feed_event) as first,
           (select coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint
            from pg_inherits i join pg_class c on c.oid = i.inhrelid
            where i.inhparent = 'feed_event'::regclass) as estimate`;
  return {
    collector: c ? { lastSeq: Number(c.last_seq), headSeq: c.head_seq === null ? null : Number(c.head_seq), polledAt: c.polled_at, advancedAt: c.advanced_at } : null,
    stage1: s1 ? { lastSeq: Number(s1.last_seq), updatedAt: s1.updated_at, lag: lag?.n ?? 0 } : null,
    stage2: { queue: q?.n ?? 0, lastAt: q?.last ?? null },
    popular: { snapshot: p?.s ?? null, names: p?.n ?? 0 },
    journal: { first: j?.first ?? null, estimate: Number(j?.estimate ?? 0) },
  };
}

export interface HourRow {
  hour: Date;
  processed: number;
  candidates: number;
  enriched: number;
  alerts: number;
}

export async function hourly(sql: Sql, hours: number): Promise<HourRow[]> {
  return sql<HourRow[]>`
    select h.hour,
           coalesce(s.processed, 0)::int as processed,
           coalesce(s.candidates, 0)::int as candidates,
           coalesce(a.enriched, 0)::int as enriched,
           coalesce(a.alerts, 0)::int as alerts
    from generate_series(date_trunc('hour', now()) - make_interval(hours => ${hours - 1}), date_trunc('hour', now()), interval '1 hour') as h(hour)
    left join stage1_hourly s on s.hour = h.hour
    left join (
      select date_trunc('hour', event_time) as hour, count(*) as enriched, count(*) filter (where alert) as alerts
      from stage2_result where event_time > now() - make_interval(hours => ${hours})
      group by 1
    ) a on a.hour = h.hour
    order by h.hour`;
}

// Events per minute over the last hour (the current, incomplete minute is excluded).
export async function pulse(sql: Sql): Promise<{ minute: Date; n: number }[]> {
  return sql<{ minute: Date; n: number }[]>`
    select m as minute, coalesce(x.n, 0)::int as n
    from generate_series(date_trunc('minute', now()) - interval '60 minutes', date_trunc('minute', now()) - interval '1 minute', interval '1 minute') as m
    left join (
      select date_trunc('minute', observed_at) as mm, count(*) as n
      from feed_event where observed_at >= date_trunc('minute', now()) - interval '60 minutes'
      group by 1
    ) x on x.mm = m
    order by m`;
}
