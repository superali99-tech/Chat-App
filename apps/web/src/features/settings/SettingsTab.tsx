/** Settings list (left pane). Also used as list pane for /admin and /business. */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Archive,
  Bell,
  Briefcase,
  Database,
  HardDrive,
  HelpCircle,
  Inbox,
  KeyRound,
  Laptop,
  Lock,
  MessageCircle,
  Megaphone,
  QrCode,
  Search,
  Shield,
  ShieldCheck,
  Star,
  UserPlus,
  Users,
  Baby,
  Accessibility,
  Info,
  X,
} from 'lucide-react';
import { useApp } from '../../lib/store';
import { api } from '../../lib/api';
import { on } from '../../lib/bus';
import { listAccounts } from '../../lib/accounts';
import { switchAccount } from '../../lib/session';
import { Avatar, Modal, QR } from '../../components/ui';

export const SECTIONS: { key: string; title: string; sub: string; icon: React.ReactNode; keywords?: string }[] = [
  { key: 'account', title: 'Konto', sub: 'Telefonnummer, Bestätigung in zwei Schritten, Passkeys, Konto löschen', icon: <KeyRound size={20} />, keywords: 'nummer pin passkey löschen export daten' },
  { key: 'privacy', title: 'Datenschutz', sub: 'Zuletzt online, Lesebestätigungen, blockierte Kontakte, App-Sperre, KI', icon: <Lock size={20} />, keywords: 'online lesebestätigung blockiert sperre ki ai status profilbild' },
  { key: 'security', title: 'Sicherheit', sub: 'Ende-zu-Ende-Verschlüsselung, Sicherheitsbenachrichtigungen', icon: <ShieldCheck size={20} />, keywords: 'verschlüsselung sicherheitsnummer' },
  { key: 'chats', title: 'Chats', sub: 'Design, Hintergründe, Schriftgröße, Sprache', icon: <MessageCircle size={20} />, keywords: 'theme dunkel hell wallpaper sprache schrift enter' },
  { key: 'notifications', title: 'Benachrichtigungen', sub: 'Nachrichten-, Gruppen- und Anruftöne', icon: <Bell size={20} />, keywords: 'push ton vibration' },
  { key: 'storage', title: 'Speicher und Daten', sub: 'Netzwerknutzung, automatischer Download', icon: <HardDrive size={20} />, keywords: 'download medien speicher' },
  { key: 'backups', title: 'Chat-Backup', sub: 'Verschlüsseltes Backup und Wiederherstellung', icon: <Database size={20} />, keywords: 'sicherung wiederherstellen' },
  { key: 'devices', title: 'Verknüpfte Geräte', sub: 'Computer, Tablets und Browser', icon: <Laptop size={20} />, keywords: 'qr gerät abmelden' },
  { key: 'starred', title: 'Markierte Nachrichten', sub: 'Wichtige Nachrichten wiederfinden', icon: <Star size={20} /> },
  { key: 'broadcasts', title: 'Broadcast-Listen', sub: 'Eine Nachricht an viele Kontakte', icon: <Megaphone size={20} /> },
  { key: 'contacts', title: 'Kontakte', sub: 'Adressbuch, Import, blockierte Kontakte', icon: <Users size={20} /> },
  { key: 'inbox', title: 'Mitteilungen', sub: 'Hinweise von Verda und deinem Konto', icon: <Inbox size={20} /> },
  { key: 'accessibility', title: 'Bedienungshilfen', sub: 'Animationen, Kontrast, Schriftgröße', icon: <Accessibility size={20} /> },
  { key: 'guardian', title: 'Elternkontrolle', sub: 'Einschränkungen für Konten von Kindern', icon: <Baby size={20} /> },
  { key: 'help', title: 'Hilfe', sub: 'Hilfe-Center, Support kontaktieren, Fehler melden', icon: <HelpCircle size={20} />, keywords: 'support ticket fehler feedback' },
  { key: 'about', title: 'Über Verda', sub: 'Version, Lizenzen, Datenschutzerklärungen', icon: <Info size={20} /> },
];

const STAFF = ['support', 'moderator', 'admin', 'superadmin'];

export default function SettingsTab() {
  const nav = useNavigate();
  const loc = useLocation();
  const me = useApp((s) => s.me);
  const [query, setQuery] = useState('');
  const [qr, setQr] = useState(false);
  const [unread, setUnread] = useState(0);
  const active = loc.pathname.split('/')[2];
  const accounts = listAccounts();

  useEffect(() => {
    const load = () =>
      api<{ readAt: string | null }[]>('/notifications')
        .then((l) => setUnread(l.filter((n) => !n.readAt).length))
        .catch(() => {});
    void load();
    return on('notifications:changed', () => void load());
  }, []);

  const q = query.trim().toLowerCase();
  const shown = SECTIONS.filter((s) => !q || `${s.title} ${s.sub} ${s.keywords ?? ''}`.toLowerCase().includes(q));

  return (
    <>
      <div className="pane-header">
        <h1>Einstellungen</h1>
      </div>
      <div className="search">
        <Search size={17} />
        <input placeholder="Einstellungen durchsuchen" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setQuery('')} aria-label="Suche leeren">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="pane-body scroll">
        {!q && (
          <button className={`list-item${active === 'profile' ? ' active' : ''}`} style={{ padding: '14px 16px' }} onClick={() => nav('/settings/profile')}>
            <Avatar name={me?.displayName ?? '?'} url={me?.avatarThumbUrl ?? me?.avatarUrl} id={me?.id} size={62} />
            <div className="body">
              <div className="line1">
                <span className="name" style={{ fontSize: '1.1em' }}>{me?.displayName}</span>
              </div>
              <div className="line2">
                <span className="preview">{me?.about || me?.phone}</span>
              </div>
            </div>
            <span
              className="icon-btn brand"
              role="button"
              aria-label="Mein QR-Code"
              onClick={(e) => {
                e.stopPropagation();
                setQr(true);
              }}
            >
              <QrCode size={22} />
            </span>
          </button>
        )}
        <div className="settings-group">
          {shown.map((s) => (
            <button key={s.key} className={`setting${active === s.key ? ' active' : ''}`} onClick={() => nav(`/settings/${s.key}`)} style={active === s.key ? { background: 'var(--bg-active)' } : undefined}>
              <span className="ic">{s.icon}</span>
              <span className="txt">
                <div>
                  {s.title} {s.key === 'inbox' && unread > 0 && <span className="badge" style={{ marginLeft: 6 }}>{unread}</span>}
                </div>
                <div className="sub">{s.sub}</div>
              </span>
            </button>
          ))}
        </div>
        {!q && (
          <div className="settings-group">
            <button className={`setting${loc.pathname.startsWith('/business') ? ' active' : ''}`} onClick={() => nav('/business')}>
              <span className="ic">
                <Briefcase size={20} />
              </span>
              <span className="txt">
                <div>Verda Business</div>
                <div className="sub">{me?.isBusiness ? 'Unternehmensprofil, Katalog, Bestellungen, Statistiken' : 'Unternehmensprofil einrichten'}</div>
              </span>
            </button>
            {me && STAFF.includes(me.role) && (
              <button className={`setting${loc.pathname.startsWith('/admin') ? ' active' : ''}`} onClick={() => nav('/admin')}>
                <span className="ic">
                  <Shield size={20} />
                </span>
                <span className="txt">
                  <div>Administration</div>
                  <div className="sub">Dashboard, Meldungen, Nutzer, Wartung</div>
                </span>
              </button>
            )}
          </div>
        )}
        {!q && (
          <div className="settings-group">
            <div className="section-title" style={{ padding: '8px 16px 2px' }}>Konten</div>
            {accounts
              .filter((a) => a.userId !== me?.id)
              .map((a) => (
                <button key={a.userId} className="setting" onClick={() => void switchAccount(a.userId)}>
                  <Avatar name={a.displayName ?? a.phone} url={a.avatarUrl} id={a.userId} size={34} />
                  <span className="txt">
                    <div>{a.displayName ?? a.phone}</div>
                    <div className="sub">Zu diesem Konto wechseln</div>
                  </span>
                </button>
              ))}
            <button className="setting" onClick={() => window.dispatchEvent(new Event('verda:add-account'))}>
              <span className="ic">
                <UserPlus size={20} />
              </span>
              <span className="txt">Konto hinzufügen</span>
            </button>
          </div>
        )}
        <p className="tiny muted center" style={{ padding: 16, gap: 6 }}>
          <Archive size={12} /> Verda · Ende-zu-Ende-verschlüsselt
        </p>
      </div>
      {qr && me && (
        <Modal title="Mein QR-Code" onClose={() => setQr(false)}>
          <div className="col" style={{ alignItems: 'center', gap: 10 }}>
            <Avatar name={me.displayName ?? ''} url={me.avatarThumbUrl ?? me.avatarUrl} id={me.id} size={64} />
            <b>{me.displayName}</b>
            <QR value={me.contactLink} />
            <p className="small muted" style={{ textAlign: 'center' }}>
              Wer diesen Code mit Verda scannt, kann dich als Kontakt hinzufügen und sieht deine Telefonnummer.
            </p>
            <button className="btn secondary" onClick={() => nav('/settings/profile')}>
              Code verwalten
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
