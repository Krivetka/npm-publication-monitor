// Health check of a container (HEALTHCHECK in Compose): exits 0 when the service does its
// work, 1 when it does not. A process that is alive but stuck is not healthy.
//
//   node src/healthcheck.ts web          the HTTP server answers
//   node src/healthcheck.ts collector    the feed was polled in the last 5 minutes
//   node src/healthcheck.ts stage1       stage 1 is less than 5 000 events behind the journal
//   node src/healthcheck.ts stage2       fewer than 500 candidates wait in the queue
//   node src/healthcheck.ts database     the database answers (popular, maintenance: they sleep between runs)

import { loadConfig } from './config.ts';
import { connect } from './db.ts';
import { status } from './db/status.ts';
import { healthFrom } from './lib/health.ts';

const LOOPBACK = '127.0.0.1';
const ANY_INTERFACE = ['0.0.0.0', '::'];
const WEB_TIMEOUT_MS = 4000;

export type Kind = 'web' | 'collector' | 'stage1' | 'stage2' | 'database';
export const KINDS: Kind[] = ['web', 'collector', 'stage1', 'stage2', 'database'];

// The rule of each kind, from the health of the pipeline (the same rule as GET /api/v1/health).
export function verdict(kind: Exclude<Kind, 'web' | 'database'>, health: ReturnType<typeof healthFrom>): { ok: boolean; detail: string } {
  return health.checks[kind] ?? { ok: false, detail: `no check named ${kind}` };
}

async function main(): Promise<number> {
  const kind = process.argv[2] as Kind;
  if (!KINDS.includes(kind)) {
    console.error(`usage: node src/healthcheck.ts ${KINDS.join('|')}`);
    return 2;
  }
  const cfg = loadConfig();
  if (kind === 'web') {
    // the address the web process listens on; "every interface" is reached through the loopback one
    const host = ANY_INTERFACE.includes(cfg.web.host) ? LOOPBACK : cfg.web.host;
    const res = await fetch(`http://${host}:${cfg.web.port}${cfg.web.basePath}/api/v1/status`, { signal: AbortSignal.timeout(WEB_TIMEOUT_MS) });
    console.log(`web: HTTP ${res.status}`);
    return res.ok ? 0 : 1;
  }
  const sql = connect(cfg.databaseUrl, 'healthcheck');
  try {
    if (kind === 'database') {
      await sql`select 1`;
      console.log('database: answers');
      return 0;
    }
    const v = verdict(kind, healthFrom(await status(sql)));
    console.log(`${kind}: ${v.detail}`);
    return v.ok ? 0 : 1;
  } finally {
    await sql.end({ timeout: 2 });
  }
}

if (import.meta.main) {
  main()
    .then((code) => process.exit(code))
    .catch((e) => {
      console.error(`healthcheck failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
