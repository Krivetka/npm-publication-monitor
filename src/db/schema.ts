// The tables the API reads, as Drizzle ORM definitions. The migrations (migrations/*.sql) stay
// the source of the database structure: they hold what an ORM schema cannot say — partitions,
// CHECK constraints, triggers, roles. This file is the typed view of the same tables for the
// queries of the API (src/api/queries.ts); test/api-http.test.ts compares it with the
// database, so a migration that changes a column fails a test until this file follows.

import { bigint, boolean, integer, jsonb, pgTable, pgView, real, smallint, text, timestamp } from 'drizzle-orm/pg-core';
import type { Feature } from '../lib/feature.ts';

const seq = (name = 'seq') => bigint(name, { mode: 'number' });
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export type Stage2Kind = 'publish' | 'metadata' | 'package_missing' | 'error';
export type Verdict = 'confirmed' | 'false_positive' | 'undecided';

// The journal: one row per change of the registry feed, partitioned by month.
export const feedEvent = pgTable('feed_event', {
  seq: seq().notNull(),
  package: text('package').notNull(),
  rev: text('rev').notNull(),
  deleted: boolean('deleted').notNull(),
  observedAt: time('observed_at').notNull(),
  observedAfter: time('observed_after'),
});

export const stage1Result = pgTable('stage1_result', {
  seq: seq().primaryKey(),
  package: text('package').notNull(),
  eventTime: time('event_time').notNull(),
  prescore: real('prescore').notNull(),
  candidate: boolean('candidate').notNull(),
  features: jsonb('features').$type<Feature[]>().notNull(),
  engine: text('engine').notNull(),
});

export const stage2Result = pgTable('stage2_result', {
  seq: seq().primaryKey(),
  package: text('package').notNull(),
  eventTime: time('event_time').notNull(),
  enrichedAt: time('enriched_at').notNull(),
  kind: text('kind').$type<Stage2Kind>().notNull(),
  versions: text('versions').array().notNull(),
  prescore: real('prescore').notNull(),
  finalScore: real('final_score').notNull(),
  alert: boolean('alert').notNull(),
  features: jsonb('features').$type<Feature[]>().notNull(),
  evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
  sources: jsonb('sources').$type<Record<string, unknown>>().notNull(),
  engine: text('engine').notNull(),
  evidencePurgedAt: time('evidence_purged_at'),
});

// The verdict of an analyst on an event: the one table the API writes.
export const finding = pgTable('finding', {
  seq: seq().primaryKey(),
  verdict: text('verdict').$type<Verdict>().notNull(),
  note: text('note'),
  reference: text('reference'),
  decidedAt: time('decided_at').notNull(),
  observedAt: time('observed_at').notNull(),
});

export const maintainerSet = pgTable('maintainer_set', {
  package: text('package').notNull(),
  seq: seq().notNull(),
  observedAt: time('observed_at').notNull(),
  maintainers: text('maintainers').array().notNull(),
  added: text('added').array().notNull(),
  removed: text('removed').array().notNull(),
});

export const stage1Hourly = pgTable('stage1_hourly', {
  hour: time('hour').primaryKey(),
  processed: integer('processed').notNull(),
  flagged: integer('flagged').notNull(),
  candidates: integer('candidates').notNull(),
});

export const sourceUsage = pgTable('source_usage', {
  hour: time('hour').notNull(),
  source: text('source').notNull(),
  requests: integer('requests').notNull(),
  errors: integer('errors').notNull(),
  skipped: integer('skipped').notNull(),
});

// A view of the database: one row per fired feature of both stages.
export const featureHit = pgView('feature_hit', {
  seq: seq(),
  stage: smallint('stage').notNull(),
  featureId: text('feature_id').notNull(),
  weight: real('weight'),
  eventTime: time('event_time').notNull(),
}).existing();

export const tables = { feedEvent, stage1Result, stage2Result, finding, maintainerSet, stage1Hourly, sourceUsage };
