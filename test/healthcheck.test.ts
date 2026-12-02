// The health check of a container follows the health of the pipeline (src/healthcheck.ts).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { healthFrom } from '../src/api/serialize.ts';
import { KINDS, verdict } from '../src/healthcheck.ts';
import type { Status } from '../src/web/queries.ts';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const status = (polledSecondsAgo: number | null, stage1Lag: number | null, queue: number): Status =>
  ({
    now: new Date(NOW),
    collector: polledSecondsAgo === null ? null : { lastSeq: 100, headSeq: 100, lag: 0, polledAt: new Date(NOW - polledSecondsAgo * 1000), advancedAt: new Date(NOW) },
    stage1: stage1Lag === null ? null : { lastSeq: 100 - stage1Lag, lag: stage1Lag, updatedAt: new Date(NOW) },
    stage2: { queue, lastAt: null },
    popular: null,
  }) as unknown as Status;

describe('container health check', () => {
  it('a working pipeline is healthy for every service', () => {
    const h = healthFrom(status(4, 0, 3), NOW);
    for (const kind of ['collector', 'stage1', 'stage2'] as const) assert.equal(verdict(kind, h).ok, true, kind);
  });

  it('a collector that is alive but silent for more than five minutes is unhealthy', () => {
    assert.equal(verdict('collector', healthFrom(status(299, 0, 0), NOW)).ok, true);
    const silent = verdict('collector', healthFrom(status(301, 0, 0), NOW));
    assert.equal(silent.ok, false);
    assert.match(silent.detail, /polled 301 s ago/);
    assert.equal(verdict('collector', healthFrom(status(null, 0, 0), NOW)).ok, false, 'never polled');
  });

  it('stage 1 is unhealthy when it is far behind the journal or never ran', () => {
    assert.equal(verdict('stage1', healthFrom(status(4, 4999, 0), NOW)).ok, true);
    assert.equal(verdict('stage1', healthFrom(status(4, 5000, 0), NOW)).ok, false);
    assert.equal(verdict('stage1', healthFrom(status(4, null, 0), NOW)).ok, false);
  });

  it('the kinds the script accepts', () => {
    assert.deepEqual(KINDS, ['web', 'collector', 'stage1', 'stage2', 'database']);
  });
});
