// The health rule of the pipeline. One rule for GET /api/v1/health and for the health checks
// of the containers (src/healthcheck.ts).

import type { Status } from '../db/status.ts';
import { SECOND_MS } from './time.ts';

// The collector is unhealthy when it has not polled the feed for this long.
export const COLLECTOR_SILENCE_LIMIT_S = 300;
// Stage 1 is unhealthy when it is this many events behind the journal.
export const STAGE1_LAG_LIMIT = 5000;
// A longer queue of stage 2 is reported, and does not fail the check.
export const STAGE2_QUEUE_NOTE = 500;

export interface Health {
  ok: boolean;
  checks: Record<string, { ok: boolean; detail: string }>;
}

// Stage 2 is reported but does not fail the check: its queue depends on external sources.
export function healthFrom(s: Status, now = Date.now()): Health {
  const polledAgoS = s.collector ? Math.round((now - new Date(s.collector.polledAt).getTime()) / SECOND_MS) : null;
  const collector = { ok: polledAgoS !== null && polledAgoS <= COLLECTOR_SILENCE_LIMIT_S, detail: polledAgoS === null ? 'never polled' : `polled ${polledAgoS} s ago` };
  const stage1 = { ok: s.stage1 !== null && s.stage1.lag < STAGE1_LAG_LIMIT, detail: s.stage1 ? `${s.stage1.lag} events behind the journal` : 'never ran' };
  const stage2 = { ok: s.stage2.queue < STAGE2_QUEUE_NOTE, detail: `${s.stage2.queue} candidates queued (informational)` };
  return { ok: collector.ok && stage1.ok, checks: { collector, stage1, stage2 } };
}
