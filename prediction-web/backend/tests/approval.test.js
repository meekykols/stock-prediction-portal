import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decided, initialApproval, isPublished, publishedFilter } from '../src/utils/approval.js';

test('new items wait for staff only when approval is required', () => {
  assert.deepEqual(initialApproval(true), { state: 'pending' });
  assert.deepEqual(initialApproval(false), { state: 'auto' });
});

test('what customers see, with approval on and off', () => {
  const at = (state) => ({ approval: state ? { state } : undefined });
  // Required: only approved, automatic and pre-approval records.
  assert.deepEqual(['approved', 'auto', undefined, 'pending', 'rejected', 'expired'].map((s) => isPublished(at(s), true)), [true, true, true, false, false, false]);
  // Switched to automatic: leftovers still pending are released; rejected and expired never are.
  assert.deepEqual(['pending', 'rejected', 'expired'].map((s) => isPublished(at(s), false)), [true, false, false]);
  assert.deepEqual(publishedFilter(true), { 'approval.state': { $nin: ['pending', 'rejected', 'expired'] } });
  assert.deepEqual(publishedFilter(false), { 'approval.state': { $nin: ['rejected', 'expired'] } });
});

test('a decision records who and when', () => {
  const d = decided('approve', { _id: 'u1' }, 'looks fine');
  assert.equal(d.state, 'approved'); assert.equal(d.by, 'u1'); assert.equal(d.note, 'looks fine'); assert.ok(d.at instanceof Date);
  assert.equal(decided('reject', { _id: 'u1' }).state, 'rejected');
});
