import { readFileSync } from 'node:fs';

// Configuration from environment variables. Locally .env is loaded by
// `node --env-file-if-exists=.env`; in docker compose via the environment section.

function str(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== '') return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`environment variable ${name} is not set`);
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const v = Number(raw);
  if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${name}: expected a non-negative integer, got "${raw}"`);
  return v;
}

// a base address, without a slash at its end
const url = (name: string, fallback: string): string => str(name, fallback).replace(/\/+$/, '');

// A database address. DATABASE_PASSWORD_FILE names a file that holds the password (a secret
// mounted into the container); the password then stays out of the environment of the process.
function dbUrl(name: string, fallback?: string): string {
  const address = str(name, fallback);
  const file = process.env.DATABASE_PASSWORD_FILE;
  if (!file) return address;
  const u = new URL(address);
  u.password = readFileSync(file, 'utf8').trim();
  return u.href;
}

function optionalInt(name: string): number | null {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? null : int(name, 0);
}

export function loadConfig() {
  return {
    // Three database roles (deploy/db-roles.sql). DATABASE_URL is the pipeline role; the other
    // two fall back to it, so a single-role development setup needs one variable only.
    databaseUrl: dbUrl('DATABASE_URL'),
    databaseAdminUrl: dbUrl('DATABASE_URL_ADMIN', str('DATABASE_URL')),
    databaseWebUrl: dbUrl('DATABASE_URL_WEB', str('DATABASE_URL')),
    maintenance: {
      intervalMs: int('MAINTENANCE_INTERVAL_MS', 86_400_000),
      // retention period of the privacy notice in days; 0 switches the snapshot clean-up off
      evidenceDays: int('RETENTION_EVIDENCE_DAYS', 30),
      // ISO date after which alerts, their snapshots and verdicts are removed; unset — never
      deleteAllAfter: process.env.RETENTION_DELETE_ALL_AFTER || null,
    },
    feed: {
      url: url('FEED_URL', 'https://replicate.npmjs.com/registry'),
      startSeq: optionalInt('FEED_START_SEQ'),
      batchLimit: int('FEED_BATCH_LIMIT', 1000),
      pollIntervalMs: int('FEED_POLL_INTERVAL_MS', 5000),
      requestTimeoutMs: int('FEED_REQUEST_TIMEOUT_MS', 30000),
      headCheckIntervalMs: int('FEED_HEAD_CHECK_INTERVAL_MS', 60000),
    },
    popular: {
      size: int('POPULAR_SIZE', 10000),
      checkIntervalMs: int('POPULAR_CHECK_INTERVAL_MS', 3_600_000),
      requestTimeoutMs: int('POPULAR_REQUEST_TIMEOUT_MS', 120_000),
      // the list of names, most downloaded first
      url: str('POPULAR_URL', 'https://packages.ecosyste.ms/api/v1/registries/npmjs.org/package_names'),
      // daily snapshots kept in the database
      keepSnapshots: int('POPULAR_KEEP_SNAPSHOTS', 7),
    },
    stage1: {
      batchLimit: int('STAGE1_BATCH_LIMIT', 1000),
      pollIntervalMs: int('STAGE1_POLL_INTERVAL_MS', 2000),
      popularReloadMs: int('STAGE1_POPULAR_RELOAD_MS', 600_000),
    },
    web: {
      host: str('WEB_HOST', '127.0.0.1'),
      port: int('WEB_PORT', 8090),
      basePath: str('WEB_BASE_PATH', '/npm').replace(/\/+$/, ''),
      // bearer token for the one write endpoint (analyst verdicts); unset — writes are refused
      analystToken: process.env.ANALYST_TOKEN || null,
      // an instance that is open to the public: account names leave it as pseudonyms and
      // nothing can be written, whatever the token is (src/api/demo.ts)
      publicDemo: process.env.PUBLIC_DEMO === '1',
      // most clients of the WebSocket stream at one time
      maxStreamClients: int('WEB_MAX_STREAM_CLIENTS', 50),
    },
    stage2: {
      githubToken: process.env.GITHUB_TOKEN || null,
      pollIntervalMs: int('STAGE2_POLL_INTERVAL_MS', 5000),
      requestTimeoutMs: int('STAGE2_REQUEST_TIMEOUT_MS', 60_000),
      // days an answer about an e-mail domain stays in the cache
      rdapCacheDays: int('STAGE2_RDAP_CACHE_DAYS', 30),
      // attempts to read a package document before the candidate is stored with the kind `error`
      maxAttempts: int('STAGE2_MAX_ATTEMPTS', 5),
      // base addresses of the external sources
      urls: {
        registry: url('STAGE2_REGISTRY_URL', 'https://registry.npmjs.org'),
        ecosystems: url('STAGE2_ECOSYSTEMS_URL', 'https://packages.ecosyste.ms/api/v1/registries/npmjs.org'),
        depsdev: url('STAGE2_DEPSDEV_URL', 'https://api.deps.dev/v3/systems/npm'),
        github: url('STAGE2_GITHUB_URL', 'https://api.github.com'),
        rdap: url('STAGE2_RDAP_URL', 'https://rdap.org'),
      },
      // requests per hour per source; GitHub without a token allows 60/h, keep a margin
      perHour: {
        registry: int('STAGE2_REGISTRY_PER_HOUR', 3000),
        ecosystems: int('STAGE2_ECOSYSTEMS_PER_HOUR', 2000),
        depsdev: int('STAGE2_DEPSDEV_PER_HOUR', 1000),
        github: int('STAGE2_GITHUB_PER_HOUR', process.env.GITHUB_TOKEN ? 4000 : 50),
        rdap: int('STAGE2_RDAP_PER_HOUR', 200),
      },
    },
  };
}

export type Config = ReturnType<typeof loadConfig>;
