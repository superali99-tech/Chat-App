import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Accessibility,
  Bell,
  Briefcase,
  CloudUpload,
  Contact,
  Crown,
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
  Gift,
} from 'lucide-react';
import { useApp } from '../../lib/store';
import { listAccounts } from '../../lib/accounts';
import { logout, switchAccount } from '../../lib/session';
import { APP_VERSION } from '../../lib/config';
import { Avatar, confirmDialog } from '../../components/ui';
import { useT } from '../../i18n';
import { MyQrModal } from './sections/Profile';
import { PlusCrown, PlusPromo } from '../plus/Plus';
import { UpdateCard } from '../../components/UpdateCard';
import { usePlus } from '../../lib/plus';
import { useAdventDue, useAdventSeason } from '../../lib/advent';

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
  { key: 'subscriptions', title: 'Abos', sub: 'Verda Plus – Premium-Vorteile ansehen', icon: <Crown size={21} />, words: 'plus premium abo abonnement sticker farben krone' },
  { key: 'orders', title: 'Meine Bestellungen', sub: 'Bestellungen bei Unternehmen', icon: <ShoppingBag size={21} />, words: 'bestellung kauf einkauf warenkorb business' },
  { key: 'starred', title: 'Markierte Nachrichten', sub: 'Alle markierten Nachrichten', icon: <Star size={21} />, words: 'stern favoriten' },
  { key: 'broadcasts', title: 'Broadcast-Listen', sub: 'Eine Nachricht an mehrere Kontakte', icon: <Megaphone size={21} />, words: 'broadcast verteiler' },
  { key: 'contacts', title: 'Kontakte', sub: 'Adressbuch, Favoriten, Import', icon: <Contact size={21} />, words: 'kontakte adressbuch favoriten import' },
  { key: 'family', title: 'Familie und Jugendschutz', sub: 'Begleitete Konten', icon: <Users size={21} />, words: 'eltern kinder jugendschutz' },
  { key: 'inbox', title: 'Mitteilungen', sub: 'Hinweise vom Verda-Team', icon: <Inbox size={21} />, words: 'mitteilungen hinweise' },
  { key: 'help', title: 'Hilfe und Feedback', sub: 'Support kontaktieren, Fehler melden, Rechtliches', icon: <HelpCircle size={21} />, words: 'hilfe support fehler feedback datenschutz impressum version' },
];

/** Colour of each section's icon tile, as in phones' own settings. */
const TINT: Record<string, string> = {
  account: '#d97706',
  privacy: '#6366f1',
  security: '#059669',
  ai: '#a855f7',
  chats: '#16a34a',
  notifications: '#ef4444',
  storage: '#0284c7',
  backups: '#3b82f6',
  devices: '#0d9488',
  accessibility: '#8b5cf6',
  orders: '#ea580c',
  subscriptions: '#d97706',
  starred: '#ca8a04',
  broadcasts: '#ec4899',
  contacts: '#0891b2',
  family: '#f43f5e',
  inbox: '#64748b',
  help: '#0369a1',
  business: '#0f766e',
  admin: '#dc2626',
};
const tile = (key: string) => ({ '--tile': TINT[key] ?? 'var(--brand)', '--tile-fg': TINT[key] ? '#fff' : 'var(--on-brand)' }) as CSSProperties;

/** Related sections share a card; a section missing here goes into the last one. */
const GROUPS = [
  ['account', 'privacy', 'security', 'ai'],
  ['chats', 'notifications', 'storage', 'backups', 'devices', 'accessibility'],
  ['subscriptions', 'orders', 'starred', 'broadcasts', 'contacts', 'family'],
  ['inbox', 'help'],
];
const SECTION_GROUPS = GROUPS.map((_, i) =>
  SECTIONS.filter((s) => {
    const g = GROUPS.findIndex((keys) => keys.includes(s.key));
    return (g < 0 ? GROUPS.length - 1 : g) === i;
  }),
);

export default function SettingsTab() {
  const t = useT();
  const nav = useNavigate();
  const loc = useLocation();
  const me = useApp((s) => s.me);
  const userId = useApp((s) => s.userId);
  const [q, setQ] = useState('');
  const [qr, setQr] = useState(false);
  const active = loc.pathname.startsWith('/admin') ? 'admin' : loc.pathname.startsWith('/business') ? 'business' : (loc.pathname.split('/')[2] ?? '');
  const accounts = listAccounts();
  const plus = usePlus();
  const advent = useAdventSeason();
  const due = useAdventDue();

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
                <div style={{ fontSize: 18, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span className="ellipsis">{me?.displayName}</span>
                  {plus.active && <PlusCrown size={15} />}
                </div>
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

        {!q && (
          <>
            <UpdateCard place="settings" />
            <PlusPromo />
            {advent && (
              <div className="settings-group">
                <button className={`setting${loc.pathname === '/advent' ? ' active' : ''}`} onClick={() => nav('/advent')}>
                  <span className="ic" style={{ '--tile': 'linear-gradient(135deg, #e5384b, #9f1239)', '--tile-fg': '#fff' } as CSSProperties}>
                    <Gift size={21} />
                  </span>
                  <span className="txt">
                    <div>Adventskalender</div>
                    <div className="sub">{due ? `Türchen ${due} wartet auf dich 🎁` : 'Jeden Tag ein Türchen mit Sticker – manchmal mit Geschenk'}</div>
                  </span>
                </button>
              </div>
            )}
          </>
        )}

        {(q ? [list] : SECTION_GROUPS).map((sections, i) => (
          <div key={i} className="settings-group">
            {sections.filter((s) => s.key !== 'subscriptions' || !plus.hidden).map((s) => (
              <button key={s.key} className={`setting${active === s.key ? ' active' : ''}`} onClick={() => nav(`/settings/${s.key}`)}>
                <span className="ic" style={tile(s.key)}>
                  {s.icon}
                </span>
                <span className="txt">
                  <div>{t(s.title)}</div>
                  <div className="sub">{s.sub}</div>
                </span>
              </button>
            ))}
            {!sections.length && <p className="muted small" style={{ padding: '8px 18px' }}>Keine passende Einstellung gefunden.</p>}
          </div>
        ))}

        {!q && (
          <>
            <div className="settings-group">
              <button className={`setting${active === 'business' ? ' active' : ''}`} onClick={() => nav('/business')}>
                <span className="ic" style={tile('business')}>
                  <Briefcase size={21} />
                </span>
                <span className="txt">
                  <div>Verda Business</div>
                  <div className="sub">{me?.isBusiness ? 'Unternehmensprofil, Katalog, Schnellantworten, Statistiken' : 'Unternehmensprofil einrichten'}</div>
                </span>
              </button>
              {me && STAFF.includes(me.role) && (
                <button className={`setting${active === 'admin' ? ' active' : ''}`} onClick={() => nav('/admin')}>
                  <span className="ic" style={tile('admin')}>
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
                  <span className="ic" style={tile('add')}>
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
