import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidWebhook, normalizeTransaction, toMajor, toMinor } from '../src/services/flutterwave.client.js';

test('amounts: our prices are kobo, Flutterwave works in naira', () => {
  assert.equal(toMajor(500000), 5000);
  assert.equal(toMajor(123456), 1234.56);
  assert.equal(toMinor(5000), 500000);
  assert.equal(toMinor('1234.56'), 123456);
});

test('webhook secret hash must match exactly', () => {
  assert.equal(isValidWebhook('s3cret-hash', 's3cret-hash'), true);
  assert.equal(isValidWebhook('s3cret-has', 's3cret-hash'), false);
  assert.equal(isValidWebhook(undefined, 's3cret-hash'), false);
  assert.equal(isValidWebhook('anything', ''), false); // not configured: nothing accepted
});

test('verified transactions become our charge shape', () => {
  const tx = normalizeTransaction({
    id: 285959875, tx_ref: 'pw_abc', status: 'successful', amount: 5000, currency: 'NGN', created_at: '2026-12-30T10:00:00Z',
    payment_type: 'card', processor_response: 'Approved', customer: { email: 'Ada@Example.test' },
    card: { first_6digits: '553188', last_4digits: '2950', issuer: 'MASTERCARD GTBANK', type: 'MASTERCARD' },
  });
  assert.deepEqual({ ...tx, paidAt: tx.paidAt.toISOString() }, {
    reference: 'pw_abc', transactionId: 285959875, status: 'successful', amount: 500000, currency: 'NGN',
    paidAt: '2026-12-30T10:00:00.000Z', channel: 'card', gatewayResponse: 'Approved', customerEmail: 'ada@example.test',
    card: { brand: 'MASTERCARD', last4: '2950', bank: 'MASTERCARD GTBANK' },
  });
});
