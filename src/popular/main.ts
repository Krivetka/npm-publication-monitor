// Refreshes the snapshot of the top popular packages once a day (UTC).

import { setTimeout as sleep } from 'node:timers/promises';
import { loadConfig } from '../config.ts';
import { connect } from '../db.ts';
import { backoffDelay } from '../lib/backoff.ts';
import { HOUR_MS, SECOND_MS } from '../lib/time.ts';
import { stopOnSignal } from '../lib/worker.ts';
import { errFields, log } from '../log.ts';
import { fetchTopPackages, latestSnapshotDate, storeSnapshot } from './source.ts';

const cfg = loadConfig();
const sql = connect(cfg.databaseUrl, 'popular');
const stop = stopOnSignal();
// delay after a failed refresh: from half a minute to an hour
const RETRY_MIN_MS = 30 * SECOND_MS;
const RETRY_MAX_MS = HOUR_MS;

let attempt = 0;
while (!stop.signal.aborted) {
  let delayMs = cfg.popular.checkIntervalMs;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const latest = await latestSnapshotDate(sql);
    if (latest !== today) {
      const started = Date.now();
      const rows = await fetchTopPackages(cfg.popular.size, cfg.popular.requestTimeoutMs, stop.signal, cfg.popular.url);
      await storeSnapshot(sql, today, rows, cfg.popular.keepSnapshots);
      log.info('popular snapshot stored', { snapshot: today, count: rows.length, ms: Date.now() - started });
    }
    attempt = 0;
  } catch (e) {
    if (stop.signal.aborted) break;
    delayMs = backoffDelay(attempt++, RETRY_MIN_MS, RETRY_MAX_MS);
    log.warn('popular refresh failed', { ...errFields(e), attempt, delayMs });
  }
  await sleep(delayMs, undefined, { signal: stop.signal }).catch(() => {});
}

await sql.end({ timeout: 5 });
