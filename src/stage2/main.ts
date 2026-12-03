// Stage 2 worker: takes stage 1 candidates, enriches them and writes the result.

import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from '../config.ts';
import { connect } from '../db.ts';
import { backoffDelay } from '../lib/backoff.ts';
import { DAY_MS, MINUTE_MS, SECOND_MS } from '../lib/time.ts';
import { persistWithRetry, stopOnSignal } from '../lib/worker.ts';
import { errFields, log } from '../log.ts';
import { enrichCandidate, type Stage2Outcome } from './enrich.ts';
import { STAGE2_PARAMS, stage2EngineId } from './params.ts';
import { Sources } from './sources.ts';
import { domainCache, loadQueue, persistOutcome, priorAlert } from './store.ts';

const cfg = loadConfig();
const params = STAGE2_PARAMS;
const engine = stage2EngineId(params);
const sql = connect(cfg.databaseUrl, 'stage2');
const sources = new Sources({ githubToken: cfg.stage2.githubToken, timeoutMs: cfg.stage2.requestTimeoutMs, perHour: cfg.stage2.perHour, urls: cfg.stage2.urls });
const domains = domainCache(sql, cfg.stage2.rdapCacheDays);
const MAX_ATTEMPTS = cfg.stage2.maxAttempts;
// candidates read from the queue in one step
const QUEUE_BATCH = 100;
// a version that is not yet in the package document: look again after this time
const DEFER_MS = 2 * MINUTE_MS;
// a source that failed: the delay grows between these limits
const RETRY_MIN_MS = 30 * SECOND_MS;
const RETRY_MAX_MS = 30 * MINUTE_MS;
// a progress line of the log; a deferred candidate that left the queue is forgotten after a day
const REPORT_INTERVAL_MS = MINUTE_MS;
const FORGET_DEFERRED_MS = DAY_MS;

const stop = stopOnSignal();

// Deferred candidates: the version is not yet visible in the packument or a source is down.
const deferred = new Map<number, { until: number; attempts: number }>();

// The usage counters are taken once: a repeated write must not lose them.
function persist(o: Stage2Outcome): Promise<void> {
  const usage = sources.usage.drain();
  return persistWithRetry(() => persistOutcome(sql, engine, o, usage), stop.signal, 'stage2', { seq: o.seq });
}

log.info('stage2 started', { engine, github: cfg.stage2.githubToken ? 'token' : 'anonymous', perHour: cfg.stage2.perHour });

let attempt = 0;
let report = { done: 0, alerts: 0, deferred: 0, at: Date.now() };

while (!stop.signal.aborted) {
  try {
    const now = Date.now();
    const waiting = [...deferred].filter(([, d]) => d.until > now).map(([seq]) => seq);
    // One candidate a step, and the queue is read again: a watchlist candidate that arrives
    // goes first. The rest of the page only gives the length of the queue for the log.
    const queue = await loadQueue(sql, QUEUE_BATCH, params.settleMs, waiting);
    const next = queue[0];
    attempt = 0;

    if (!next) {
      await sleep(cfg.stage2.pollIntervalMs, undefined, { signal: stop.signal });
    } else {
      const result = await enrichCandidate(next, sources, domains, params);
      if (result === 'defer' || result === 'retry') {
        const d = deferred.get(next.seq) ?? { until: 0, attempts: 0 };
        d.attempts++;
        d.until = Date.now() + (result === 'defer' ? DEFER_MS : backoffDelay(d.attempts, RETRY_MIN_MS, RETRY_MAX_MS));
        deferred.set(next.seq, d);
        report.deferred++;
        if (result === 'retry' && d.attempts >= MAX_ATTEMPTS) {
          // the packument never arrived: record what we have so the queue does not stall
          deferred.delete(next.seq);
          await persist({
            seq: next.seq,
            package: next.package,
            eventTime: next.observedAt,
            kind: 'error',
            versions: [],
            prescore: next.prescore,
            finalScore: next.prescore,
            alert: false,
            features: [],
            evidence: {},
            sources: { registry: { skipped: 'error', attempts: d.attempts } },
          });
        }
      } else {
        deferred.delete(next.seq);
        // One alert per package per window: a pipeline republishing every minute would
        // otherwise raise a new alert per event. The repeat keeps its score and evidence.
        if (result.alert) {
          const prior = await priorAlert(sql, result.package, params.alertRepeatHours);
          if (prior !== null) {
            result.alert = false;
            result.sources = { ...result.sources, repeat_of: prior };
          }
        }
        await persist(result);
        report.done++;
        if (result.alert) {
          report.alerts++;
          log.warn('ALERT', {
            package: result.package,
            versions: result.versions,
            score: result.finalScore,
            features: result.features.map((f) => f.id),
          });
        }
      }
    }

    if (Date.now() - report.at >= REPORT_INTERVAL_MS) {
      log.info('stage2 progress', { queue: queue.length, done: report.done, alerts: report.alerts, deferred: report.deferred, waiting: deferred.size });
      report = { done: 0, alerts: 0, deferred: 0, at: Date.now() };
      for (const [seq, d] of deferred) if (d.until < Date.now() - FORGET_DEFERRED_MS) deferred.delete(seq);
    }
  } catch (e) {
    if (stop.signal.aborted) break;
    const delayMs = backoffDelay(attempt++);
    log.warn('stage2 loop failed, retrying', { ...errFields(e), attempt, delayMs });
    await sleep(delayMs, undefined, { signal: stop.signal }).catch(() => {});
  }
}

await sql.end({ timeout: 5 });
log.info('stage2 stopped');
