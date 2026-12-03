// The API over HTTP against a real database with the test data: every operation of the
// specification is called through the router, and the answer must have a status the
// specification documents for it and a body that fits the documented schema. The same server
// is then started as a public demonstration: no account name and no write may pass.
//
//   TEST_DATABASE_URL=postgres://npm_monitor:dev@127.0.0.1:55432/npm_monitor npm test

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { pseudonym } from '../src/api/demo.ts';
import { openapi } from '../src/api/openapi.ts';
import { createApi } from '../src/api/router.ts';
import { connect, type Sql } from '../src/db.ts';
import { connectOrm, type Orm } from '../src/db/orm.ts';
import { tables } from '../src/db/schema.ts';

const BASE_URL = process.env.TEST_DATABASE_URL;
const DB = 'npm_monitor_http';
const TOKEN = 'test-token-of-the-http-suite';

if (!BASE_URL && process.env.E2E_REQUIRED === '1') throw new Error('the HTTP tests cannot run: TEST_DATABASE_URL is not set');

type Schema = Record<string, unknown>;
const schemas = openapi.components.schemas as unknown as Record<string, Schema>;

// A small validator for the keywords the contract uses; returns the first mismatch or null.
function mismatch(value: unknown, schema: Schema, path = '$'): string | null {
  if (typeof schema.$ref === 'string') return mismatch(value, schemas[schema.$ref.replace('#/components/schemas/', '')]!, path);
  for (const key of ['oneOf', 'anyOf'] as const) {
    const options = schema[key] as Schema[] | undefined;
    if (options) return options.some((s) => mismatch(value, s, path) === null) ? null : `${path}: fits no option of ${key}`;
  }
  if (Array.isArray(schema.allOf)) {
    for (const s of schema.allOf as Schema[]) {
      const m = mismatch(value, s, path);
      if (m) return m;
    }
    return null;
  }
  if (Array.isArray(schema.type)) return (schema.type as string[]).some((t) => mismatch(value, { ...schema, type: t }, path) === null) ? null : `${path}: ${JSON.stringify(value)} is none of ${schema.type.join(', ')}`;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return `${path}: ${JSON.stringify(value)} is not in the enum`;
  switch (schema.type) {
    case 'null':
      return value === null ? null : `${path}: expected null`;
    case 'string':
      return typeof value === 'string' ? null : `${path}: expected a string, got ${JSON.stringify(value)}`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path}: expected a boolean`;
    case 'integer':
      return Number.isInteger(value) ? null : `${path}: expected an integer, got ${JSON.stringify(value)}`;
    case 'number':
      return typeof value === 'number' ? null : `${path}: expected a number, got ${JSON.stringify(value)}`;
    case 'array': {
      if (!Array.isArray(value)) return `${path}: expected an array`;
      for (const [i, item] of value.entries()) {
        const m = schema.items ? mismatch(item, schema.items as Schema, `${path}[${i}]`) : null;
        if (m) return m;
      }
      return null;
    }
    default: {
      if (schema.type === 'object' || schema.properties) {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path}: expected an object`;
        const obj = value as Record<string, unknown>;
        for (const name of (schema.required as string[] | undefined) ?? []) if (!(name in obj)) return `${path}: required property ${name} is missing`;
        for (const [name, s] of Object.entries((schema.properties as Record<string, Schema> | undefined) ?? {})) {
          if (obj[name] === undefined) continue;
          const m = mismatch(obj[name], s, `${path}.${name}`);
          if (m) return m;
        }
      }
      return null;
    }
  }
}

interface Operation {
  operationId: string;
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>;
}
const operations = Object.entries(openapi.paths).flatMap(([path, item]) => Object.entries(item).map(([method, op]) => ({ path, method: method.toUpperCase(), op: op as unknown as Operation })));

// One good and several bad calls of every operation: [operation, path, body?, headers?]
type Call = [string, string, unknown?, Record<string, string>?];
const auth = { authorization: `Bearer ${TOKEN}` };
const CALLS: Call[] = [
  ['getStatus', '/status'],
  ['getHealth', '/health'],
  ['listEvents', '/events?limit=5'],
  ['listEvents', '/events?alert=true&package=%40acme%2Fwidgets'],
  ['listEvents', '/events?after=1000&limit=3'],
  ['listEvents', '/events?limit=0'],
  ['listEvents', '/events?before=x'],
  ['queryDependencyAlerts', '/alerts/query', { packages: ['@acme/widgets', 'left-pad'], days: 14 }],
  ['queryDependencyAlerts', '/alerts/query', { packages: [] }],
  ['queryDependencyAlerts', '/alerts/query', { packages: ['Not A Name'] }],
  // a body over 512 KB
  ['queryDependencyAlerts', '/alerts/query', { packages: Array.from({ length: 40_000 }, (_, i) => `package-number-${i}`) }],
  ['getEvent', '/events/1014'],
  ['getEvent', '/events/1'],
  ['getEvent', '/events/abc'],
  ['putFinding', '/events/1014/finding', { verdict: 'confirmed', note: 'install script in a look-alike package' }, auth],
  ['putFinding', '/events/1014/finding', { verdict: 'maybe' }, auth],
  ['putFinding', '/events/1014/finding', { verdict: 'confirmed' }],
  ['putFinding', '/events/1/finding', { verdict: 'undecided' }, auth],
  ['putFinding', '/events/1014/finding', { verdict: 'undecided', note: 'x'.repeat(20_000) }, auth],
  ['listFindings', '/findings'],
  ['listFindings', '/findings?verdict=confirmed'],
  ['listFindings', '/findings?verdict=maybe'],
  ['deleteFinding', '/events/1014/finding', undefined, auth],
  ['deleteFinding', '/events/1014/finding'],
  ['deleteFinding', '/events/1/finding', undefined, auth],
  ['deleteFinding', '/events/abc/finding', undefined, auth],
  ['listPackageEvents', '/packages/left-pad/events'],
  ['listPackageEvents', '/packages/no-such-package-in-the-journal/events'],
  ['listPackageEvents', '/packages/Not%20A%20Name/events'],
  ['listMaintainerHistory', '/packages/left-pad/maintainers'],
  ['listMaintainerHistory', '/packages/Not%20A%20Name/maintainers'],
  ['getTotals', '/stats/totals?hours=24'],
  ['getTotals', '/stats/totals?hours=0'],
  ['getHourly', '/stats/hourly?hours=48'],
  ['getHourly', '/stats/hourly?hours=721'],
  ['getPulse', '/stats/pulse'],
  ['getFeatureCounts', '/stats/features?hours=24'],
  ['getFeatureCounts', '/stats/features?hours=x'],
  ['getSourceUsage', '/stats/sources?hours=24'],
  ['getSourceUsage', '/stats/sources?hours=0'],
  ['listFeatureCatalogue', '/features'],
];

describe('API over HTTP', { skip: BASE_URL ? false : 'TEST_DATABASE_URL is not set' }, () => {
  let sql: Sql;
  let orm: Orm;
  let server: Server;
  let demo: Server;
  let base = '';
  let demoBase = '';

  const start = async (publicDemo: boolean): Promise<[Server, string]> => {
    const handle = createApi({ db: orm.db, sql, base: '/npm', analystToken: TOKEN, headers: {}, publicDemo });
    const s = createServer((req, res) => {
      handle(req, res, new URL(req.url ?? '/', 'http://localhost'))
        .then((handled) => {
          if (!handled) res.writeHead(404).end();
        })
        .catch(() => res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"internal error"}'));
    });
    await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
    return [s, `http://127.0.0.1:${(s.address() as AddressInfo).port}/npm/api/v1`];
  };
  const call = async (origin: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(origin + path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text === '' ? null : (JSON.parse(text) as unknown), text };
  };

  before(async () => {
    const url = new URL(BASE_URL!);
    const root = connect(BASE_URL!, 'test-http-root');
    await root.unsafe(`drop database if exists ${DB} with (force)`);
    await root.unsafe(`create database ${DB}`);
    await root.end();
    url.pathname = `/${DB}`;
    const env = { ...process.env, DATABASE_URL: url.toString(), DATABASE_URL_ADMIN: url.toString(), LOG_LEVEL: 'warn' };
    for (const script of ['src/migrate.ts', 'src/db/seed.ts']) {
      const run = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
      assert.equal(run.status, 0, `${script}: ${run.stderr}`);
    }
    sql = connect(url.toString(), 'test-http');
    orm = connectOrm(url.toString(), 'test-http-orm', 2);
    [server, base] = await start(false);
    [demo, demoBase] = await start(true);
  });

  after(async () => {
    // a kept-alive connection of the test client would hold the server, and the process, open
    for (const s of [server, demo]) {
      s?.closeAllConnections();
      s?.close();
    }
    await sql?.end();
    await orm?.close();
    const root = connect(BASE_URL!, 'test-http-root');
    await root.unsafe(`drop database if exists ${DB} with (force)`).catch(() => {});
    await root.end();
  });

  it('every operation answers with a documented status and a body of the documented schema', async () => {
    const seen = new Map<string, Set<string>>();
    for (const [operationId, path, body, headers] of CALLS) {
      const found = operations.find((o) => o.op.operationId === operationId);
      assert.ok(found, `the specification has no operation ${operationId}`);
      const r = await call(base, found.method, path, body, headers);
      const documented = found.op.responses[String(r.status)];
      assert.ok(documented, `${found.method} ${path} answered ${r.status} (${r.text.slice(0, 120)}), which ${operationId} does not document`);
      const schema = documented.content?.['application/json']?.schema;
      if (schema) assert.equal(mismatch(r.body, schema), null, `${found.method} ${path} → ${r.status}`);
      else assert.equal(r.body, null, `${found.method} ${path} → ${r.status} must have no body`);
      seen.set(operationId, (seen.get(operationId) ?? new Set()).add(String(r.status)));
    }
    // the table above reaches every operation and, for each, a success and its client errors
    for (const { op } of operations) {
      const statuses = seen.get(op.operationId);
      assert.ok(statuses, `${op.operationId} was not called`);
      // 403 is answered by the demonstration instance, 503 by a stale pipeline, 405 by a wrong method: tested below
      const expected = Object.keys(op.responses).filter((code) => !['403', '405', '503'].includes(code));
      for (const code of expected) assert.ok(statuses.has(code), `${op.operationId}: no call produced the documented ${code}`);
    }
  });

  it('a stored verdict is read back, and an unknown address or method has the documented error', async () => {
    const put = await call(base, 'PUT', '/events/1010/finding', { verdict: 'false_positive', reference: 'https://example.org/issue/1' }, auth);
    assert.equal(put.status, 200);
    const card = (await call(base, 'GET', '/events/1010')).body as { finding: { verdict: string; reference: string } };
    assert.equal(card.finding.verdict, 'false_positive');
    assert.equal(card.finding.reference, 'https://example.org/issue/1');
    assert.equal((await call(base, 'DELETE', '/events/1010/finding', undefined, auth)).status, 204);
    assert.equal(((await call(base, 'GET', '/events/1010')).body as { finding: unknown }).finding, null);

    assert.deepEqual(await call(base, 'GET', '/no-such-endpoint').then((r) => [r.status, r.body]), [404, { error: 'no such endpoint' }]);
    assert.equal((await call(base, 'GET', '/alerts/query')).status, 405);
    assert.equal((await call(base, 'POST', '/events/1010/finding', {}, auth)).status, 405);
    // the answer names the methods of the path, and the 401 names the scheme
    assert.equal((await fetch(`${base}/alerts/query`)).headers.get('allow'), 'POST');
    assert.equal((await fetch(`${base}/events/1010/finding`, { method: 'POST', headers: auth })).headers.get('allow'), 'PUT, DELETE');
    assert.equal((await fetch(`${base}/events/1010/finding`, { method: 'DELETE' })).headers.get('www-authenticate'), 'Bearer');
    // the filter by a feature: a stage-2 feature, a stage-1 feature, an id that no stage has
    const seqsOf = async (feature: string) => ((await call(base, 'GET', `/events?feature=${feature}`)).body as { items: { seq: number }[] }).items.map((i) => i.seq);
    assert.ok((await seqsOf('install_script_new_package')).includes(1014));
    assert.ok((await seqsOf('watchlist')).includes(1015));
    assert.equal((await seqsOf('install_script_new_package')).includes(1015), false);
    assert.deepEqual(await seqsOf('no-such-feature'), []);
    // the list of verdicts has a limit
    assert.equal((await call(base, 'GET', '/findings?limit=0')).status, 400);
    assert.equal((await call(base, 'GET', '/findings?limit=501')).status, 400);
    assert.ok(((await call(base, 'GET', '/findings?limit=1')).body as unknown[]).length <= 1);
    // a control character in a filter is a bad request, not a failure of the server
    assert.equal((await call(base, 'GET', '/events?package=%00')).status, 400);
    assert.equal((await call(base, 'GET', '/packages/%E0%A4%A/events')).status, 400);
    assert.equal((await call(base, 'PUT', '/events/1010/finding', undefined, auth)).status, 400, 'an empty body');
    const notJson = await fetch(`${base}/events/1010/finding`, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: '{not json' });
    assert.equal(notJson.status, 400);
    assert.equal((await call(base, 'PUT', '/events/1010/finding', { verdict: 'confirmed' }, { authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await call(base, 'PUT', '/events/1010/finding', { verdict: 'confirmed' }, { authorization: 'Basic abc' })).status, 401);
  });

  // The migrations make the database; src/db/schema.ts describes the same tables for the ORM.
  // A migration that adds, drops, retypes or relaxes a column fails here until the schema follows.
  it('the ORM schema has exactly the columns of the database, with their types', async () => {
    for (const table of Object.values(tables)) {
      const name = getTableName(table);
      const inDb = await sql<{ name: string; type: string; notNull: boolean }[]>`
        select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull as "notNull"
        from pg_attribute a where a.attrelid = ${name}::regclass and a.attnum > 0 and not a.attisdropped order by a.attname`;
      const inSchema = Object.values(getTableColumns(table))
        .map((c) => ({ name: c.name, type: c.getSQLType(), notNull: c.notNull }))
        .sort((a, b) => a.name.localeCompare(b.name));
      assert.deepEqual(inSchema, [...inDb].map((c) => ({ ...c })).sort((a, b) => a.name.localeCompare(b.name)), `table ${name}`);
    }
  });

  it('the specification is served, and it is the contract of the code', async () => {
    const served = (await call(base, 'GET', '/openapi.json')).body as { info: { version: string } };
    assert.equal(served.info.version, openapi.info.version);
  });

  it('a public demonstration shows pseudonyms and refuses every write', async () => {
    const real = await call(base, 'GET', '/events/1014');
    const shown = await call(demoBase, 'GET', '/events/1014');
    assert.equal(shown.status, 200);
    assert.ok(real.text.includes('"trent"'), 'the private instance shows the account of the test data');
    assert.equal(shown.text.includes('trent'), false, 'the demonstration must not');
    assert.ok(shown.text.includes(pseudonym('trent')));
    // the label is the one the database gives in its masked views
    const [label] = await sql<{ p: string }[]>`select pseudonym('trent') as p`;
    assert.equal(pseudonym('trent'), label!.p);
    // the rest of the card is the same
    const strip = (t: string) => t.replaceAll(pseudonym('trent'), 'trent');
    assert.equal(strip(shown.text), real.text);

    const sets = await call(demoBase, 'GET', '/packages/left-pad/maintainers');
    assert.equal(sets.status, 200);
    for (const set of sets.body as { maintainers: string[] }[]) for (const m of set.maintainers) assert.match(m, /^user-[0-9a-f]{10}$/);

    for (const [method, body] of [
      ['PUT', { verdict: 'confirmed', note: 'x' }],
      ['DELETE', undefined],
    ] as const) {
      const r = await call(demoBase, method, '/events/1014/finding', body, auth);
      assert.deepEqual([r.status, r.body], [403, { error: 'this instance is a read-only demonstration' }], `${method} with the right token`);
    }
    assert.equal(((await call(base, 'GET', '/events/1014')).body as { finding: unknown }).finding, null, 'nothing was written');
  });
});
