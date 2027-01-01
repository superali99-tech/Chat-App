/** "Du": the profile and every setting in one list. */
import { useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Accessibility,
  ArrowLeft,
  Baby,
  Bell,
  Briefcase,
  ChevronDown,
  CircleDashed,
  CloudUpload,
  Contact,
  Gem,
  Globe,
  HardDrive,
  HelpCircle,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Megaphone,
  MessageSquareText,
  MonitorSmartphone,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { toast, useApp } from '../../lib/store';
import { listAccounts } from '../../lib/accounts';
import { logout, switchAccount } from '../../lib/session';
import { APP_VERSION } from '../../lib/config';
import { Avatar, Menu, confirmDialog, useMenu } from '../../components/ui';
import { useT } from '../../i18n';
import { MyQrModal } from './sections/Profile';
import { PlusCrown } from '../plus/Plus';
import { UpdateCard, WhatsNewSheet } from '../../components/UpdateCard';
import { RELEASE_NOTES, useUpdate } from '../../lib/update';
import { usePlus } from '../../lib/plus';

const STAFF = ['support', 'moderator', 'admin', 'superadmin'];

/** The settings in the order of the list. A new group (`gap`) starts below a thin line. */
export const SECTIONS: { key: string; title: string; sub: string; icon: ReactNode; words?: string; gap?: boolean }[] = [
  { key: 'subscriptions', title: 'Abos', sub: 'Premium-Vorteile ansehen', icon: <Gem />, words: 'plus premium abo abonnement sticker farben krone' },
  { key: 'devices', title: 'Verknüpfte Geräte', sub: 'Verda auf anderen Geräten verwenden', icon: <MonitorSmartphone />, words: 'gerät qr verknüpfen abmelden computer tablet browser' },
  { key: 'account', title: 'Konto', sub: 'Zwei-Schritt-Verifizierung, Passkeys, Nummer ändern', icon: <KeyRound />, words: 'pin passkey nummer löschen export daten' },
  { key: 'privacy', title: 'Datenschutz', sub: 'Blockierte Konten, zuletzt online, Lesebestätigungen', icon: <Lock />, words: 'online gelesen blockiert status gruppen anrufe profilbild selbstlöschend' },
  { key: 'security', title: 'Sicherheit', sub: 'App-Sperre, gesperrte Chats, Verschlüsselung', icon: <ShieldCheck />, words: 'biometrie fingerabdruck pin sperre verschlüsselung' },

  { key: 'chats', title: 'Chats', sub: 'Senden, Link-Vorschau, Schnellreaktionen', icon: <MessageSquareText />, words: 'enter eingabetaste hd reaktionen archivieren transkribieren', gap: true },
  { key: 'backups', title: 'Chat-Backup', sub: 'Chatverlauf sichern und wiederherstellen', icon: <CloudUpload />, words: 'backup sicherung wiederherstellen verlauf' },
  { key: 'design', title: 'Design', sub: 'Hell oder dunkel, App-Farbe, Hintergrund, Start-Animation', icon: <Palette />, words: 'theme dunkel hell hintergrund farbe feuerwerk widget animation' },
  { key: 'notifications', title: 'Benachrichtigungen', sub: 'Nachrichten-, Gruppen- und Anruftöne', icon: <Bell />, words: 'push ton vibration klingelton' },
  { key: 'storage', title: 'Speicher und Daten', sub: 'Speicher verwalten, autom. Download', icon: <HardDrive />, words: 'download wlan mobil speicher' },
  { key: 'family', title: 'Kontrolloptionen für Eltern', sub: 'Familie und begleitete Konten', icon: <Baby />, words: 'familie eltern kinder jugendschutz' },
  { key: 'accessibility', title: 'Bedienungshilfen', sub: 'Schriftgröße, Kontrast, Animationen', icon: <Accessibility />, words: 'schrift kontrast animation barrierefrei' },
  { key: 'language', title: 'App-Sprache', sub: 'Deutsch, English', icon: <Globe />, words: 'sprache language englisch' },
  { key: 'ai', title: 'KI-Assistent', sub: 'Einwilligung, Datenschutz, Verlauf', icon: <Sparkles />, words: 'ki ai claude' },

  { key: 'contacts', title: 'Kontakte', sub: 'Adressbuch, Favoriten, Import', icon: <Contact />, words: 'kontakte adressbuch favoriten import', gap: true },
  { key: 'broadcasts', title: 'Broadcast-Listen', sub: 'Eine Nachricht an mehrere Kontakte', icon: <Megaphone />, words: 'broadcast verteiler listen' },
  { key: 'starred', title: 'Markierte Nachrichten', sub: 'Alle Nachrichten mit Stern', icon: <Star />, words: 'stern favoriten' },
  { key: 'orders', title: 'Meine Bestellungen', sub: 'Bestellungen bei Unternehmen', icon: <ShoppingBag />, words: 'bestellung kauf einkauf warenkorb business' },
  { key: 'business', title: 'Verda Business', sub: 'Unternehmensprofil einrichten', icon: <Briefcase />, words: 'unternehmen firma katalog shop statistik schnellantworten' },

  { key: 'inbox', title: 'Mitteilungen', sub: 'Hinweise vom Verda-Team', icon: <Inbox />, words: 'mitteilungen hinweise', gap: true },
  { key: 'help', title: 'Hilfe und Feedback', sub: 'Hilfebereich, Kontakt, Nutzungsbedingungen', icon: <HelpCircle />, words: 'hilfe support fehler feedback datenschutz impressum version' },
  { key: 'invite', title: 'App empfehlen', sub: 'Freunde zu Verda einladen', icon: <UserPlus />, words: 'einladen teilen freunde empfehlen' },
  { key: 'updates', title: 'App-Updates', sub: 'Das ist neu', icon: <RefreshCw />, words: 'update version neuerungen neu' },
  { key: 'admin', title: 'Administration', sub: '', icon: <Shield />, words: 'admin verwaltung nutzer push firebase' },
];

/** Opens the phone's share sheet with an invitation to Verda (elsewhere it is copied). */
async function recommend() {
  try {
    const { text } = await api<{ text: string }>('/contacts/invite-text');
    if (navigator.share) await navigator.share({ text }).catch(() => {});
    else {
      await navigator.clipboard.writeText(text);
      toast('Einladung kopiert', 'success');
    }
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export default function SettingsTab() {
  const t = useT();
  const nav = useNavigate();
  const loc = useLocation();
  const me = useApp((s) => s.me);
  const userId = useApp((s) => s.userId);
  const [q, setQ] = useState<string | null>(null);
  const [qr, setQr] = useState(false);
  const [news, setNews] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const photoMenu = useMenu();
  const accountMenu = useMenu();
  const active = loc.pathname.startsWith('/admin') ? 'admin' : loc.pathname.startsWith('/business') ? 'business' : (loc.pathname.split('/')[2] ?? '');
  const accounts = listAccounts();
  const plus = usePlus();
  const update = useUpdate();
  const searching = q !== null;
  const name = me?.displayName || me?.username || 'Du';

  const list = useMemo(() => {
    const term = (q ?? '').trim().toLowerCase();
    return SECTIONS.filter((s) => {
      if (s.key === 'subscriptions' && plus.hidden) return false;
      if (s.key === 'admin' && !(me && STAFF.includes(me.role))) return false;
      return !term || `${s.title} ${s.sub} ${s.words ?? ''}`.toLowerCase().includes(term);
    });
  }, [q, plus.hidden, me]);

  const subOf = (s: (typeof SECTIONS)[number]) => {
    if (s.key === 'business' && me?.isBusiness) return 'Unternehmensprofil, Katalog, Schnellantworten, Statistiken';
    if (s.key === 'admin') return `Nutzer, Ankündigungen, Push & Anrufe · Rolle: ${me?.role}`;
    if (s.key === 'updates') return update ? `Version ${update.version} ist da` : `Version ${APP_VERSION} – das ist neu`;
    return s.sub;
  };
  const open = (key: string) => {
    if (key === 'invite') void recommend();
    else if (key === 'updates') setNews(true);
    else nav(key === 'business' || key === 'admin' ? `/${key}` : `/settings/${key}`);
  };

  const addAccount = () => window.dispatchEvent(new Event('verda:add-account'));
  const doLogout = async () => {
    if (!(await confirmDialog('Abmelden?', 'Der Chatverlauf auf diesem Gerät wird gelöscht. Erstelle vorher ein Backup oder verknüpfe ein anderes Gerät, wenn du ihn behalten möchtest.', { danger: true, confirmLabel: 'Abmelden' }))) return;
    if (userId) await logout(userId);
  };

  return (
    <>
      {searching ? (
        <div className="pane-header you-head solid">
          <button className="icon-btn" onClick={() => setQ(null)} aria-label={t('Zurück')}>
            <ArrowLeft size={22} />
          </button>
          <input className="you-search" autoFocus placeholder="Einstellungen durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Einstellungen durchsuchen" />
          {q && (
            <button className="icon-btn" onClick={() => setQ('')} aria-label="Suche leeren">
              <X size={20} />
            </button>
          )}
        </div>
      ) : (
        <div className={`pane-header you-head${scrolled ? ' solid' : ''}`}>
          <h1 className={scrolled ? 'on' : undefined}>{name}</h1>
          <button className="icon-btn" onClick={() => setQ('')} aria-label="Einstellungen durchsuchen" title="Suchen">
            <Search size={22} />
          </button>
          <button className="icon-btn" onClick={() => setQr(true)} aria-label="Mein QR-Code und Kontaktlink" title="Teilen">
            <Share2 size={21} />
          </button>
          <button className="icon-btn" onClick={() => nav('/settings/profile')} aria-label="Profil bearbeiten" title="Profil bearbeiten">
            <Pencil size={21} />
          </button>
        </div>
      )}
      <div className="pane-body scroll you-body" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 190)}>
        {!searching && (
          <>
            <div className="you-hero">
              <button className="you-about" onClick={() => nav('/settings/profile')}>
                <span>{me?.about || 'Im Moment …'}</span>
              </button>
              <div className="you-photo">
                <button onClick={() => nav('/settings/profile')} aria-label="Profil öffnen">
                  <Avatar name={name} url={me?.avatarUrl} id={me?.id} size={120} />
                </button>
                <button className="add" onClick={(e) => photoMenu.openAt(e.currentTarget, undefined)} aria-label="Status oder Profilbild hinzufügen">
                  <Plus size={21} strokeWidth={2.6} />
                </button>
              </div>
              <button className="you-name" onClick={(e) => accountMenu.openAt(e.currentTarget, undefined)} aria-label={`${name} – Konto wechseln`}>
                <span className="ellipsis">{name}</span>
                {plus.active && <PlusCrown size={16} />}
                <ChevronDown size={22} />
              </button>
              <div className="you-handle">{me?.username ? `@${me.username}` : me?.phone}</div>
            </div>
            <UpdateCard place="settings" />
          </>
        )}

        <div className="you-list">
          {list.map((s, i) => (
            <button key={s.key} className={`setting${active === s.key ? ' active' : ''}${s.gap && i > 0 && !q ? ' gap' : ''}`} onClick={() => open(s.key)}>
              <span className="ic">{s.icon}</span>
              <span className="txt">
                <div>{t(s.title)}</div>
                <div className="sub">{subOf(s)}</div>
              </span>
            </button>
          ))}
          {!list.length && <p className="muted small center" style={{ padding: '30px 18px' }}>Keine passende Einstellung gefunden.</p>}
        </div>

        {!searching && (
          <>
            <div className="you-list accounts">
              <div className="section-title">Konten</div>
              {accounts.map((a) => (
                <button key={a.userId} className="setting" disabled={a.userId === userId} onClick={() => void switchAccount(a.userId)}>
                  <span className="ic">
                    <Avatar name={a.displayName ?? a.phone} url={a.avatarUrl} id={a.userId} size={38} />
                  </span>
                  <span className="txt">
                    <div>{a.displayName ?? a.phone}</div>
                    <div className="sub">{a.userId === userId ? 'Aktives Konto' : [a.phone, 'wechseln'].filter(Boolean).join(' · ')}</div>
                  </span>
                </button>
              ))}
              {accounts.length < 5 && (
                <button className="setting" onClick={addAccount}>
                  <span className="ic">
                    <Plus />
                  </span>
                  <span className="txt">
                    <div>Konto hinzufügen</div>
                    <div className="sub">Mehrere Konten auf diesem Gerät verwenden</div>
                  </span>
                </button>
              )}
              <button className="setting danger" onClick={() => void doLogout()}>
                <span className="ic">
                  <LogOut />
                </span>
                <span className="txt">
                  <div>Abmelden</div>
                </span>
              </button>
            </div>
            <p className="tiny muted center" style={{ padding: '10px 0 24px' }}>
              Verda {APP_VERSION} · Ende-zu-Ende-verschlüsselt
            </p>
          </>
        )}
      </div>
      {photoMenu.menu && (
        <Menu
          x={photoMenu.menu.x}
          y={photoMenu.menu.y}
          flip={photoMenu.menu.flip}
          onClose={photoMenu.close}
          items={[
            { label: 'Status hinzufügen', icon: <CircleDashed size={18} />, onClick: () => nav('/status') },
            { label: 'Profilbild und Info ändern', icon: <UserRound size={18} />, onClick: () => nav('/settings/profile') },
          ]}
        />
      )}
      {accountMenu.menu && (
        <Menu
          x={accountMenu.menu.x}
          y={accountMenu.menu.y}
          flip={accountMenu.menu.flip}
          onClose={accountMenu.close}
          items={[
            ...accounts
              .filter((a) => a.userId !== userId)
              .map((a) => ({ label: `Zu ${a.displayName ?? a.phone} wechseln`, icon: <Avatar name={a.displayName ?? a.phone} url={a.avatarUrl} id={a.userId} size={22} />, onClick: () => void switchAccount(a.userId) })),
            { label: 'Konto hinzufügen', icon: <Plus size={18} />, onClick: addAccount, hidden: accounts.length >= 5 },
            { label: 'Profil bearbeiten', icon: <Pencil size={18} />, onClick: () => nav('/settings/profile') },
            'sep',
            { label: 'Abmelden', icon: <LogOut size={18} />, danger: true, onClick: () => void doLogout() },
          ]}
        />
      )}
      {qr && <MyQrModal onClose={() => setQr(false)} />}
      {news && (update ? <WhatsNewSheet version={update.version} notes={update.notes} update={update} onClose={() => setNews(false)} /> : <WhatsNewSheet version={APP_VERSION} notes={RELEASE_NOTES[APP_VERSION] ?? []} onClose={() => setNews(false)} />)}
    </>
  );
}
