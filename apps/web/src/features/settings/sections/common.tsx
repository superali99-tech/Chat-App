import type { ReactNode } from 'react';
import { api, errorText } from '../../../lib/api';
import { toast, useApp } from '../../../lib/store';
import type { Me } from '../../../lib/types';

/** Synced client settings (stored server-side, pushed to all devices). Shallow merge. */
export async function saveSettings(patch: Record<string, unknown>) {
  const me = useApp.getState().me;
  if (me) useApp.getState().set({ me: { ...me, settings: { ...me.settings, ...patch } } });
  try {
    const data = await api<Record<string, unknown>>('/me/settings', { method: 'PUT', body: patch });
    const cur = useApp.getState().me;
    if (cur) useApp.getState().set({ me: { ...cur, settings: data } });
  } catch (e) {
    toast(errorText(e), 'error');
    if (me) useApp.getState().set({ me });
  }
}

export async function savePrivacy(patch: Partial<Me['privacy']>) {
  const me = useApp.getState().me;
  if (me) useApp.getState().set({ me: { ...me, privacy: { ...me.privacy, ...patch } } });
  try {
    const next = await api<Me>('/me/privacy', { method: 'PATCH', body: patch });
    useApp.getState().set({ me: next });
  } catch (e) {
    toast(errorText(e), 'error');
    if (me) useApp.getState().set({ me });
  }
}

/** Segmented choice rendered as a list of radio rows. */
export function RadioList<T extends string | number>({ value, options, onChange, name }: { value: T; options: { value: T; label: ReactNode; sub?: ReactNode }[]; onChange: (v: T) => void; name: string }) {
  return (
    <div role="radiogroup" aria-label={name}>
      {options.map((o) => (
        <label key={String(o.value)} className="setting radio-row">
          <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
          <span className="txt">
            <div>{o.label}</div>
            {o.sub && <div className="sub">{o.sub}</div>}
          </span>
        </label>
      ))}
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="setting-note">{children}</p>;
}
