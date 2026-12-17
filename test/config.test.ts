import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { loadConfig } from '../src/config.ts';

// a database address of the test; built here so that no address with a password is written out
function address(user: string, password = ''): string {
  const u = new URL('postgres://db:5432/app');
  u.username = user;
  u.password = password;
  return u.href;
}

const NAMES = ['DATABASE_URL', 'DATABASE_URL_ADMIN', 'DATABASE_URL_WEB', 'DATABASE_PASSWORD_FILE'];
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));

describe('config: password of the database from a file', () => {
  afterEach(() => {
    for (const n of NAMES) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  });

  it('without the variable the addresses stay as they are', () => {
    delete process.env.DATABASE_PASSWORD_FILE;
    delete process.env.DATABASE_URL_ADMIN;
    delete process.env.DATABASE_URL_WEB;
    process.env.DATABASE_URL = address('app', 'old');
    const cfg = loadConfig();
    assert.equal(cfg.databaseUrl, address('app', 'old'));
    assert.equal(cfg.databaseWebUrl, address('app', 'old'));
  });

  it('the file gives the password of every address; a character with a meaning in an address is escaped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'npm-monitor-config-'));
    try {
      const file = join(dir, 'db_password');
      writeFileSync(file, 'p@ss/word\n');
      process.env.DATABASE_PASSWORD_FILE = file;
      process.env.DATABASE_URL = address('app');
      process.env.DATABASE_URL_ADMIN = address('owner', 'old');
      delete process.env.DATABASE_URL_WEB;
      const cfg = loadConfig();
      const expected: [string, string][] = [
        [cfg.databaseUrl, 'app'],
        [cfg.databaseAdminUrl, 'owner'],
        [cfg.databaseWebUrl, 'app'],
      ];
      for (const [found, user] of expected) {
        const u = new URL(found);
        assert.equal(u.username, user);
        assert.equal(decodeURIComponent(u.password), 'p@ss/word');
        assert.equal(u.host, 'db:5432');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a file that does not exist stops the start', () => {
    process.env.DATABASE_PASSWORD_FILE = join(tmpdir(), 'npm-monitor-no-such-file');
    process.env.DATABASE_URL = address('app');
    assert.throws(() => loadConfig(), /ENOENT/);
  });
});
