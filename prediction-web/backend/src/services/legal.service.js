import { LegalPage, LEGAL_SLUGS, SiteConfig, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';
import { LEGAL_DRAFTS } from '../constants/legalDrafts.js';

// Customers accept these two; refunds and risk are part of the Terms by reference.
export const ACCEPTED = ['terms', 'privacy'];

/** First use: the drafts, so the pages exist before anyone edits them. */
async function ensureSeeded() {
  const have = new Set((await LegalPage.find().select('slug')).map((p) => p.slug));
  const missing = LEGAL_SLUGS.filter((s) => !have.has(s));
  if (missing.length) {
    await LegalPage.insertMany(missing.map((slug) => ({ slug, ...LEGAL_DRAFTS[slug] })), { ordered: false }).catch(() => {});
  }
}

/** {{placeholders}} from Site settings; anything not set stays visible as [to fill in]. Pure. */
export function fillPlaceholders(content, site, page) {
  const values = {
    siteName: site?.siteName,
    companyName: site?.legal?.companyName || site?.siteName,
    registrationNumber: site?.legal?.registrationNumber ? `RC ${site.legal.registrationNumber}` : null,
    address: site?.contact?.address,
    contactEmail: site?.contact?.email || site?.contact?.supportEmail,
    supportEmail: site?.contact?.supportEmail || site?.contact?.email,
    siteUrl: env.appUrl,
    effectiveDate: page?.versionDate ? new Date(page.versionDate).toISOString().slice(0, 10) : null,
  };
  return content.replace(/\{\{(\w+)\}\}/g, (_m, key) => values[key] || `[${key.replace(/([A-Z])/g, ' $1').toLowerCase()}]`);
}

export async function publicList() {
  await ensureSeeded();
  return (await LegalPage.find().select('slug title version').sort({ slug: 1 })).map(({ slug, title, version }) => ({ slug, title, version }));
}

export async function publicPage(slug) {
  if (!LEGAL_SLUGS.includes(slug)) throw ApiError.notFound('Page not found');
  await ensureSeeded();
  const [page, site] = await Promise.all([LegalPage.findOne({ slug }), SiteConfig.findOne({ key: 'main' })]);
  return { slug, title: page.title, version: page.version, versionDate: page.versionDate, content: fillPlaceholders(page.content, site, page) };
}

export async function currentVersions() {
  await ensureSeeded();
  const pages = await LegalPage.find({ slug: { $in: ACCEPTED } }).select('slug version');
  return Object.fromEntries(pages.map((p) => [p.slug, p.version]));
}

/** Does this customer need to accept a newer Terms or Privacy Policy? */
export async function acceptanceStatus(userId) {
  const [user, versions] = await Promise.all([User.findById(userId).select('legalAcceptance'), currentVersions()]);
  const accepted = user?.legalAcceptance || {};
  const outdated = ACCEPTED.filter((s) => !(accepted[s] >= versions[s]));
  return { needsAcceptance: outdated.length > 0, outdated, versions, acceptedAt: accepted.at || null };
}

export async function recordAcceptance(userId, ip) {
  const versions = await currentVersions();
  await User.updateOne({ _id: userId }, { $set: { legalAcceptance: { ...versions, at: new Date(), ip } } });
  return acceptanceStatus(userId);
}

// ---------------------------------------------------------------- console

export async function adminList() {
  await ensureSeeded();
  return LegalPage.find().sort({ slug: 1 }).populate('updatedBy', 'firstName lastName');
}

/**
 * Saves a page. `material: true` publishes a new version (customers re-accept terms/privacy and
 * the effective date moves); otherwise it's a correction to the current version.
 */
export async function savePage(slug, { title, content, material, reviewed }, user) {
  if (!LEGAL_SLUGS.includes(slug)) throw ApiError.notFound('Page not found');
  await ensureSeeded();
  const page = await LegalPage.findOne({ slug });
  if (title !== undefined) page.title = title;
  if (content !== undefined) page.content = content;
  if (reviewed !== undefined) page.reviewed = reviewed;
  if (material) {
    page.version += 1;
    page.versionDate = new Date();
  }
  page.updatedBy = user._id;
  await page.save();
  return page;
}

export async function resetToDraft(slug, user) {
  if (!LEGAL_SLUGS.includes(slug)) throw ApiError.notFound('Page not found');
  return savePage(slug, { ...LEGAL_DRAFTS[slug], reviewed: false }, user);
}
