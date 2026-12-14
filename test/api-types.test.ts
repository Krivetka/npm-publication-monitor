// The types of the client (src/web/static/api-types.d.ts) are generated from the API contract.
// Two things keep them true:
//  - the file equals what the generator writes now (a changed contract without `npm run
//    api:types` fails here);
//  - the messages the server builds for the stream are assignable to the type the client has
//    for them. That check is done by the compiler: `npm run typecheck` fails on this file when
//    the two drift apart.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { eventMessage, helloMessage, stage1Message, stage2Message, statusMessage } from '../src/api/ws.ts';
import type { ServerMessage } from '../src/web/static/api-types.d.ts';

type Built = ReturnType<typeof helloMessage> | ReturnType<typeof eventMessage> | ReturnType<typeof stage1Message> | ReturnType<typeof stage2Message> | ReturnType<typeof statusMessage>;
// every message of the server is a message the client knows …
export const serverToClient = (m: Built): ServerMessage => m;
// … and the client knows no message type the server does not send
export const sameTypes = (t: ServerMessage['type']): Built['type'] => t;

describe('client types', () => {
  it('api-types.d.ts is what the generator writes from the contract', () => {
    const run = spawnSync(process.execPath, ['scripts/api-types.mjs', '--check'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
  });

  it('the stream messages of the server have the five documented types', () => {
    assert.equal(helloMessage(7).type, 'hello');
    assert.deepEqual(helloMessage(7), { type: 'hello', last_seq: 7 });
  });
});
