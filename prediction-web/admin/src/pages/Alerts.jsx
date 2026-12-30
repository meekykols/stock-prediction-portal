import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CircleAlert, CircleCheck, Copy, Send, Unlink } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import { alertsApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatDateTime, fullName } from '../utils/format';

export default function Alerts() {
  useDocumentTitle('Alerts');
  const [s, setS] = useState(null);
  const [code, setCode] = useState(null);
  const load = useCallback(() => alertsApi.status().then(setS).catch((e) => toast.error(errorMessage(e))), []);
  useEffect(() => { load(); }, [load]);
  // While a code is showing, check every few seconds whether the bot has linked the chat.
  useEffect(() => {
    if (!code || s?.linked) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [code, s?.linked, load]);
  useEffect(() => { if (s?.linked) setCode(null); }, [s?.linked]);
  if (!s) return <div className="skeleton h-48 rounded-box" />;

  const toggle = async (kind, enabled) => {
    try { setS(await alertsApi.save({ [kind]: { enabled } }).then((r) => r.data)); } catch (e) { toast.error(errorMessage(e)); }
  };
  const newCode = async () => { try { setCode(await alertsApi.linkCode()); } catch (e) { toast.error(errorMessage(e)); } };
  const test = async () => { try { toast.success((await alertsApi.test()).message); } catch (e) { toast.error(errorMessage(e)); } };
  const unlink = async () => {
    if (!window.confirm('Stop sending staff alerts to this chat?')) return;
    try { toast.success((await alertsApi.unlink()).message); load(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const copy = (text) => navigator.clipboard?.writeText(text).then(() => toast.success('Copied'));

  return (
    <>
      <PageHeader title="Alerts" subtitle="Telegram alerts for staff: errors, and items waiting for approval." />
      {!s.telegramConfigured && (
        <div className="glass-card mb-4 flex items-center gap-2 p-4 text-sm text-warning"><CircleAlert className="size-5" />The Telegram bot isn&apos;t configured. Add TELEGRAM_BOT_TOKEN to backend/.env and restart.</div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="glass-card space-y-3 p-5">
          <h3 className="font-semibold">Staff chat</h3>
          {s.linked ? (
            <>
              <p className="flex items-center gap-2 text-sm"><CircleCheck className="size-4 text-success" />Alerts go to <strong>{s.chat.title}</strong></p>
              <p className="text-xs text-base-content/60">Connected {formatDateTime(s.chat.linkedAt)}{s.chat.linkedBy ? ` by ${fullName(s.chat.linkedBy)}` : ''}.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary btn-sm" onClick={test}><Send className="size-4" />Send a test alert</button>
                <button type="button" className="btn btn-ghost btn-sm border-base-content/10" onClick={newCode}>Connect a different chat</button>
                <button type="button" className="btn btn-ghost btn-sm text-error" onClick={unlink}><Unlink className="size-4" />Disconnect</button>
              </div>
            </>
          ) : (
            <p className="text-sm text-base-content/70">No chat connected yet. Alerts work best in a Telegram group with the staff who approve tips and signals.</p>
          )}
          {!s.linked && !code && <button type="button" className="btn btn-primary btn-sm" onClick={newCode} disabled={!s.telegramConfigured}>Connect a Telegram chat</button>}
          {code && (
            <ol className="list-decimal space-y-2 rounded-box bg-base-content/5 p-4 pl-8 text-sm">
              <li>Create a Telegram group for your staff (or use an existing one) and add the bot to it.</li>
              <li>In that group, send this message (valid 30 minutes):
                <span className="mt-1 flex items-center gap-2"><code className="rounded bg-base-100 px-2 py-1 font-mono">{code.command}</code><button type="button" className="btn btn-ghost btn-xs" onClick={() => copy(code.command)} aria-label="Copy"><Copy className="size-3.5" /></button></span>
              </li>
              <li>The bot replies &ldquo;Staff alerts connected&rdquo; and this page updates. For alerts to just you, send the same message to the bot privately instead.</li>
            </ol>
          )}
        </div>

        <div className="glass-card space-y-3 p-5">
          <h3 className="font-semibold">What to send</h3>
          <label className="label cursor-pointer items-start justify-between gap-4 text-sm">
            <span><span className="font-medium">Errors</span><span className="block text-xs text-base-content/60">A scheduled job failed (tips, news, signals, settlement…), a server error, or a crash. Repeats of the same problem are held back for 30–60 minutes.</span></span>
            <input type="checkbox" className="toggle toggle-sm toggle-error mt-1" checked={s.errors.enabled} onChange={(e) => toggle('errors', e.target.checked)} />
          </label>
          <label className="label cursor-pointer items-start justify-between gap-4 text-sm">
            <span><span className="font-medium">Waiting for approval</span><span className="block text-xs text-base-content/60">New sports tips and daily signals to approve, each crypto signal with its expiry time, tips whose pick changed after approval, and last calls 90 minutes before kick-off or 30 minutes before a crypto signal expires.</span></span>
            <input type="checkbox" className="toggle toggle-sm toggle-warning mt-1" checked={s.approvals.enabled} onChange={(e) => toggle('approvals', e.target.checked)} />
          </label>
          <p className="text-xs text-base-content/50">Counts of items waiting also show next to Sports tips, Signals and Crypto signals in the menu.{!s.adminLinks && ' Set ADMIN_URL in backend/.env to add links to the console in each alert.'}</p>
        </div>
      </div>
    </>
  );
}
