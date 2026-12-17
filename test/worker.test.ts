import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../src/lib/time.ts';
import { persistWithRetry } from '../src/lib/worker.ts';

describe('persistWithRetry', () => {
  it('returns after the first write that succeeds', async () => {
    let calls = 0;
    await persistWithRetry(async () => void calls++, new AbortController().signal, 'test');
    assert.equal(calls, 1);
  });

  it('repeats a failed write and does not repeat a successful one', async (t) => {
    t.mock.method(Math, 'random', () => 0); // no delay between the attempts
    let calls = 0;
    await persistWithRetry(async () => {
      if (++calls < 3) throw new Error('database is away');
    }, new AbortController().signal, 'test');
    assert.equal(calls, 3);
  });

  it('gives the failure back when the process is stopping', async () => {
    const stop = new AbortController();
    await assert.rejects(
      persistWithRetry(async () => {
        stop.abort();
        throw new Error('connection closed');
      }, stop.signal, 'test'),
      /connection closed/,
    );
  });
});

describe('durations', () => {
  it('are in milliseconds', () => {
    assert.equal(MINUTE_MS, 60_000);
    assert.equal(HOUR_MS, 3_600_000);
    assert.equal(DAY_MS, 86_400_000);
  });
});
