import { useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Accessibility,
  Bell,
  Briefcase,
  CloudUpload,
  Contact,
  HardDrive,
  HelpCircle,
  Inbox,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  Plus,
  QrCode,
  Search,
  Shield,
  ShoppingBag,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
} from 'lucide-react';
import { useApp } from '../../lib/store';
import { listAccounts } from '../../lib/accounts';
import { logout, switchAccount } from '../../lib/session';
import { APP_VERSION } from '../../lib/config';
import { Avatar, confirmDialog } from '../../components/ui';
import { useT } from '../../i18n';
import { MyQrModal } from './sections/Profile';

const STAFF = ['support', 'moderator', 'admin', 'superadmin'];

export const SECTIONS: { key: string; title: string; sub: string; icon: ReactNode; words?: string }[] = [
  { key: 'account', title: 'Konto', sub: 'Zwei-Schritt-Verifizierung, Passkeys, Nummer ändern', icon: <KeyRound size={21} />, words: 'pin passkey nummer löschen export daten' },
  { key: 'privacy', title: 'Datenschutz', sub: 'Zuletzt online, Profilbild, Lesebestätigungen, Blockiert', icon: <Lock size={21} />, words: 'online gelesen blockiert status gruppen anrufe' },
  { key: 'security', title: 'Sicherheit', sub: 'App-Sperre, gesperrte Chats, Verschlüsselung', icon: <ShieldCheck size={21} />, words: 'biometrie fingerabdruck pin sperre verschlüsselung' },
  { key: 'ai', title: 'KI-Assistent', sub: 'Einwilligung, Datenschutz, Verlauf', icon: <Sparkles size={21} />, words: 'ki ai claude' },
  { key: 'chats', title: 'Chats', sub: 'Design, Hintergrund, Sprache, Link-Vorschau', icon: <MessageSquare size={21} />, words: 'theme dunkel hell hintergrund sprache enter' },
  { key: 'notifications', title: 'Benachrichtigungen', sub: 'Nachrichten-, Gruppen- und Anruftöne', icon: <Bell size={21} />, words: 'push ton vibration' },
  { key: 'storage', title: 'Speicher und Daten', sub: 'Automatischer Download, Speicher verwalten', icon: <HardDrive size={21} />, words: 'download wlan mobil speicher' },
  { key: 'backups', title: 'Chat-Backup', sub: 'Verschlüsselte Sicherung und Wiederherstellung', icon: <CloudUpload size={21} />, words: 'backup sicherung wiederherstellen' },
  { key: 'devices', title: 'Verknüpfte Geräte', sub: 'Computer, Tablet und Browser verbinden', icon: <Laptop size={21} />, words: 'gerät qr verknüpfen abmelden' },
  { key: 'accessibility', title: 'Bedienungshilfen', sub: 'Schriftgröße, Kontrast, Animationen', icon: <Accessibility size={21} />, words: 'schrift kontrast animation barrierefrei' },
  { key: 'orders', title: 'Meine Bestellungen', sub: 'Bestellungen bei Unternehmen', icon: <ShoppingBag size={21} />, words: 'bestellung kauf einkauf warenkorb business' },
  { key: 'starred', title: 'Markierte Nachrichten', sub: 'Alle markierten Nachrichten', icon: <Star size={21} />, words: 'stern favoriten' },
  { key: 'broadcasts', title: 'Broadcast-Listen', sub: 'Eine Nachricht an mehrere Kontakte', icon: <Megaphone size={21} />, words: 'broadcast verteiler' },
  { key: 'contacts', title: 'Kontakte', sub: 'Adressbuch, Favoriten, Import', icon: <Contact size={21} />, words: 'kontakte adressbuch favoriten import' },
  { key: 'family', title: 'Familie und Jugendschutz', sub: 'Begleitete Konten', icon: <Users size={21} />, words: 'eltern kinder jugendschutz' },
  { key: 'inbox', title: 'Mitteilungen', sub: 'Hinweise vom Verda-Team', icon: <Inbox size={21} />, words: 'mitteilungen hinweise' },
  { key: 'help', title: 'Hilfe und Feedback', sub: 'Support kontaktieren, Fehler melden, Rechtliches', icon: <HelpCircle size={21} />, words: 'hilfe support fehler feedback datenschutz impressum version' },
];

export default function SettingsTab() {
  const t = useT();
  const nav = useNavigate();
  const loc = useLocation();
  const me = useApp((s) => s.me);
  const userId = useApp((s) => s.userId);
  const [q, setQ] = useState('');
  const [qr, setQr] = useState(false);
  const active = loc.pathname.split('/')[2] ?? (loc.pathname.startsWith('/admin') ? 'admin' : loc.pathname.startsWith('/business') ? 'business' : '');
  const accounts = listAccounts();

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return SECTIONS;
    return SECTIONS.filter((s) => `${s.title} ${s.sub} ${s.words ?? ''}`.toLowerCase().includes(term));
  }, [q]);

  const doLogout = async () => {
    if (!(await confirmDialog('Abmelden?', 'Der Chatverlauf auf diesem Gerät wird gelöscht. Erstelle vorher ein Backup oder verknüpfe ein anderes Gerät, wenn du ihn behalten möchtest.', { danger: true, confirmLabel: 'Abmelden' }))) return;
    if (userId) await logout(userId);
  };

  return (
    <>
      <div className="pane-header">
        <h1>{t('Einstellungen')}</h1>
      </div>
      <div className="pane-body scroll">
        <div className="search">
          <Search size={17} />
          <input placeholder="Einstellungen durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Einstellungen durchsuchen" />
        </div>

        {!q && (
          <div className="settings-group">
            <div className={`setting profile-card${active === 'profile' ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => nav('/settings/profile')} onKeyDown={(e) => e.key === 'Enter' && nav('/settings/profile')}>
              <Avatar name={me?.displayName ?? '?'} url={me?.avatarThumbUrl ?? me?.avatarUrl} id={me?.id} size={62} />
              <span className="txt">
                <div style={{ fontSize: 18, fontWeight: 600 }}>{me?.displayName}</div>
                <div className="sub ellipsis">{me?.about || 'Info hinzufügen'}</div>
                {me?.username && <div className="sub">@{me.username}</div>}
              </span>
              <button
                className="icon-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setQr(true);
                }}
                aria-label="Mein QR-Code"
                title="Mein QR-Code"
              >
                <QrCode size={22} color="var(--brand)" />
              </button>
            </div>
          </div>
        )}

        <div className="settings-group">
          {list.map((s) => (
            <button key={s.key} className={`setting${active === s.key ? ' active' : ''}`} onClick={() => nav(`/settings/${s.key}`)}>
              <span className="ic">{s.icon}</span>
              <span className="txt">
                <div>{t(s.title)}</div>
                <div className="sub">{s.sub}</div>
              </span>
            </button>
          ))}
          {!list.length && <p className="muted small" style={{ padding: '8px 18px' }}>Keine passende Einstellung gefunden.</p>}
        </div>

        {!q && (
          <>
            <div className="settings-group">
              <button className={`setting${active === 'business' ? ' active' : ''}`} onClick={() => nav('/business')}>
                <span className="ic">
                  <Briefcase size={21} />
                </span>
                <span className="txt">
                  <div>Verda Business</div>
                  <div className="sub">{me?.isBusiness ? 'Unternehmensprofil, Katalog, Schnellantworten, Statistiken' : 'Unternehmensprofil einrichten'}</div>
                </span>
              </button>
              {me && STAFF.includes(me.role) && (
                <button className={`setting${active === 'admin' ? ' active' : ''}`} onClick={() => nav('/admin')}>
                  <span className="ic">
                    <Shield size={21} />
                  </span>
                  <span className="txt">
                    <div>Administration</div>
                    <div className="sub">Rolle: {me.role}</div>
                  </span>
                </button>
              )}
            </div>

            <div className="settings-group">
              <div className="section-title">Konten</div>
              {accounts.map((a) => (
                <button key={a.userId} className="setting" disabled={a.userId === userId} onClick={() => void switchAccount(a.userId)}>
                  <Avatar name={a.displayName ?? a.phone} url={a.avatarUrl} id={a.userId} size={36} />
                  <span className="txt">
                    <div>{a.displayName ?? a.phone}</div>
                    <div className="sub">{a.userId === userId ? 'Aktives Konto' : `${a.phone} · wechseln`}</div>
                  </span>
                </button>
              ))}
              {accounts.length < 5 && (
                <button className="setting" onClick={() => window.dispatchEvent(new Event('verda:add-account'))}>
                  <span className="ic">
                    <Plus size={21} />
                  </span>
                  <span className="txt">
                    <div>Konto hinzufügen</div>
                    <div className="sub">Mehrere Nummern auf diesem Gerät verwenden</div>
                  </span>
                </button>
              )}
              <button className="setting danger" onClick={() => void doLogout()}>
                <span className="ic">
                  <LogOut size={21} />
                </span>
                <span className="txt">
                  <div>Abmelden</div>
                </span>
              </button>
            </div>
            <p className="tiny muted center" style={{ padding: '6px 0 24px' }}>
              Verda {APP_VERSION} · Ende-zu-Ende-verschlüsselt
            </p>
          </>
        )}
      </div>
      {qr && <MyQrModal onClose={() => setQr(false)} />}
    </>
  );
}
