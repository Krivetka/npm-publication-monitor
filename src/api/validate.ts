// Request validation for the REST API: query parameters, path parameters and bodies.
// Every rejection is an ApiError with the HTTP status the client should see.

export class ApiError extends Error {
  readonly status: number;
  // headers the answer must carry: `allow` with 405, `www-authenticate` with 401
  readonly headers: Record<string, string>;
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.headers = headers;
  }
}

// The longest package name of the registry; also the limit of a text filter.
export const MAX_NAME_LENGTH = 214;

// A control character is never part of a name or of a note, and PostgreSQL refuses U+0000 in text.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
export const hasControl = (s: string): boolean => CONTROL.test(s);

export function intParam(params: URLSearchParams, name: string, opts: { min?: number; max?: number; def?: number } = {}): number | undefined {
  const raw = params.get(name);
  if (raw === null || raw === '') return opts.def;
  if (!/^-?\d+$/.test(raw)) throw new ApiError(400, `${name}: expected an integer`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new ApiError(400, `${name}: out of range`);
  if (opts.min !== undefined && n < opts.min) throw new ApiError(400, `${name}: must be >= ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw new ApiError(400, `${name}: must be <= ${opts.max}`);
  return n;
}

export function numberParam(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw.replace(',', '.'));
  if (!Number.isFinite(n)) throw new ApiError(400, `${name}: expected a number`);
  return n;
}

export function boolParam(params: URLSearchParams, name: string): boolean | undefined {
  const raw = params.get(name);
  if (raw === null || raw === '') return undefined;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  throw new ApiError(400, `${name}: expected true or false`);
}

export function stringParam(params: URLSearchParams, name: string, maxLength = MAX_NAME_LENGTH): string | undefined {
  const raw = params.get(name);
  if (raw === null || raw === '') return undefined;
  if (raw.length > maxLength) throw new ApiError(400, `${name}: too long`);
  if (hasControl(raw)) throw new ApiError(400, `${name}: control characters are not allowed`);
  return raw;
}

export interface ListParams {
  before?: number;
  after?: number;
  limit: number;
}

// Most rows of one page of a list, and the size of a page when the client names none.
export const MAX_PAGE = 500;
export const DEFAULT_PAGE = 100;
// Limits of the two texts of a verdict.
export const MAX_NOTE_LENGTH = 2000;
export const MAX_REFERENCE_LENGTH = 500;
// The window of the dependency query in days.
export const DEPENDENCY_DAYS = { min: 1, max: 90, def: 14 } as const;

export function listParams(params: URLSearchParams, defaultLimit = DEFAULT_PAGE): ListParams {
  const before = intParam(params, 'before', { min: 0 });
  const after = intParam(params, 'after', { min: 0 });
  if (before !== undefined && after !== undefined) throw new ApiError(400, 'before and after are mutually exclusive');
  const limit = intParam(params, 'limit', { min: 1, max: MAX_PAGE, def: defaultLimit })!;
  return { before, after, limit };
}

export function seqParam(raw: string): number {
  if (!/^\d{1,16}$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new ApiError(400, 'seq: expected a positive integer');
  return Number(raw);
}

// Package names: npm rules (lower case, ≤ 214 chars, optional @scope/).
const PACKAGE_RE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

export function packageParam(raw: string): string {
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, 'invalid package name'); // a broken percent-escape
  }
  if (name.length > MAX_NAME_LENGTH || !PACKAGE_RE.test(name)) throw new ApiError(400, 'invalid package name');
  return name;
}

export const VERDICTS = ['confirmed', 'false_positive', 'undecided'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface FindingBody {
  verdict: Verdict;
  note: string | null;
  reference: string | null;
}

export function findingBody(body: unknown): FindingBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (!VERDICTS.includes(b.verdict as Verdict)) throw new ApiError(400, `verdict must be one of ${VERDICTS.join(', ')}`);
  const text = (key: string, max: number): string | null => {
    const v = b[key];
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') throw new ApiError(400, `${key} must be a string`);
    if (v.length > max) throw new ApiError(400, `${key} is longer than ${max} characters`);
    if (hasControl(v)) throw new ApiError(400, `${key}: control characters are not allowed`);
    return v;
  };
  return { verdict: b.verdict as Verdict, note: text('note', MAX_NOTE_LENGTH), reference: text('reference', MAX_REFERENCE_LENGTH) };
}

export interface DependencyQuery {
  packages: string[];
  days: number;
}

export const MAX_DEPENDENCIES = 10_000;

// The dependency list of one consumer: names only. Legacy names (upper case) are allowed,
// so only the type and the length are checked; a name is matched as it is.
export function dependencyQuery(body: unknown): DependencyQuery {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(400, 'body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.packages) || b.packages.length === 0) throw new ApiError(400, 'packages must be a non-empty array of package names');
  if (b.packages.length > MAX_DEPENDENCIES) throw new ApiError(400, `packages: at most ${MAX_DEPENDENCIES} names`);
  for (const n of b.packages) {
    if (typeof n !== 'string' || n.length === 0 || n.length > MAX_NAME_LENGTH || hasControl(n)) {
      throw new ApiError(400, `packages: every name must be a string of 1 to ${MAX_NAME_LENGTH} characters`);
    }
  }
  const days = b.days === undefined ? DEPENDENCY_DAYS.def : b.days;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < DEPENDENCY_DAYS.min || days > DEPENDENCY_DAYS.max) {
    throw new ApiError(400, `days must be an integer from ${DEPENDENCY_DAYS.min} to ${DEPENDENCY_DAYS.max}`);
  }
  return { packages: [...new Set(b.packages as string[])], days };
}
