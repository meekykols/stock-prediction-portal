import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ScrollText } from 'lucide-react';
import { legalApi } from '../../api/endpoints';
import { errorMessage } from '../../api/client';

/** Asks signed-in customers to accept a new version of the Terms or Privacy Policy. */
export default function LegalConsentBanner() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { legalApi.status().then(setStatus).catch(() => {}); }, []);
  if (!status?.needsAcceptance) return null;
  const names = status.outdated.map((s) => (s === 'terms' ? 'Terms of Service' : 'Privacy Policy'));
  const accept = async () => {
    setBusy(true);
    try { setStatus(await legalApi.accept()); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div role="alert" className="alert alert-info mb-6 flex flex-wrap items-center gap-3">
      <ScrollText className="size-5" />
      <span className="flex-1 text-sm">
        We&apos;ve updated our {status.outdated.map((s, i) => <span key={s}>{i ? ' and ' : ''}<Link to={`/legal/${s}`} className="link font-medium">{names[i]}</Link></span>)}. Please read and accept to keep using your account.
      </span>
      <button type="button" className="btn btn-sm btn-primary" onClick={accept} disabled={busy}>I accept</button>
    </div>
  );
}
