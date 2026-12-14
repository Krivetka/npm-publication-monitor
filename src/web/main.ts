// Web process: REST API + WebSocket stream (src/api), static SPA (src/web/static) with
// history routing, vendored client libraries and Swagger UI. Listens on WEB_HOST (127.0.0.1 by
// default, exposed by nginx or an ssh tunnel; every interface inside the container of compose.full.yml).

import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { createApi } from '../api/router.ts';
import { resolveUnder, resolveVendor, serveFile, spaIndexPath, STATIC_ROOT } from '../api/static.ts';
import { Realtime } from '../api/ws.ts';
import { loadConfig } from '../config.ts';
import { connect } from '../db.ts';
import { connectOrm } from '../db/orm.ts';
import { errFields, log } from '../log.ts';
import { buildCsp, inlineScriptHashes } from './csp.ts';

const cfg = loadConfig();
const sql = connect(cfg.databaseWebUrl, 'web');
const base = cfg.web.basePath;

// One policy for the SPA and Swagger UI: scripts and connections only from
// this origin (the WebSocket is same-origin), inline styles allowed for charts and Swagger;
// the SPA's inline import map is allowed by its hash.
const spaShell = spaIndexPath();
const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': buildCsp(spaShell ? inlineScriptHashes(readFileSync(spaShell, 'utf8')) : []),
};

const orm = connectOrm(cfg.databaseWebUrl, 'npm-monitor-web-api');
const api = createApi({ db: orm.db, sql, base, analystToken: cfg.web.analystToken, headers: HEADERS, publicDemo: cfg.web.publicDemo });
const realtime = new Realtime(sql, orm.db, `${base}/api/v1/ws`, cfg.web.maxStreamClients, cfg.web.publicDemo);

function send(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...HEADERS });
  res.end(body);
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let url: URL;
  try {
    url = new URL(req.url ?? '/', 'http://localhost');
  } catch {
    return send(res, 400, 'bad request');
  }
  const path = url.pathname;
  const head = req.method === 'HEAD';

  if (path === '/healthz' || path === `${base}/healthz`) {
    res.writeHead(302, { location: `${base}/api/v1/health` });
    return void res.end();
  }
  if (await api(req, res, url)) return;

  if (req.method !== 'GET' && !head) return send(res, 405, 'method not allowed');
  if (path === '/' || path === base) {
    res.writeHead(302, { location: `${base}/` });
    return void res.end();
  }
  if (!path.startsWith(`${base}/`)) return send(res, 404, 'not found');
  const p = path.slice(base.length);

  // vendored client libraries and the SPA's own files
  const vendor = /^\/vendor\/([^/]+)\/(.+)$/.exec(p);
  if (vendor) {
    const abs = resolveVendor(vendor[1]!, vendor[2]!);
    if (abs && (await serveFile(res, abs, HEADERS, head))) return;
    return send(res, 404, 'not found', 'text/plain');
  }
  if (p.startsWith('/static/')) {
    const abs = resolveUnder(STATIC_ROOT, p.slice('/static/'.length));
    if (abs && (await serveFile(res, abs, HEADERS, head))) return;
    return send(res, 404, 'not found', 'text/plain');
  }

  // single-page app: index.html owns every extension-less path, and every package
  // page (a package name can hold a dot: socket.io)
  const spa = spaIndexPath();
  if (spa && (extname(p) === '' || p.startsWith('/package/'))) {
    await serveFile(res, spa, { ...HEADERS, 'cache-control': 'no-store' }, head);
    return;
  }

  return send(res, 404, 'not found', 'text/plain');
}

const server = createServer((req, res) => {
  const started = Date.now();
  route(req, res)
    .catch((e) => {
      log.error('request failed', { ...errFields(e), url: req.url });
      if (!res.headersSent) {
        if ((req.url ?? '').startsWith(`${base}/api/`)) send(res, 500, JSON.stringify({ error: 'internal error' }), 'application/json; charset=utf-8');
        else send(res, 500, 'internal error');
      } else res.end();
    })
    .finally(() => log.debug('request', { method: req.method, url: req.url, status: res.statusCode, ms: Date.now() - started }));
});
realtime.attach(server);

server.listen(cfg.web.port, cfg.web.host, () => {
  log.info('web started', { host: cfg.web.host, port: cfg.web.port, base, spa: spaIndexPath() !== null, analystToken: cfg.web.analystToken !== null, publicDemo: cfg.web.publicDemo });
  realtime.start().catch((e) => log.error('realtime failed to start', errFields(e)));
});

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    log.info('shutdown requested', { signal });
    server.close(() => void Promise.all([sql.end({ timeout: 5 }), orm.close()]).then(() => log.info('web stopped')));
    void realtime.stop();
    server.closeAllConnections();
  });
}
