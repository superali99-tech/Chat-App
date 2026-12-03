import { useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { refreshMe } from '../../lib/session';
import { useApp } from '../../lib/store';
import { Avatar, Spinner } from '../../components/ui';
import { useT } from '../../i18n';

export default function ProfileSetup() {
  const t = useT();
  const me = useApp((s) => s.me);
  const [name, setName] = useState(me?.displayName ?? '');
  const [about, setAbout] = useState(me?.about ?? 'Hallo! Ich nutze Verda.');
  const [username, setUsername] = useState(me?.username ?? '');
  const [birthYear, setBirthYear] = useState<string>(me?.birthYear ? String(me.birthYear) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const year = new Date().getFullYear();

  const uploadAvatar = async (f: File) => {
    const fd = new FormData();
    fd.append('file', f);
    try {
      await api('/me/avatar', { method: 'POST', form: fd });
      await refreshMe();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const by = Number(birthYear);
      await api('/me', {
        method: 'PATCH',
        body: {
          displayName: name.trim(),
          about,
          username: username.trim() ? username.trim().replace(/^@/, '') : undefined,
          birthYear: by >= 1900 && by <= year ? by : undefined,
          locale: navigator.language?.slice(0, 5),
        },
      });
      await refreshMe();
      useApp.getState().set({ phase: 'ready' });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <div className="auth-card">
        <h1>{t('Profil')}</h1>
        <p className="lead">Gib deinen Namen ein und füge optional ein Profilbild hinzu.</p>
        <div className="center" style={{ marginBottom: 18 }}>
          <div style={{ position: 'relative' }}>
            <Avatar name={name || '?'} url={me?.avatarUrl} id={me?.id} size={110} onClick={() => file.current?.click()} />
            <button className="icon-btn solid" style={{ position: 'absolute', right: 0, bottom: 0 }} onClick={() => file.current?.click()} aria-label="Profilbild wählen">
              <Camera size={18} />
            </button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && uploadAvatar(e.target.files[0])} />
          </div>
        </div>
        <div className="field">
          <label>{t('Name')}</label>
          <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label>{t('Info')}</label>
          <input className="input" value={about} maxLength={140} onChange={(e) => setAbout(e.target.value)} />
        </div>
        <div className="field">
          <label>{t('Benutzername')} (optional)</label>
          <input className="input" value={username} placeholder="@name" onChange={(e) => setUsername(e.target.value)} />
          <span className="hint">Andere können dich über deinen Benutzernamen finden, ohne deine Nummer zu kennen.</span>
        </div>
        {!me?.birthYear && (
          <div className="field">
            <label>Geburtsjahr</label>
            <input className="input" inputMode="numeric" placeholder="z. B. 1995" value={birthYear} onChange={(e) => setBirthYear(e.target.value.replace(/\D/g, '').slice(0, 4))} />
            <span className="hint">Nur für den Jugendschutz (z. B. KI-Funktionen erst ab 16). Wird nicht öffentlich angezeigt und kann nicht geändert werden.</span>
          </div>
        )}
        {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
        <button className="btn block" disabled={busy || !name.trim()} onClick={save}>
          {busy ? <Spinner size={18} /> : t('Weiter')}
        </button>
      </div>
    </div>
  );
}
