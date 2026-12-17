// Clients of the external sources with a request budget per source and usage accounting
// (the accounting is the denominator for "how much costly analysis stage 1 removes").

import { HOUR_MS } from '../lib/time.ts';
import { USER_AGENT } from '../lib/user-agent.ts';
import type { Packument } from './types.ts';

export type SourceName = 'registry' | 'ecosystems' | 'depsdev' | 'github' | 'rdap';
export const SOURCES: SourceName[] = ['registry', 'ecosystems', 'depsdev', 'github', 'rdap'];


// Token bucket: perHour requests per hour, refilled evenly.
export class Budget {
  readonly perHour: number;
  private tokens: number;
  private last: number;
  private pausedUntil = 0;

  constructor(perHour: number, now = Date.now()) {
    this.perHour = perHour;
    this.tokens = perHour;
    this.last = now;
  }

  take(now = Date.now()): boolean {
    if (now < this.pausedUntil) return false;
    this.tokens = Math.min(this.perHour, this.tokens + ((now - this.last) * this.perHour) / HOUR_MS);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  pauseUntil(t: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, t);
  }
}

export interface UsageRow {
  hour: Date;
  source: SourceName;
  requests: number;
  errors: number;
  skipped: number;
}

export class Usage {
  private readonly rows = new Map<string, UsageRow>();

  note(source: SourceName, kind: 'requests' | 'errors' | 'skipped', now = Date.now()): void {
    const hour = Math.floor(now / 3_600_000) * 3_600_000;
    const key = `${hour}:${source}`;
    const row = this.rows.get(key) ?? { hour: new Date(hour), source, requests: 0, errors: 0, skipped: 0 };
    row[kind]++;
    this.rows.set(key, row);
  }

  drain(): UsageRow[] {
    const out = [...this.rows.values()];
    this.rows.clear();
    return out;
  }
}

// Outcome of a source request for the card: what was asked and how it went.
export type Outcome<T> = { ok: true; status: number; body: T | null } | { ok: false; reason: 'quota' | 'error'; error?: string };

export interface SourcesOptions {
  githubToken: string | null;
  timeoutMs: number;
  perHour: Record<SourceName, number>;
  // base addresses; the public ones when not given
  urls?: Record<SourceName, string>;
}

export const SOURCE_URLS: Record<SourceName, string> = {
  registry: 'https://registry.npmjs.org',
  ecosystems: 'https://packages.ecosyste.ms/api/v1/registries/npmjs.org',
  depsdev: 'https://api.deps.dev/v3/systems/npm',
  github: 'https://api.github.com',
  rdap: 'https://rdap.org',
};

const GITHUB_API_VERSION = '2022-11-28';

const enc = (name: string) => encodeURIComponent(name);

export class Sources {
  readonly usage = new Usage();
  private readonly budgets: Record<SourceName, Budget>;
  private readonly opts: SourcesOptions;
  private readonly urls: Record<SourceName, string>;

  constructor(opts: SourcesOptions) {
    this.opts = opts;
    this.urls = opts.urls ?? SOURCE_URLS;
    this.budgets = Object.fromEntries(SOURCES.map((s) => [s, new Budget(opts.perHour[s])])) as Record<SourceName, Budget>;
  }

  private async get<T>(source: SourceName, url: string, headers: Record<string, string> = {}, okStatuses = [404]): Promise<Outcome<T>> {
    if (!this.budgets[source].take()) {
      this.usage.note(source, 'skipped');
      return { ok: false, reason: 'quota' };
    }
    this.usage.note(source, 'requests');
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/json', 'user-agent': USER_AGENT, ...headers },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      if (source === 'github' && (res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
        const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
        this.budgets.github.pauseUntil(Number.isFinite(reset) ? reset : Date.now() + HOUR_MS);
        this.usage.note(source, 'skipped');
        return { ok: false, reason: 'quota' };
      }
      if (res.ok) return { ok: true, status: res.status, body: (await res.json()) as T };
      if (okStatuses.includes(res.status)) {
        await res.body?.cancel();
        return { ok: true, status: res.status, body: null };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      this.usage.note(source, 'errors');
      return { ok: false, reason: 'error', error: e instanceof Error ? e.message : String(e) };
    }
  }

  packument(name: string): Promise<Outcome<Packument>> {
    return this.get('registry', `${this.urls.registry}/${name.startsWith('@') ? `@${enc(name.slice(1))}` : enc(name)}`);
  }

  ecoPackage(name: string): Promise<Outcome<unknown>> {
    return this.get('ecosystems', `${this.urls.ecosystems}/packages/${enc(name)}`);
  }

  ecoMaintainer(login: string): Promise<Outcome<unknown>> {
    return this.get('ecosystems', `${this.urls.ecosystems}/maintainers/${enc(login)}`);
  }

  depsdevVersion(name: string, version: string): Promise<Outcome<unknown>> {
    return this.get('depsdev', `${this.urls.depsdev}/packages/${enc(name)}/versions/${enc(version)}`);
  }

  githubCommit(owner: string, repo: string, sha: string): Promise<Outcome<unknown>> {
    const auth: Record<string, string> = this.opts.githubToken ? { authorization: `Bearer ${this.opts.githubToken}` } : {};
    return this.get(
      'github',
      `${this.urls.github}/repos/${enc(owner)}/${enc(repo)}/commits/${enc(sha)}`,
      { accept: 'application/vnd.github+json', 'x-github-api-version': GITHUB_API_VERSION, ...auth },
      [404, 422],
    );
  }

  rdap(domain: string): Promise<Outcome<unknown>> {
    return this.get('rdap', `${this.urls.rdap}/domain/${enc(domain)}`, { accept: 'application/rdap+json, application/json' });
  }
}
