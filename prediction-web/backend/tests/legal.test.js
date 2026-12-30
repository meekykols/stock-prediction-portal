import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillPlaceholders } from '../src/services/legal.service.js';
import { LEGAL_DRAFTS } from '../src/constants/legalDrafts.js';

test('placeholders come from site settings; missing ones stay visible to fill in', () => {
  const site = { siteName: 'Predicta', legal: { companyName: 'Predicta Ltd', registrationNumber: '1234567' }, contact: { supportEmail: 'help@predicta.ng', address: '1 Marina, Lagos' } };
  const out = fillPlaceholders('{{companyName}} ({{registrationNumber}}), {{address}}. Help: {{supportEmail}}, legal: {{contactEmail}}. Since {{effectiveDate}}.', site, { versionDate: '2027-01-05T10:00:00Z' });
  assert.equal(out, 'Predicta Ltd (RC 1234567), 1 Marina, Lagos. Help: help@predicta.ng, legal: help@predicta.ng. Since 2027-01-05.');
  assert.equal(fillPlaceholders('{{companyName}} at {{address}}', { siteName: 'Predicta' }, {}), 'Predicta at [address]');
});

test('every draft exists, uses only known placeholders, and links to the other pages', () => {
  const known = new Set(['siteName', 'companyName', 'registrationNumber', 'address', 'contactEmail', 'supportEmail', 'siteUrl', 'effectiveDate']);
  for (const [slug, d] of Object.entries(LEGAL_DRAFTS)) {
    assert.ok(d.title && d.content.length > 500, slug);
    for (const [, key] of d.content.matchAll(/\{\{(\w+)\}\}/g)) assert.ok(known.has(key), `${slug}: unknown placeholder ${key}`);
  }
  assert.match(LEGAL_DRAFTS.terms.content, /\(\/legal\/privacy\)/);
  assert.match(LEGAL_DRAFTS.privacy.content, /Nigeria Data Protection Act 2023/);
});
