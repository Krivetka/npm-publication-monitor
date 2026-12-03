// Data access of the REST API and the WebSocket stream, through Drizzle ORM (src/db/schema.ts).
// Read-mostly; the only writes are the verdicts of the analyst. Two statistics queries that
// have no table form (a series of days, sums next to counts) use typed SQL fragments of the
// same ORM; every value is a bound parameter.

import { and, asc, desc, eq, gt, gte, isNotNull, lt, lte, ne, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/orm.ts';
import { featureHit, feedEvent as e, finding as f, maintainerSet, sourceUsage as usage, stage1Hourly as hourly, stage1Result as r, stage2Result as s } from '../db/schema.ts';
import { type ApiEvent, type ApiFinding, type ApiStage1, type ApiStage2, type EventRow, toEvent, toFinding } from './serialize.ts';
import type { FindingBody } from './validate.ts';

// An event with what both stages and the analyst said about it: the row of every list.
const eventColumns = {
  seq: e.seq,
  package: e.package,
  rev: e.rev,
  deleted: e.deleted,
  observed_at: e.observedAt,
  observed_after: e.observedAfter,
  s1_prescore: r.prescore,
  s1_candidate: r.candidate,
  s1_features: r.features,
  s1_engine: r.engine,
  s2_kind: s.kind,
  s2_versions: s.versions,
  s2_prescore: s.prescore,
  s2_final_score: s.finalScore,
  s2_alert: s.alert,
  s2_features: s.features,
  s2_enriched_at: s.enrichedAt,
  s2_engine: s.engine,
  f_verdict: f.verdict,
  f_note: f.note,
  f_reference: f.reference,
  f_decided_at: f.decidedAt,
};

// feed_event with its optional stage results and verdict
const events = (db: Db) => db.select(eventColumns).from(e).leftJoin(r, eq(r.seq, e.seq)).leftJoin(s, eq(s.seq, e.seq)).leftJoin(f, eq(f.seq, e.seq));

const hoursAgo = (hours: number): SQL => sql`now() - make_interval(hours => ${hours})`;
const firstDay = (days: number): SQL => sql`date_trunc('day', now()) - make_interval(days => ${days - 1})`;
// a list of names as one parameter (a text array), not as one parameter per name
const textArray = (names: string[]): SQL => sql`${`{${names.map((n) => `"${n.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`}::text[]`;

export interface EventFilters {
  before?: number;
  after?: number;
  limit: number;
  package?: string;
  flagged?: boolean;
  candidate?: boolean;
  feature?: string;
  // the stage that fires the feature, when the catalogue knows the id
  featureStage?: 1 | 2;
  alert?: boolean;
  minScore?: number;
}

export interface EventPage {
  items: ApiEvent[];
  next_before: number | null;
}

// A feature belongs to one stage, so the filter reads one table and its index serves it:
// 2 to 75 ms on a journal of five million events. An OR over the two joined tables can use
// no index and took 2 to 10 s for a rare feature (measured on 3 December 2026). An id that
// the catalogue does not know, a retired feature, is looked up in both tables by two
// sub-queries.
function featureFilter(json: string, stage: 1 | 2 | undefined): SQL {
  if (stage === 1) return sql`${r.features} @> ${json}::jsonb`;
  if (stage === 2) return sql`${s.features} @> ${json}::jsonb`;
  return sql`(exists (select 1 from stage1_result x where x.seq = ${e.seq} and x.features @> ${json}::jsonb)
    or exists (select 1 from stage2_result y where y.seq = ${e.seq} and y.features @> ${json}::jsonb))`;
}

export async function listEvents(db: Db, filters: EventFilters): Promise<EventPage> {
  const featureJson = filters.feature ? JSON.stringify([{ id: filters.feature }]) : null;
  const where = and(
    // a filter on a stage result keeps only the events that have one
    filters.flagged === true || filters.candidate === true ? isNotNull(r.seq) : undefined,
    filters.alert === true || filters.minScore !== undefined ? isNotNull(s.seq) : undefined,
    filters.before !== undefined ? lt(e.seq, filters.before) : undefined,
    filters.after !== undefined ? gt(e.seq, filters.after) : undefined,
    filters.package !== undefined ? eq(e.package, filters.package) : undefined,
    filters.candidate === true ? eq(r.candidate, true) : undefined,
    featureJson !== null ? featureFilter(featureJson, filters.featureStage) : undefined,
    filters.alert === true ? eq(s.alert, true) : undefined,
    filters.minScore !== undefined ? gte(s.finalScore, filters.minScore) : undefined,
  );
  const rows: EventRow[] = await events(db)
    .where(where)
    .orderBy(filters.after !== undefined ? asc(e.seq) : desc(e.seq))
    .limit(filters.limit + 1);
  const more = rows.length > filters.limit;
  const items = rows.slice(0, filters.limit).map(toEvent);
  return { items, next_before: more && filters.after === undefined ? items.at(-1)!.seq : null };
}

export interface DependencyAlerts {
  packages: number;
  days: { day: string; alerts: number }[];
  items: ApiEvent[];
}

// Alerts on the packages of one consumer (US5.7): the list for the period, newest first, and
// the count for every day of it. The time condition lets the planner skip old partitions.
export async function dependencyAlerts(db: Db, names: string[], days: number, limit = 500): Promise<DependencyAlerts> {
  const mine = sql`${s.package} = any(${textArray(names)})`;
  const [rows, perDay] = await Promise.all([
    db
      .select(eventColumns)
      .from(s)
      .innerJoin(e, and(eq(e.seq, s.seq), eq(e.observedAt, s.eventTime)))
      .leftJoin(r, eq(r.seq, s.seq))
      .leftJoin(f, eq(f.seq, s.seq))
      .where(and(eq(s.alert, true), gte(s.eventTime, firstDay(days)), mine))
      .orderBy(desc(s.seq))
      .limit(limit),
    // every day of the period, also the days without an alert
    db.execute<{ day: string; alerts: number }>(sql`
      select to_char(d, 'YYYY-MM-DD') as day, count(${s.seq})::int as alerts
      from generate_series(${firstDay(days)}, date_trunc('day', now()), interval '1 day') d
      left join ${s} on ${s.alert} and ${s.eventTime} >= d and ${s.eventTime} < d + interval '1 day' and ${mine}
      group by d
      order by d`),
  ]);
  return { packages: names.length, days: perDay.map((d) => ({ day: d.day, alerts: d.alerts })), items: (rows as EventRow[]).map(toEvent) };
}

export async function eventBySeq(db: Db, seq: number): Promise<ApiEvent | null> {
  const [row] = await events(db).where(eq(e.seq, seq)).limit(1);
  return row ? toEvent(row) : null;
}

export async function eventsBetween(db: Db, afterSeq: number, upToSeq: number, limit: number): Promise<ApiEvent[]> {
  const rows: EventRow[] = await events(db)
    .where(and(gt(e.seq, afterSeq), lte(e.seq, upToSeq)))
    .orderBy(asc(e.seq))
    .limit(limit);
  return rows.map(toEvent);
}

export async function maxSeq(db: Db): Promise<number> {
  const [row] = await db.select({ m: sql<number | null>`max(${e.seq})`.mapWith(Number) }).from(e);
  return row?.m ?? 0;
}

const stage2Columns = { kind: s.kind, versions: s.versions, prescore: s.prescore, final_score: s.finalScore, alert: s.alert, features: s.features, enriched_at: s.enrichedAt, engine: s.engine };

export interface Stage2Full extends ApiStage2 {
  evidence: Record<string, unknown>;
  sources: Record<string, unknown>;
}

export async function stage2Full(db: Db, seq: number): Promise<Stage2Full | null> {
  const [row] = await db
    .select({ ...stage2Columns, evidence: s.evidence, sources: s.sources })
    .from(s)
    .where(eq(s.seq, seq))
    .limit(1);
  return row ? { ...row, enriched_at: row.enriched_at.toISOString() } : null;
}

export async function stage1Summaries(db: Db, seqs: number[]): Promise<Map<number, ApiStage1>> {
  const out = new Map<number, ApiStage1>();
  if (seqs.length === 0) return out;
  const rows = await db
    .select({ seq: r.seq, prescore: r.prescore, candidate: r.candidate, features: r.features, engine: r.engine })
    .from(r)
    .where(sql`${r.seq} = any(${`{${seqs.map((n) => Math.trunc(n)).join(',')}}`}::bigint[])`);
  for (const row of rows) out.set(row.seq, { prescore: row.prescore, candidate: row.candidate, features: row.features, engine: row.engine });
  return out;
}

export async function stage2Summary(db: Db, seq: number): Promise<ApiStage2 | null> {
  const [row] = await db.select(stage2Columns).from(s).where(eq(s.seq, seq)).limit(1);
  return row ? { ...row, enriched_at: row.enriched_at.toISOString() } : null;
}

export async function packageEvents(db: Db, name: string, limit: number, excludeSeq?: number): Promise<ApiEvent[]> {
  const rows: EventRow[] = await events(db)
    .where(and(eq(e.package, name), excludeSeq !== undefined ? ne(e.seq, excludeSeq) : undefined))
    .orderBy(desc(e.seq))
    .limit(limit);
  return rows.map(toEvent);
}

export interface MaintainerSetRow {
  package: string;
  seq: number;
  observed_at: string;
  maintainers: string[];
  added: string[];
  removed: string[];
}

export async function maintainerHistory(db: Db, name: string): Promise<MaintainerSetRow[]> {
  const m = maintainerSet;
  const rows = await db.select({ package: m.package, seq: m.seq, observed_at: m.observedAt, maintainers: m.maintainers, added: m.added, removed: m.removed }).from(m).where(eq(m.package, name)).orderBy(asc(m.seq));
  return rows.map((row) => ({ ...row, observed_at: row.observed_at.toISOString() }));
}

export async function eventExists(db: Db, seq: number): Promise<boolean> {
  const [row] = await db.select({ seq: e.seq }).from(e).where(eq(e.seq, seq)).limit(1);
  return row !== undefined;
}

// One verdict per event: a second one replaces the first (the database keeps the history).
// The verdict carries the time of its event, which the foreign key to the journal needs.
export async function putFinding(db: Db, seq: number, body: FindingBody): Promise<ApiFinding> {
  const [event] = await db.select({ observedAt: e.observedAt }).from(e).where(eq(e.seq, seq)).limit(1);
  if (!event) throw new Error(`putFinding: no event ${seq}`);
  const [row] = await db
    .insert(f)
    .values({ seq, observedAt: event.observedAt, verdict: body.verdict, note: body.note, reference: body.reference, decidedAt: sql`now()` })
    .onConflictDoUpdate({ target: f.seq, set: { verdict: body.verdict, note: body.note, reference: body.reference, decidedAt: sql`now()` } })
    .returning({ verdict: f.verdict, note: f.note, reference: f.reference, decided_at: f.decidedAt });
  return toFinding(seq, row!)!;
}

export async function deleteFinding(db: Db, seq: number): Promise<boolean> {
  const removed = await db.delete(f).where(eq(f.seq, seq)).returning({ seq: f.seq });
  return removed.length > 0;
}

export async function listFindings(db: Db, verdict: FindingBody['verdict'] | undefined, limit: number): Promise<ApiFinding[]> {
  const rows = await db
    .select({ seq: f.seq, verdict: f.verdict, note: f.note, reference: f.reference, decided_at: f.decidedAt })
    .from(f)
    .where(verdict ? eq(f.verdict, verdict) : undefined)
    .orderBy(desc(f.decidedAt))
    .limit(limit);
  return rows.map((row) => toFinding(row.seq, row)!);
}

export interface Totals {
  hours: number;
  events: number;
  processed: number;
  flagged: number;
  candidates: number;
  enriched: number;
  alerts: number;
}

export async function totals(db: Db, hours: number): Promise<Totals> {
  const since = hoursAgo(hours);
  const [row] = await db
    .select({
      events: sql<number>`(select count(*)::int from ${e} where ${e.observedAt} > ${since})`,
      processed: sql<number>`coalesce(sum(${hourly.processed}), 0)::int`,
      flagged: sql<number>`coalesce(sum(${hourly.flagged}), 0)::int`,
      candidates: sql<number>`coalesce(sum(${hourly.candidates}), 0)::int`,
      enriched: sql<number>`(select count(*)::int from ${s} where ${s.eventTime} > ${since})`,
      alerts: sql<number>`(select count(*)::int from ${s} where ${s.alert} and ${s.eventTime} > ${since})`,
    })
    .from(hourly)
    .where(gt(hourly.hour, since));
  return { hours, ...row! };
}

export async function featureCounts(db: Db, hours: number): Promise<{ stage: number; id: string; count: number }[]> {
  const n = sql<number>`count(*)::int`;
  return db
    .select({ stage: sql<number>`${featureHit.stage}::int`, id: featureHit.featureId, count: n })
    .from(featureHit)
    .where(gt(featureHit.eventTime, hoursAgo(hours)))
    .groupBy(featureHit.stage, featureHit.featureId)
    .orderBy(asc(featureHit.stage), desc(n));
}

export async function sourceUsage(db: Db, hours: number): Promise<{ source: string; requests: number; errors: number; skipped: number }[]> {
  return db
    .select({ source: usage.source, requests: sql<number>`sum(${usage.requests})::int`, errors: sql<number>`sum(${usage.errors})::int`, skipped: sql<number>`sum(${usage.skipped})::int` })
    .from(usage)
    .where(gt(usage.hour, hoursAgo(hours)))
    .groupBy(usage.source)
    .orderBy(asc(usage.source));
}
