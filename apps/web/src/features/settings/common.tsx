/** Shared building blocks for the settings pages. */
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Check } from 'lucide-react';
import { api } from '../../lib/api';
import { refreshMe } from '../../lib/session';
import { useApp } from '../../lib/store';

export function Page({ title, children, actions, back = '/settings' }: { title: ReactNode; children: ReactNode; actions?: ReactNode; back?: string }) {
  const nav = useNavigate();
  return (
    <>
      <header className="pane-header">
        <button className="icon-btn back-btn" onClick={() => nav(back)} aria-label="Zurück">
          <ArrowLeft size={22} />
        </button>
        <h2>{title}</h2>
        {actions}
      </header>
      <div className="pane-body scroll settings-page">{children}</div>
    </>
  );
}

/** Synced client settings (stored server-side as plain JSON; never message content). */
export async function saveSettings(patch: Record<string, unknown>) {
  const data = await api<Record<string, unknown>>('/me/settings', { method: 'PUT', body: patch });
  const me = useApp.getState().me;
  if (me) useApp.getState().set({ me: { ...me, settings: data } });
}

export async function savePrivacy(patch: Record<string, unknown>) {
  await api('/me/privacy', { method: 'PATCH', body: patch });
  await refreshMe();
}

/** Radio list inside a settings group. */
export function RadioList<T extends string | number>({ value, options, onChange, name }: { value: T; options: { value: T; label: string; sub?: string }[]; onChange: (v: T) => void; name: string }) {
  return (
    <div role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <button key={String(o.value)} role="radio" aria-checked={o.value === value} className="setting" onClick={() => onChange(o.value)}>
          <span className={`radio${o.value === value ? ' on' : ''}`} aria-hidden>
            {o.value === value && <Check size={13} />}
          </span>
          <span className="txt">
            <div>{o.label}</div>
            {o.sub && <div className="sub">{o.sub}</div>}
          </span>
        </button>
      ))}
    </div>
  );
}

export const AUDIENCE_LABEL: Record<string, string> = {
  everyone: 'Jeder',
  contacts: 'Meine Kontakte',
  contacts_except: 'Meine Kontakte, außer …',
  nobody: 'Niemand',
  only_share_with: 'Nur teilen mit …',
  same_as_last_seen: 'Wie „Zuletzt online“',
};

export function relTime(iso: string | null | undefined) {
  if (!iso) return '–';
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff < 60_000) return 'gerade eben';
  if (diff < 3600_000) return `vor ${Math.round(diff / 60_000)} Min.`;
  if (diff < 86400_000) return `heute, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
  return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
