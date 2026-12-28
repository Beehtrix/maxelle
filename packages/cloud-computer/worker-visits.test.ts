import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { visits } from '../../apps/landing/server/visits.ts';
import { mayAsk } from './worker-host.js';

test('the cloud worker reaches neither the parcels nor the pairing secrets', async () => {
  for (const path of ['/v1/visits', '/v1/visits/look', '/v1/visits/stop', '/v1/visits/allow'])
    for (const method of ['GET', 'POST', 'DELETE']) assert.equal(mayAsk(method, path), false, path);
  for (const step of ['add', 'remove', 'allow', 'marks', 'check', 'use'])
    assert.equal(mayAsk('POST', '/v1/approvals/' + step), false, step);
  // Its own token is refused before the database is asked.
  const sql = { query: () => assert.fail('The table was asked.') };
  await assert.rejects(visits(sql, 'u1', { step: 'take', box: 'b'.repeat(43) }, true), {
    status: 403,
  });
  // The window in the cloud runs on this host, which forwards only what mayAsk allows.
  const host = await readFile(new URL('./worker-host.js', import.meta.url), 'utf8');
  assert.ok(!host.includes('visits'));
});
