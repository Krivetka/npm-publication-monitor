// Public demonstration mode (PUBLIC_DEMO=1): the answers of the API and the messages of the
// stream leave the server with npm account names replaced by pseudonyms, and nothing can be
// written. The privacy notice promises this for every instance that is open to the public.
//
// A name is found where the data model keeps one, then replaced wherever the same text
// appears in the same answer:
//   - the lists `maintainers`, `added`, `removed`;
//   - `publisher.name`;
//   - keys and values of the form `user:<name>` (publisher history and timeline);
//   - the value of a feature that names accounts.
// Package names, versions and repository addresses are public facts about a package, not
// about a person, and stay as they are.

import { createHash } from 'node:crypto';

const NAME_LISTS = new Set(['maintainers', 'added', 'removed']);
const NAMING_FEATURES = new Set(['publisher_new', 'publisher_from_trusted', 'publisher_to_trusted', 'maintainers_added']);
const USER_PREFIX = 'user:';

// The same label as the database function pseudonym(): stable, and it does not reveal the name.
export const pseudonym = (account: string): string => `user-${createHash('sha256').update(account, 'utf8').digest('hex').slice(0, 10)}`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// First pass: the account names of this answer.
function collect(value: unknown, names: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, names);
    return;
  }
  if (typeof value === 'string') {
    if (value.startsWith(USER_PREFIX) && value.length > USER_PREFIX.length) names.add(value.slice(USER_PREFIX.length));
    return;
  }
  if (!isObject(value)) return;
  if (typeof value.id === 'string' && NAMING_FEATURES.has(value.id)) {
    const named = Array.isArray(value.value) ? value.value : [value.value];
    for (const n of named) if (typeof n === 'string' && n !== '') names.add(n);
  }
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith(USER_PREFIX) && key.length > USER_PREFIX.length) names.add(key.slice(USER_PREFIX.length));
    if (NAME_LISTS.has(key) && Array.isArray(child)) {
      for (const n of child) if (typeof n === 'string' && n !== '') names.add(n);
    }
    if (key === 'publisher' && isObject(child) && typeof child.name === 'string' && child.name !== '') names.add(child.name);
    collect(child, names);
  }
}

// Second pass: a copy with every collected name replaced. `inNames` is true inside a place
// that holds names by definition; elsewhere a string is replaced only when it is exactly a
// name or `user:<name>`, so a package called like an account is not touched.
function replace(value: unknown, names: Set<string>, key = ''): unknown {
  if (Array.isArray(value)) return value.map((item) => replace(item, names, key));
  if (typeof value === 'string') {
    if (value.startsWith(USER_PREFIX) && names.has(value.slice(USER_PREFIX.length))) return USER_PREFIX + pseudonym(value.slice(USER_PREFIX.length));
    if (key !== 'package' && key !== 'id' && names.has(value)) return pseudonym(value);
    return value;
  }
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, child] of Object.entries(value)) {
    const newKey = k.startsWith(USER_PREFIX) && names.has(k.slice(USER_PREFIX.length)) ? USER_PREFIX + pseudonym(k.slice(USER_PREFIX.length)) : k;
    out[newKey] = replace(child, names, k);
  }
  return out;
}

/** A copy of an API answer or a stream message with the account names replaced by pseudonyms. */
export function pseudonymise<T>(body: T): T {
  const names = new Set<string>();
  collect(body, names);
  return names.size === 0 ? body : (replace(body, names) as T);
}
