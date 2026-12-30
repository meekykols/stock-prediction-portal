import { Fragment } from 'react';
// Admin copy: internal links point at the customer site.
const SITE_URL = import.meta.env.VITE_SITE_URL || 'http://localhost:5173';

/**
 * Renders the legal pages' simple markdown: "## Heading", "- list item", blank-line paragraphs,
 * **bold** and [links](/path). Builds React elements only (no raw HTML), so edited text can't
 * inject markup. Internal links open in the app; others open in a new tab.
 */
function inline(text, keyBase) {
  const out = [];
  const re = /\*\*(.+?)\*\*|\[(.+?)\]\((\S+?)\)/g;
  let last = 0;
  let m;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={`${keyBase}-${i += 1}`}>{m[1]}</strong>);
    else if (m[3].startsWith('/')) out.push(<a key={`${keyBase}-${i += 1}`} href={SITE_URL + m[3]} target="_blank" rel="noreferrer" className="link link-primary">{m[2]}</a>);
    else if (/^(https?:|mailto:)/.test(m[3])) out.push(<a key={`${keyBase}-${i += 1}`} href={m[3]} target="_blank" rel="noreferrer noopener" className="link link-primary">{m[2]}</a>);
    else out.push(m[2]);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function LegalText({ content }) {
  const blocks = String(content || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  return (
    <div className="space-y-4 text-[15px] leading-relaxed text-base-content/85">
      {blocks.map((block, b) => {
        const lines = block.split('\n').filter((l) => l.trim());
        if (!lines.length) return null;
        if (lines[0].startsWith('## ')) {
          return (
            <Fragment key={b}>
              <h2 className="pt-4 text-lg font-semibold text-base-content">{inline(lines[0].slice(3), `h${b}`)}</h2>
              {lines.length > 1 && <LegalText content={lines.slice(1).join('\n')} />}
            </Fragment>
          );
        }
        if (lines.every((l) => l.startsWith('- '))) {
          return <ul key={b} className="list-disc space-y-1.5 pl-6">{lines.map((l, i) => <li key={i}>{inline(l.slice(2), `l${b}-${i}`)}</li>)}</ul>;
        }
        if (lines[0].startsWith('- ')) {
          return <ul key={b} className="list-disc space-y-1.5 pl-6">{lines.map((l, i) => <li key={i}>{inline(l.replace(/^- /, ''), `l${b}-${i}`)}</li>)}</ul>;
        }
        if (lines.slice(1).some((l) => l.startsWith('- '))) {
          const [first, ...rest] = lines;
          return (
            <Fragment key={b}>
              <p>{inline(first, `p${b}`)}</p>
              <ul className="list-disc space-y-1.5 pl-6">{rest.map((l, i) => <li key={i}>{inline(l.replace(/^- /, ''), `l${b}-${i}`)}</li>)}</ul>
            </Fragment>
          );
        }
        return <p key={b}>{inline(lines.join(' '), `p${b}`)}</p>;
      })}
    </div>
  );
}
