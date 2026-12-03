// REST API router: every path under `${base}/api`. Returns false for paths it does not own,
// so the caller can fall through to the static files of the dashboard.

import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Sql } from '../db.ts';
import type { Db } from '../db/orm.ts';
import * as q from '../db/status.ts';
import { status as loadStatus } from '../db/status.ts';
import { featureCatalogue, stageOfFeature } from './catalogue.ts';
import { pseudonymise } from './demo.ts';
import { openapi } from './openapi.ts';
import * as api from './queries.ts';
import { healthFrom } from '../lib/health.ts';
import { toStatus } from './serialize.ts';
import { swaggerInit, swaggerPage } from './swagger.ts';
import { ApiError, boolParam, dependencyQuery, findingBody, intParam, listParams, numberParam, MAX_PAGE, packageParam, seqParam, stringParam, VERDICTS, type Verdict } from './validate.ts';

export interface ApiDeps {
  // the ORM handle of the API queries; `sql` is the plain connection of the pipeline statistics
  db: Db;
  sql: Sql;
  base: string;
  analystToken: string | null;
  headers: Record<string, string>;
  // public demonstration: pseudonyms for account names, no writes
  publicDemo?: boolean;
}

const isVerdict = (v: string): v is Verdict => (VERDICTS as readonly string[]).includes(v);

// Windows of the statistics in hours: at most thirty days.
const HOURS = { min: 1, max: 720 } as const;
const DEFAULT_TOTALS_HOURS = 24;
const DEFAULT_SERIES_HOURS = 48;
// Other events of the same package in the card of an event, and in the list of a package.
const CARD_PACKAGE_EVENTS = 30;
const DEFAULT_PACKAGE_EVENTS = 200;
// Longest text of the two short filters.
const MAX_FEATURE_ID = 64;
const MAX_VERDICT_TEXT = 32;

const hoursParam = (p: URLSearchParams, def: number): number => intParam(p, 'hours', { ...HOURS, def })!;
const methodNotAllowed = (allow: string) => new ApiError(405, 'method not allowed', { allow });

const MAX_BODY = 16 * 1024;
// a dependency list of 10 000 names
const MAX_LIST_BODY = 512 * 1024;
const DRAIN_FACTOR = 16;

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string>, head = false): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(text)), 'cache-control': 'no-store', ...headers });
  res.end(head ? undefined : text);
}

async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  // A body over the limit is read to its end without being kept, so that the client gets the
  // 413 answer: a server that answers while the client still sends resets the connection.
  // The reading stops at sixteen times the limit; a longer body is cut off.
  let tooLarge = false;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) {
      tooLarge = true;
      chunks.length = 0;
      if (size > max * DRAIN_FACTOR) break;
      continue;
    }
    chunks.push(chunk as Buffer);
  }
  if (tooLarge) throw new ApiError(413, 'body too large');
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') throw new ApiError(400, 'empty body');
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, 'body is not valid JSON');
  }
}

export function checkBearer(header: string | undefined, token: string | null): boolean {
  if (!token || !header) return false;
  const m = /^Bearer\s+(\S+)$/i.exec(header);
  if (!m) return false;
  const a = Buffer.from(m[1]!);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createApi(deps: ApiDeps) {
  const { db, sql, base, headers } = deps;
  const prefix = `${base}/api`;
  const v1 = `${prefix}/v1`;

  async function dispatch(req: IncomingMessage, res: ServerResponse, url: URL, head: boolean): Promise<void> {
    const method = head ? 'GET' : (req.method ?? 'GET');
    const path = url.pathname;
    const p = url.searchParams;
    const json = (status: number, body: unknown) => sendJson(res, status, deps.publicDemo ? pseudonymise(body) : body, headers, head);

    // documentation
    if (path === `${prefix}/docs` || path === `${prefix}/docs/`) {
      const html = swaggerPage(base);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', ...headers });
      return void res.end(head ? undefined : html);
    }
    if (path === `${prefix}/docs/init.js`) {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', ...headers });
      return void res.end(head ? undefined : swaggerInit(base));
    }
    if (path === `${v1}/openapi.json`) return json(200, openapi);

    if (!path.startsWith(`${v1}/`)) throw new ApiError(404, 'no such endpoint');
    const rel = path.slice(v1.length);

    if (method === 'GET') {
      if (rel === '/status') return json(200, toStatus(await loadStatus(sql)));
      if (rel === '/health') {
        const h = healthFrom(await loadStatus(sql));
        return json(h.ok ? 200 : 503, h);
      }
      if (rel === '/events') {
        const lp = listParams(p);
        const feature = stringParam(p, 'feature', MAX_FEATURE_ID);
        return json(200, await api.listEvents(db, {
          ...lp,
          package: stringParam(p, 'package'),
          flagged: boolParam(p, 'flagged'),
          candidate: boolParam(p, 'candidate'),
          feature,
          featureStage: feature === undefined ? undefined : stageOfFeature(feature),
          alert: boolParam(p, 'alert'),
          minScore: numberParam(p, 'min_score'),
        }));
      }
      const ev = /^\/events\/([^/]+)$/.exec(rel);
      if (ev) {
        const seq = seqParam(ev[1]!);
        const event = await api.eventBySeq(db, seq);
        if (!event) throw new ApiError(404, 'no such event');
        const [stage2, packageEvents] = await Promise.all([api.stage2Full(db, seq), api.packageEvents(db, event.package, CARD_PACKAGE_EVENTS, seq)]);
        return json(200, { event, stage1: event.stage1, stage2, finding: event.finding, package_events: packageEvents });
      }
      if (rel === '/findings') {
        const verdict = stringParam(p, 'verdict', MAX_VERDICT_TEXT);
        if (verdict !== undefined && !isVerdict(verdict)) throw new ApiError(400, 'invalid verdict');
        return json(200, await api.listFindings(db, verdict, intParam(p, 'limit', { min: 1, max: MAX_PAGE, def: MAX_PAGE })!));
      }
      const pe = /^\/packages\/([^/]+)\/events$/.exec(rel);
      if (pe) {
        const name = packageParam(pe[1]!);
        const limit = intParam(p, 'limit', { min: 1, max: MAX_PAGE, def: DEFAULT_PACKAGE_EVENTS })!;
        const items = await api.packageEvents(db, name, limit);
        if (items.length === 0) throw new ApiError(404, 'no events for this package in the journal');
        return json(200, { items, next_before: null });
      }
      const pm = /^\/packages\/([^/]+)\/maintainers$/.exec(rel);
      if (pm) return json(200, await api.maintainerHistory(db, packageParam(pm[1]!)));
      if (rel === '/stats/totals') return json(200, await api.totals(db, hoursParam(p, DEFAULT_TOTALS_HOURS)));
      if (rel === '/stats/hourly') {
        const rows = await q.hourly(sql, hoursParam(p, DEFAULT_SERIES_HOURS));
        return json(200, rows.map((r) => ({ hour: new Date(r.hour).toISOString(), processed: r.processed, candidates: r.candidates, enriched: r.enriched, alerts: r.alerts })));
      }
      if (rel === '/stats/pulse') return json(200, (await q.pulse(sql)).map((r) => ({ minute: new Date(r.minute).toISOString(), n: r.n })));
      if (rel === '/stats/features') return json(200, await api.featureCounts(db, hoursParam(p, DEFAULT_TOTALS_HOURS)));
      if (rel === '/stats/sources') return json(200, await api.sourceUsage(db, hoursParam(p, DEFAULT_TOTALS_HOURS)));
      if (rel === '/features') return json(200, featureCatalogue());
      if (rel !== '/alerts/query') throw new ApiError(404, 'no such endpoint');
    }

    // A query, not a write: the list of names does not fit a URL, so it travels in a body.
    if (rel === '/alerts/query') {
      if (method !== 'POST') throw methodNotAllowed('POST');
      const dq = dependencyQuery(await readJson(req, MAX_LIST_BODY));
      return json(200, await api.dependencyAlerts(db, dq.packages, dq.days));
    }

    const fin = /^\/events\/([^/]+)\/finding$/.exec(rel);
    if (fin && (method === 'PUT' || method === 'DELETE')) {
      if (deps.publicDemo) throw new ApiError(403, 'this instance is a read-only demonstration');
      if (!checkBearer(req.headers.authorization, deps.analystToken)) throw new ApiError(401, 'analyst token required', { 'www-authenticate': 'Bearer' });
      const seq = seqParam(fin[1]!);
      if (!(await api.eventExists(db, seq))) throw new ApiError(404, 'no such event');
      if (method === 'DELETE') {
        await api.deleteFinding(db, seq);
        res.writeHead(204, headers);
        return void res.end();
      }
      const body = findingBody(await readJson(req));
      return json(200, await api.putFinding(db, seq, body));
    }
    if (fin) throw methodNotAllowed('PUT, DELETE');
    throw new ApiError(method === 'GET' ? 404 : 405, method === 'GET' ? 'no such endpoint' : 'method not allowed');
  }

  // true when the request was an API request (handled, successfully or with an error).
  return async function handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    if (!url.pathname.startsWith(prefix + '/') && url.pathname !== prefix) return false;
    const head = req.method === 'HEAD';
    try {
      await dispatch(req, res, url, head);
    } catch (e) {
      if (e instanceof ApiError) sendJson(res, e.status, { error: e.message }, { ...headers, ...e.headers }, head);
      else throw e;
    }
    return true;
  };
}
