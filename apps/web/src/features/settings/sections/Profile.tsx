import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AtSign, Camera, Copy, Crown, Info, Phone, QrCode, RefreshCw, ScanLine, Share2, Trash2, User } from 'lucide-react';
import { api, errorText } from '../../../lib/api';
import { refreshMe } from '../../../lib/session';
import { toast, useApp } from '../../../lib/store';
import { Avatar, Menu, Modal, QR, Spinner, confirmDialog, promptDialog, useMenu } from '../../../components/ui';
import { QrScanner } from '../../../components/QrScanner';
import { ImageEditor } from '../../media/ImageEditor';
import { Note } from './common';
import { PlusCrown } from '../../plus/Plus';
import { BadgeModal } from '../../plus/Looks';

const ABOUT_PRESETS = ['Verfügbar', 'Beschäftigt', 'In der Schule', 'Bei der Arbeit', 'Im Kino', 'Akku fast leer', 'Kann gerade nicht reden', 'Schlafe', 'Nur dringende Anrufe', 'Hallo! Ich nutze Verda.'];

export function MyQrModal({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me);
  const nav = useNavigate();
  const [mode, setMode] = useState<'code' | 'scan'>('code');
  const link = me?.contactLink ?? '';

  const share = async () => {
    const text = `Schreib mir auf Verda: ${link}`;
    if (navigator.share) await navigator.share({ title: 'Verda', text, url: link }).catch(() => {});
    else {
      await navigator.clipboard.writeText(link);
      toast('Link kopiert', 'success');
    }
  };
  const reset = async () => {
    if (!(await confirmDialog('QR-Code zurücksetzen?', 'Dein bisheriger QR-Code und Kontaktlink funktionieren danach nicht mehr.', { confirmLabel: 'Zurücksetzen', danger: true }))) return;
    try {
      await api('/me/contact-token/reset', { method: 'POST' });
      await refreshMe();
      toast('Neuer QR-Code erstellt', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const onScan = (text: string) => {
    const m = text.match(/\/(u|join|community|c|call)\/([A-Za-z0-9_-]+)/);
    if (m) {
      onClose();
      nav(`/${m[1]}/${m[2]}`);
      return;
    }
    if (text.startsWith('verda-link:')) {
      onClose();
      nav('/settings/devices?scan=1');
      return;
    }
    toast('Kein Verda-QR-Code', 'error');
  };

  if (mode === 'scan') return <QrScanner onClose={() => setMode('code')} onResult={onScan} hint="Scanne den QR-Code eines Kontakts, einer Gruppe oder eines Anruflinks." />;
  return (
    <Modal title="Mein QR-Code" onClose={onClose}>
      <div className="col" style={{ alignItems: 'center', gap: 14 }}>
        <Avatar name={me?.displayName ?? '?'} url={me?.avatarUrl} id={me?.id} size={64} />
        <div style={{ fontWeight: 600, fontSize: 17 }}>{me?.displayName}</div>
        <div className="qr-frame">{link ? <QR value={link} size={230} /> : <Spinner late />}</div>
        <p className="small muted center" style={{ margin: 0, maxWidth: 320 }}>
          Wer diesen Code scannt, kann dich als Kontakt hinzufügen und dir schreiben – ohne deine Telefonnummer zu kennen.
        </p>
        <div className="btn-grid">
          <button className="btn secondary small" onClick={() => void share()}>
            <Share2 size={16} /> Teilen
          </button>
          <button className="btn secondary small" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link kopiert', 'success'))}>
            <Copy size={16} /> Link kopieren
          </button>
          <button className="btn secondary small" onClick={() => setMode('scan')}>
            <ScanLine size={16} /> Code scannen
          </button>
          <button className="btn secondary small" onClick={() => void reset()}>
            <RefreshCw size={16} /> Zurücksetzen
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function ProfileSection() {
  const plusActive = useApp((s) => !!s.me?.plus?.active);
  const me = useApp((s) => s.me);
  const nav = useNavigate();
  const [name, setName] = useState(me?.displayName ?? '');
  const [about, setAbout] = useState(me?.about ?? '');
  const [username, setUsername] = useState(me?.username ?? '');
  const [userState, setUserState] = useState<'idle' | 'checking' | 'ok' | 'taken' | 'invalid'>('idle');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [qr, setQr] = useState(false);
  const [view, setView] = useState(false);
  const [badgeOpen, setBadgeOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const menu = useMenu();

  useEffect(() => {
    setName(me?.displayName ?? '');
    setAbout(me?.about ?? '');
    setUsername(me?.username ?? '');
  }, [me?.displayName, me?.about, me?.username]);

  useEffect(() => {
    const u = username.trim().replace(/^@/, '');
    if (!u || u === me?.username) return setUserState('idle');
    if (!/^[a-zA-Z][a-zA-Z0-9_.]{2,29}$/.test(u)) return setUserState('invalid');
    setUserState('checking');
    const h = setTimeout(() => {
      api<{ available: boolean }>('/me/username-available', { query: { username: u } })
        .then((r) => setUserState(r.available ? 'ok' : 'taken'))
        .catch(() => setUserState('idle'));
    }, 350);
    return () => clearTimeout(h);
  }, [username, me?.username]);

  const dirty = name.trim() !== (me?.displayName ?? '') || about !== (me?.about ?? '') || username.trim().replace(/^@/, '') !== (me?.username ?? '');

  const save = async () => {
    setBusy(true);
    try {
      const u = username.trim().replace(/^@/, '');
      const next = await api('/me', {
        method: 'PATCH',
        body: { displayName: name.trim(), about, ...(u !== (me?.username ?? '') ? { username: u || null } : {}) },
      });
      useApp.getState().set({ me: next });
      toast('Profil gespeichert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const uploadAvatar = async (blob: Blob) => {
    setEdit(null);
    setUploading(true);
    const fd = new FormData();
    fd.append('file', blob, 'avatar.jpg');
    try {
      await api('/me/avatar', { method: 'POST', form: fd });
      await refreshMe();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setUploading(false);
    }
  };
  const removeAvatar = async () => {
    if (!(await confirmDialog('Profilbild entfernen?', undefined, { danger: true, confirmLabel: 'Entfernen' }))) return;
    await api('/me/avatar', { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    await refreshMe();
  };
  const pickAbout = async () => {
    const v = await promptDialog('Info', { initial: about, placeholder: 'Was gibt es Neues?', confirmLabel: 'Übernehmen' });
    if (v !== null) setAbout(v.slice(0, 140));
  };

  if (!me) return null;
  return (
    <div className="settings-page">
      <div className="profile-hero">
        <button className="avatar-edit big" onClick={(e) => menu.openAt(e.currentTarget, undefined)} aria-label="Profilbild ändern">
          <Avatar name={me.displayName ?? '?'} url={me.avatarUrl} id={me.id} size={132} />
          <span className="cam">{uploading ? <Spinner size={18} /> : <Camera size={20} />}</span>
        </button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setEdit(f);
          }}
        />
        {plusActive && (
          <div className="col" style={{ alignItems: 'center', gap: 6, marginTop: 12 }}>
            <span className="tag plus-tag" style={{ padding: '4px 11px', fontSize: 12.5 }}>
              <Crown size={13} strokeWidth={2.5} /> Verda Plus
            </span>
            <span className="tiny muted">Deine Kontakte sehen dein Symbol neben deinem Namen.</span>
            <button className="btn small secondary" onClick={() => setBadgeOpen(true)}>
              <PlusCrown size={16} badge={me.settings?.plusBadge as string | undefined} /> Symbol ändern
            </button>
            {badgeOpen && <BadgeModal onClose={() => setBadgeOpen(false)} />}
          </div>
        )}
      </div>

      <div className="settings-group form-group">
        <label className="field">
          <span className="field-label">
            <User size={16} /> Name
          </span>
          <input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <span className="tiny muted">Dieser Name ist für deine Kontakte sichtbar. Noch {60 - name.length} Zeichen.</span>
        </label>
        <label className="field">
          <span className="field-label">
            <Info size={16} /> Info
          </span>
          <div className="row">
            <input className="input" maxLength={140} value={about} onChange={(e) => setAbout(e.target.value)} style={{ flex: 1 }} />
            <button className="btn secondary small" onClick={() => void pickAbout()} type="button">
              Bearbeiten
            </button>
          </div>
          <div className="chips">
            {ABOUT_PRESETS.map((p) => (
              <button key={p} type="button" className={`chip${about === p ? ' on' : ''}`} onClick={() => setAbout(p)}>
                {p}
              </button>
            ))}
          </div>
        </label>
        <label className="field">
          <span className="field-label">
            <AtSign size={16} /> Benutzername
          </span>
          <input className="input" maxLength={31} placeholder="z. B. anna.berlin" value={username} onChange={(e) => setUsername(e.target.value.replace(/\s/g, ''))} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          <span className={`tiny ${userState === 'taken' || userState === 'invalid' ? 'error-text' : 'muted'}`}>
            {userState === 'checking' && 'Prüfe Verfügbarkeit …'}
            {userState === 'ok' && '✓ Verfügbar'}
            {userState === 'taken' && 'Bereits vergeben'}
            {userState === 'invalid' && '3–30 Zeichen, beginnt mit einem Buchstaben; erlaubt sind Buchstaben, Ziffern, _ und .'}
            {userState === 'idle' && 'Andere können dich über deinen Benutzernamen finden, ohne deine Nummer zu kennen. Leer lassen zum Entfernen.'}
          </span>
        </label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" disabled={!dirty || busy || !name.trim() || userState === 'taken' || userState === 'invalid' || userState === 'checking'} onClick={() => void save()}>
            {busy && <Spinner size={16} />} Speichern
          </button>
        </div>
      </div>

      <div className="settings-group">
        <button className="setting" onClick={() => nav('/settings/account#phone')}>
          <span className="ic">
            <Phone size={20} />
          </span>
          <span className="txt">
            <div>Telefonnummer</div>
            <div className="sub">{me.phone}</div>
          </span>
        </button>
        <button className="setting" onClick={() => setQr(true)}>
          <span className="ic">
            <QrCode size={20} />
          </span>
          <span className="txt">
            <div>Mein QR-Code und Kontaktlink</div>
            <div className="sub ellipsis">{me.contactLink}</div>
          </span>
        </button>
      </div>
      <Note>Profilbild, Info und „Zuletzt online“ sind entsprechend deiner Datenschutzeinstellungen sichtbar.</Note>

      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            { label: 'Foto auswählen', icon: <Camera size={18} />, onClick: () => file.current?.click() },
            ...(me.avatarUrl ? [{ label: 'Foto ansehen', icon: <User size={18} />, onClick: () => setView(true) }, { label: 'Foto entfernen', icon: <Trash2 size={18} />, danger: true, onClick: () => void removeAvatar() }] : []),
          ]}
        />
      )}
      {edit && <ImageEditor file={edit} onCancel={() => setEdit(null)} onDone={(b) => void uploadAvatar(b)} />}
      {qr && <MyQrModal onClose={() => setQr(false)} />}
      {view && me.avatarUrl && (
        <Modal title={me.displayName ?? ''} onClose={() => setView(false)}>
          <img src={me.avatarUrl} alt="" style={{ width: '100%', borderRadius: 12 }} />
        </Modal>
      )}
    </div>
  );
}
