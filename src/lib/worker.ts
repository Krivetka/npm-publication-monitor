// What every worker process does the same way: stop on a signal, repeat a failed write.

import { setTimeout as sleep } from 'node:timers/promises';
import { errFields, log } from '../log.ts';
import { backoffDelay } from './backoff.ts';

// An abort controller that fires on SIGINT or SIGTERM. The loop of the process ends its step,
// closes its connections and exits with code 0.
export function stopOnSignal(): AbortController {
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      log.info('shutdown requested', { signal });
      stop.abort();
    });
  }
  return stop;
}

// Repeats a write until it succeeds, with a growing delay. The work before the write is
// already done and must not be done twice, so only the write is repeated. Throws only when
// the process is stopping.
export async function persistWithRetry(write: () => Promise<void>, signal: AbortSignal, what: string, fields: Record<string, unknown> = {}): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (e) {
      if (signal.aborted) throw e;
      const delayMs = backoffDelay(attempt);
      log.warn(`${what} persist failed, retrying`, { ...errFields(e), ...fields, attempt: attempt + 1, delayMs });
      await sleep(delayMs, undefined, { signal }).catch(() => {});
    }
  }
}
