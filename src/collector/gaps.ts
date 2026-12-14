// Downtime of the collector, apart from silence of the feed.
//
// A quiet feed is a series of polls that succeed and bring no event: that is not a gap. A gap
// is a time without one successful poll. The journal already shows where the gaps are (the
// events of a gap carry a wide appearance interval); this module says why a gap happened, so
// that the coverage of the observation period (KPI-1) can be explained and not only measured.

export const GAP_LIMIT_MS = 300_000;

export type GapCause =
  // the process was not running: a restart of the container or of the host
  | 'not running'
  // the process ran and every poll failed: the feed, the network or the database
  | 'polls failed'
  // the process ran and did not poll, with no failure: the machine slept or the loop was blocked
  | 'loop stalled';

export interface Gap {
  from: Date;
  to: Date;
  minutes: number;
  cause: GapCause;
}

export interface GapInput {
  // the last successful poll before now; null when there was none (a first start)
  lastPoll: Date | null;
  now: Date;
  // true for the first successful poll of this process
  firstPollOfProcess: boolean;
  // failed polls of this process since the last successful one
  failures: number;
}

export function detectGap({ lastPoll, now, firstPollOfProcess, failures }: GapInput, limitMs = GAP_LIMIT_MS): Gap | null {
  if (lastPoll === null) return null;
  const ms = now.getTime() - lastPoll.getTime();
  if (ms <= limitMs) return null;
  // failures before the first poll of a process do not explain the time before it started
  const cause: GapCause = firstPollOfProcess ? 'not running' : failures > 0 ? 'polls failed' : 'loop stalled';
  return { from: lastPoll, to: now, minutes: Math.round(ms / 6000) / 10, cause };
}
