import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectGap, GAP_LIMIT_MS } from '../src/collector/gaps.ts';

const at = (min: number) => new Date(Date.UTC(2026, 11, 2, 10, 0, 0) + min * 60_000);

describe('detectGap', () => {
  it('a quiet feed is not a gap: polls that succeed within the limit', () => {
    assert.equal(detectGap({ lastPoll: at(0), now: at(4), firstPollOfProcess: false, failures: 0 }), null);
    assert.equal(detectGap({ lastPoll: at(0), now: new Date(at(0).getTime() + GAP_LIMIT_MS), firstPollOfProcess: false, failures: 3 }), null);
  });

  it('a first start has no gap', () => {
    assert.equal(detectGap({ lastPoll: null, now: at(600), firstPollOfProcess: true, failures: 0 }), null);
  });

  it('a process that starts long after the last stored poll was not running', () => {
    const gap = detectGap({ lastPoll: at(0), now: at(600), firstPollOfProcess: true, failures: 0 });
    assert.deepEqual(gap, { from: at(0), to: at(600), minutes: 600, cause: 'not running' });
  });

  it('failures before the first poll of a process do not change the cause', () => {
    assert.equal(detectGap({ lastPoll: at(0), now: at(30), firstPollOfProcess: true, failures: 5 })!.cause, 'not running');
  });

  it('a running process whose polls failed', () => {
    const gap = detectGap({ lastPoll: at(0), now: at(27.5), firstPollOfProcess: false, failures: 9 })!;
    assert.equal(gap.cause, 'polls failed');
    assert.equal(gap.minutes, 27.5);
  });

  it('a running process that did not poll and did not fail', () => {
    assert.equal(detectGap({ lastPoll: at(0), now: at(20), firstPollOfProcess: false, failures: 0 })!.cause, 'loop stalled');
  });

  it('the limit can be set', () => {
    assert.equal(detectGap({ lastPoll: at(0), now: at(2), firstPollOfProcess: false, failures: 1 }, 60_000)!.cause, 'polls failed');
  });
});
