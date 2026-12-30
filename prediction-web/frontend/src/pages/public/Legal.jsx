import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { legalApi } from '../../api/endpoints';
import LegalText from '../../components/legal/LegalText';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';

const PAGES = [['terms', 'Terms of Service'], ['privacy', 'Privacy Policy'], ['refunds', 'Refund Policy'], ['risk', 'Risk Disclosure']];

export default function Legal() {
  const { slug } = useParams();
  const [page, setPage] = useState(null);
  const [missing, setMissing] = useState(false);
  useDocumentTitle(page?.title || 'Legal');
  useEffect(() => {
    setPage(null); setMissing(false);
    legalApi.page(slug).then(setPage).catch(() => setMissing(true));
    window.scrollTo(0, 0);
  }, [slug]);

  return (
    <section className="container-x py-12">
      <div className="grid gap-10 lg:grid-cols-[220px_1fr]">
        <nav className="lg:sticky lg:top-24 lg:self-start" aria-label="Legal pages">
          <ul className="menu menu-sm rounded-box bg-base-200/50 p-2">
            {PAGES.map(([s, title]) => <li key={s}><Link to={`/legal/${s}`} className={s === slug ? 'menu-active' : ''}>{title}</Link></li>)}
          </ul>
        </nav>
        <article className="max-w-3xl">
          {missing ? <p className="text-base-content/70">This page doesn&apos;t exist.</p> : !page ? <div className="skeleton h-96 rounded-box" /> : (
            <>
              <h1 className="font-display text-3xl font-bold">{page.title}</h1>
              <p className="mb-8 mt-2 text-sm text-base-content/60">Version {page.version} · effective {new Date(page.versionDate).toLocaleDateString()}</p>
              <LegalText content={page.content} />
            </>
          )}
        </article>
      </div>
    </section>
  );
}
