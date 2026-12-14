// REST client for /api/v1 (contract: src/api/openapi.ts). Field names are snake_case as served.
// The answer of every method has the type that scripts/api-types.mjs generates from the contract;
// `npm run typecheck` checks this file against it.

/** @typedef {import('./api-types.d.ts').Responses} R */
/** @typedef {import('./api-types.d.ts').Event} Event */
/** @typedef {import('./api-types.d.ts').StreamMessage} StreamMessage */
/** @typedef {Record<string, string | number | boolean | null | undefined>} Query */

import { buildQuery } from './router.js';

export const BASE = (typeof document !== 'undefined' && document.documentElement.dataset.base) || '/npm';
const API = `${BASE}/api/v1`;
const TOKEN_KEY = 'npm-monitor.analyst-token';

export class ApiError extends Error {
  /** @param {number} status  HTTP status; 0 when the request did not reach the server @param {string} message */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// One observer for every failed request (the application sets it to the toast of errors.js).
// Only failures the reader cannot repair in a form are reported here: no connection and 5xx.
/** @type {((error: ApiError) => void) | null} */
let onFailure = null;
/** @param {((error: ApiError) => void) | null} fn */
export function setFailureHandler(fn) {
  onFailure = fn;
}

/**
 * @template T
 * @param {'GET' | 'POST' | 'PUT' | 'DELETE'} method @param {string} path
 * @param {{ query?: Query, body?: unknown, auth?: boolean }} [options]
 * @returns {Promise<T>}
 */
async function call(method, path, { query, body, auth } = {}) {
  /** @type {Record<string, string>} */
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) {
    const token = getToken();
    if (!token) throw new ApiError(401, 'analyst token required');
    headers.authorization = `Bearer ${token}`;
  }
  let res;
  try {
    res = await fetch(`${API}${path}${query ? buildQuery(query) : ''}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    // the request did not reach the server; status 0 tells it from a defect of the page
    const error = new ApiError(0, (e instanceof Error && e.message) || 'network error');
    if (onFailure) onFailure(error);
    throw error;
  }
  if (res.status === 204) return /** @type {T} */ (null);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const error = new ApiError(res.status, data?.error || `HTTP ${res.status}`);
    if (res.status >= 500 && onFailure) onFailure(error);
    throw error;
  }
  return data;
}

/** @template T @param {string} path @param {Query} [query] @returns {Promise<T>} */
const get = (path, query) => call('GET', path, { query });

export const api = {
  /** @returns {Promise<R['getStatus']>} */
  status: () => get('/status'),
  /** @returns {Promise<R['getHealth']>} */
  health: () => get('/health'),
  /** @param {Query} [q] @returns {Promise<R['listEvents']>} */
  events: (q) => get('/events', q),
  /** @param {number | string} seq @returns {Promise<R['getEvent']>} */
  event: (seq) => get(`/events/${encodeURIComponent(seq)}`),
  /** @param {string} name @returns {Promise<R['listPackageEvents']>} */
  packageEvents: (name, limit = 200) => get(`/packages/${encodeURIComponent(name)}/events`, { limit }),
  /** @param {string} name @returns {Promise<R['listMaintainerHistory']>} */
  maintainerHistory: (name) => get(`/packages/${encodeURIComponent(name)}/maintainers`),
  /** @returns {Promise<R['getTotals']>} */
  totals: (hours = 24) => get('/stats/totals', { hours }),
  /** @returns {Promise<R['getHourly']>} */
  hourly: (hours = 48) => get('/stats/hourly', { hours }),
  /** @returns {Promise<R['getPulse']>} */
  pulse: () => get('/stats/pulse'),
  /** @returns {Promise<R['getFeatureCounts']>} */
  featureCounts: (hours = 24) => get('/stats/features', { hours }),
  /** @returns {Promise<R['getSourceUsage']>} */
  sourceUsage: (hours = 24) => get('/stats/sources', { hours }),
  /** @returns {Promise<R['listFeatureCatalogue']>} */
  featureCatalogue: () => get('/features'),
  /** @param {string} [verdict] @returns {Promise<R['listFindings']>} */
  findings: (verdict) => get('/findings', verdict ? { verdict } : undefined),
  /** @param {string[]} packages @returns {Promise<R['queryDependencyAlerts']>} */
  dependencyAlerts: (packages, days = 14) => call('POST', '/alerts/query', { body: { packages, days } }),
  /** @param {number | string} seq @param {{ verdict: string, note?: string | null, reference?: string | null }} body @returns {Promise<R['putFinding']>} */
  putFinding: (seq, body) => call('PUT', `/events/${encodeURIComponent(seq)}/finding`, { body, auth: true }),
  /** @param {number | string} seq @returns {Promise<R['deleteFinding']>} */
  deleteFinding: (seq) => call('DELETE', `/events/${encodeURIComponent(seq)}/finding`, { auth: true }),
};

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}
/** @param {string} token */
export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: the token lives for this page only */
  }
}

/**
 * Merge a stage message from the WebSocket into an Event row (immutable update).
 * @template {Pick<Event, 'seq'>} T @param {T} row @param {StreamMessage} msg @returns {T}
 */
export function applyStage(row, msg) {
  if (!row) return row;
  if (msg.type === 'stage1' && row.seq === msg.seq) return { ...row, stage1: msg.stage1 };
  if (msg.type === 'stage2' && row.seq === msg.seq) return { ...row, stage2: msg.stage2 };
  return row;
}
