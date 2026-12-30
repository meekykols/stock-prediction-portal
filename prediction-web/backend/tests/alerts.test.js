import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimOnce } from '../src/services/staffAlerts.service.js';

test('the same alert goes out once per cooldown, different alerts are independent', async () => {
  assert.equal(await claimOnce('t:a', 1000), true);
  assert.equal(await claimOnce('t:a', 1000), false);
  assert.equal(await claimOnce('t:b', 1000), true);
  assert.equal(await claimOnce('t:short', 20), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(await claimOnce('t:short', 20), true); // cooldown over
});
