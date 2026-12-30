import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CircleAlert, CircleCheck, RotateCcw, Save } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import LegalText from '../components/legal/LegalText';
import { legalApi } from '../api/endpoints';
import { errorMessage, fieldErrors } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatDateTime, fullName } from '../utils/format';

const SITE_URL = import.meta.env.VITE_SITE_URL || 'http://localhost:5173';
const ORDER = ['terms', 'privacy', 'refunds', 'risk'];
const ACCEPTED = ['terms', 'privacy'];

export default function LegalPages() {
  useDocumentTitle('Legal pages');
  const [pages, setPages] = useState(null);
  const [slug, setSlug] = useState('terms');
  const [draft, setDraft] = useState(null);
  const [material, setMaterial] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => legalApi.list().then((list) => setPages(Object.fromEntries(list.map((p) => [p.slug, p])))).catch((e) => toast.error(errorMessage(e))), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (pages?.[slug]) { const p = pages[slug]; setDraft({ title: p.title, content: p.content, reviewed: p.reviewed }); setMaterial(false); } }, [pages, slug]);
  if (!pages || !draft) return <div className="skeleton h-96 rounded-box" />;

  const page = pages[slug];
  const dirty = draft.title !== page.title || draft.content !== page.content || draft.reviewed !== page.reviewed;
  const brackets = draft.content.match(/\[[^\]]+\](?!\()/g) || []; // [to decide], not [links](/path)
  const unreviewed = ORDER.filter((s) => !pages[s].reviewed);

  const save = async () => {
    if (material && ACCEPTED.includes(slug) && !window.confirm(`Publish version ${page.version + 1}? Every signed-in customer will be asked to accept the new ${page.title} before continuing.`)) return;
    setBusy(true);
    try { const r = await legalApi.save(slug, { ...draft, material }); toast.success(r.message); await load(); } catch (e) { toast.error(Object.values(fieldErrors(e))[0] || errorMessage(e)); } finally { setBusy(false); }
  };
  const reset = async () => {
    if (!window.confirm(`Replace the ${page.title} with the original draft? Your edits to it will be lost.`)) return;
    try { toast.success((await legalApi.reset(slug)).message); await load(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const pick = (s) => { if (dirty && !window.confirm('Discard unsaved changes?')) return; setSlug(s); };

  return (
    <>
      <PageHeader title="Legal pages" subtitle="Terms, privacy, refunds and risk pages shown in the site footer. Sign-up requires accepting the Terms and Privacy Policy." />
      {unreviewed.length > 0 && (
        <div role="alert" className="alert alert-warning mb-4 text-sm">
          <CircleAlert className="size-5" />
          <span>These pages are drafts written as a starting point, <strong>not legal advice</strong>. Have a Nigerian lawyer review them, especially the trading-signal and betting sections, fill in everything in [square brackets], then tick &ldquo;Reviewed&rdquo;. Not yet reviewed: {unreviewed.map((s) => pages[s].title).join(', ')}.</span>
        </div>
      )}
      <div role="tablist" className="tabs tabs-box mb-4 w-fit">
        {ORDER.map((s) => (
          <button key={s} type="button" role="tab" aria-selected={slug === s} className={`tab gap-1 ${slug === s ? 'tab-active' : ''}`} onClick={() => pick(s)}>
            {pages[s].reviewed ? <CircleCheck className="size-3.5 text-success" /> : <CircleAlert className="size-3.5 text-warning" />}{pages[s].title}
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-base-content/60">
        <span>Version {page.version} · effective {formatDateTime(page.versionDate)}</span>
        {page.updatedBy && <span>Last edited {formatDateTime(page.updatedAt)} by {fullName(page.updatedBy)}</span>}
        <a href={`${SITE_URL}/legal/${slug}`} target="_blank" rel="noreferrer" className="link">View on the site</a>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="glass-card space-y-3 p-4">
          <input className="input input-sm w-full font-semibold" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} aria-label="Title" />
          <textarea className="textarea h-[60vh] w-full font-mono text-xs leading-relaxed" value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} aria-label="Content" />
          <p className="text-xs text-base-content/50">
            Formatting: <code>## Heading</code>, <code>- list item</code>, <code>**bold**</code>, <code>[text](/legal/privacy)</code>, blank line between paragraphs.
            Filled in from Site settings: <code>{'{{siteName}}'}</code> <code>{'{{companyName}}'}</code> <code>{'{{registrationNumber}}'}</code> <code>{'{{address}}'}</code> <code>{'{{contactEmail}}'}</code> <code>{'{{supportEmail}}'}</code> <code>{'{{effectiveDate}}'}</code>.
          </p>
        </div>
        <div className="glass-card max-h-[75vh] overflow-y-auto p-6">
          <p className="mb-4 text-xs uppercase tracking-wider text-base-content/40">Preview (placeholders shown as written)</p>
          <h1 className="mb-4 text-2xl font-bold">{draft.title}</h1>
          <LegalText content={draft.content} />
        </div>
      </div>

      <div className="glass-card mt-4 flex flex-wrap items-center gap-4 p-4">
        {brackets.length > 0 && <span className="text-sm text-warning">{brackets.length} [bracketed] item{brackets.length === 1 ? '' : 's'} still to decide</span>}
        <label className="label cursor-pointer gap-2 text-sm"><input type="checkbox" className="checkbox checkbox-sm" checked={draft.reviewed} onChange={(e) => setDraft({ ...draft, reviewed: e.target.checked })} />Reviewed by a lawyer</label>
        <label className="label cursor-pointer gap-2 text-sm" title="Corrections and typo fixes don't need this. Use it when what the page means changes."><input type="checkbox" className="checkbox checkbox-sm checkbox-warning" checked={material} onChange={(e) => setMaterial(e.target.checked)} />
          Significant change: publish as version {page.version + 1}{ACCEPTED.includes(slug) ? ' (customers accept again)' : ''}
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={reset}><RotateCcw className="size-4" />Original draft</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy || (!dirty && !material)}><Save className="size-4" />{material ? 'Publish new version' : 'Save'}</button>
        </div>
      </div>
    </>
  );
}
