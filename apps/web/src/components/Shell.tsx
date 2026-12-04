import { lazy, Suspense, useEffect, useMemo, type ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { CircleDashed, Download, MessageCircle, Phone, RefreshCw, Settings, Sparkles, Users, WifiOff, Lock, Wrench, Shield } from 'lucide-react';
import { useApp, useChats } from '../lib/store';
import { Avatar, Spinner } from './ui';
import { useT } from '../i18n';
import ChatList from '../features/chats/ChatList';
import ChatView from '../features/chats/ChatView';
import { CallLayer } from '../features/calls/CallLayer';
import { updateAppBadge } from '../lib/notify';
import { APP_VERSION, isNativeApp } from '../lib/config';
import { featureOn } from '../lib/features';
import { AnnouncementBanner } from './Announcements';

function newerVersion(a: string, b: string) {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

async function reloadForUpdate() {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  await reg?.update().catch(() => {});
  if (reg?.waiting) reg.waiting.postMessage('skip-waiting');
  setTimeout(() => location.reload(), 300);
}

const StatusList = lazy(() => import('../features/status/StatusTab'));
const ChannelView = lazy(() => import('../features/channels/ChannelView'));
const CommunitiesList = lazy(() => import('../features/communities/CommunitiesTab'));
const CommunityView = lazy(() => import('../features/communities/CommunityView'));
const CallsList = lazy(() => import('../features/calls/CallsTab'));
const AiList = lazy(() => import('../features/ai/AiTab'));
const AiChat = lazy(() => import('../features/ai/AiChat'));
const SettingsList = lazy(() => import('../features/settings/SettingsTab'));
const SettingsPage = lazy(() => import('../features/settings/SettingsPage'));
const AdminApp = lazy(() => import('../features/admin/AdminApp'));
const BusinessApp = lazy(() => import('../features/business/BusinessApp'));
const JoinPage = lazy(() => import('../features/chats/JoinPage'));

const STAFF = ['support', 'moderator', 'admin', 'superadmin'];

function Fallback() {
  return (
    <div className="center" style={{ flex: 1, height: '100%' }}>
      <Spinner />
    </div>
  );
}

function Welcome({ kind }: { kind?: string }) {
  const t = useT();
  const texts: Record<string, [string, string]> = {
    chats: ['Verda für alle deine Geräte', 'Sende und empfange Nachrichten auf Telefon, Tablet, Computer und im Browser – alles synchron und Ende-zu-Ende-verschlüsselt.'],
    status: ['Aktuelles', 'Status-Updates deiner Kontakte und Kanäle, denen du folgst. Status verschwinden nach 24 Stunden.'],
    communities: ['Communitys', 'Bringe zusammengehörige Gruppen unter einem Dach zusammen – mit Ankündigungen für alle Mitglieder.'],
    calls: ['Anrufe', 'Sprach- und Videoanrufe mit bis zu 32 Personen – Ende-zu-Ende-verschlüsselt.'],
    ai: ['KI-Assistent', 'Stelle Fragen, lass Texte schreiben oder übersetzen. Deine Chats bleiben privat: Inhalte werden nur übermittelt, wenn du sie bewusst freigibst.'],
    settings: ['Einstellungen', 'Profil, Datenschutz, Sicherheit, Benachrichtigungen und mehr.'],
  };
  const [title, text] = texts[kind ?? 'chats'] ?? texts.chats;
  return (
    <div className="welcome">
      <img src="/logo.svg" alt="" />
      <h2>{t(title)}</h2>
      <p style={{ maxWidth: 460, lineHeight: 1.55 }}>{t(text)}</p>
      <div className="lock-note">
        <Lock size={14} /> {t('Ende-zu-Ende-verschlüsselt')}
      </div>
    </div>
  );
}

export default function Shell() {
  const t = useT();
  const loc = useLocation();
  const nav = useNavigate();
  const me = useApp((s) => s.me);
  const connected = useApp((s) => s.connected);
  const syncing = useApp((s) => s.syncing);
  const maintenance = useApp((s) => s.maintenance);
  const config = useApp((s) => s.config);
  const chats = useChats((s) => s.chats);
  const seg = loc.pathname.split('/')[1] || 'chats';
  const tab = seg === 'chats' || seg === '' ? 'chats' : seg === 'channels' ? 'status' : seg;
  const hasMain = /^\/(chats|channels|communities|ai|settings|admin|business|join|community|c|u|call)\/.+/.test(loc.pathname) || loc.pathname.startsWith('/admin') || loc.pathname.startsWith('/business');
  const unreadChats = useMemo(
    () => Object.values(chats).filter((c) => !c.me.archived && (c.unread > 0 || c.me.markedUnread) && !(c.me.mutedUntil && Date.parse(c.me.mutedUntil) > Date.now())).length,
    [chats],
  );
  useEffect(() => updateAppBadge(), [chats]);

  const tabs: { key: string; path: string; label: string; icon: ReactNode; badge?: number }[] = [
    { key: 'chats', path: '/', label: t('Chats'), icon: <MessageCircle size={22} />, badge: unreadChats },
    ...(featureOn('status', config) || featureOn('channels', config) ? [{ key: 'status', path: '/status', label: t('Aktuelles'), icon: <CircleDashed size={22} /> }] : []),
    ...(featureOn('communities', config) ? [{ key: 'communities', path: '/communities', label: t('Communitys'), icon: <Users size={22} /> }] : []),
    { key: 'calls', path: '/calls', label: t('Anrufe'), icon: <Phone size={22} /> },
    ...(featureOn('ai', config) ? [{ key: 'ai', path: '/ai', label: t('KI-Assistent'), icon: <Sparkles size={22} /> }] : []),
  ];
  const isStaff = me && STAFF.includes(me.role);

  const updateAvailable = !!config?.latestVersion && newerVersion(config.latestVersion, APP_VERSION);
  // reloading doesn't update an installed app: it gets the download from the update announcement instead
  const nativeApp = isNativeApp();
  const updateUrl = nativeApp ? config?.announcements?.find((a) => a.kind === 'update' && a.url)?.url : undefined;

  return (
    <div className={`shell${hasMain ? ' has-main' : ''}`}>
      <nav className="nav-rail" aria-label="Hauptnavigation">
        {tabs.map((x) => (
          <button key={x.key} className={`nav-btn${tab === x.key ? ' active' : ''}`} title={x.label} aria-label={x.label} onClick={() => nav(x.path)}>
            {x.icon}
            {!!x.badge && <span className="badge">{x.badge}</span>}
          </button>
        ))}
        <div className="spacer" />
        {isStaff && (
          <button className={`nav-btn${tab === 'admin' ? ' active' : ''}`} title="Administration" aria-label="Administration" onClick={() => nav('/admin')}>
            <Shield size={22} />
          </button>
        )}
        <button className={`nav-btn${tab === 'settings' ? ' active' : ''}`} title={t('Einstellungen')} aria-label={t('Einstellungen')} onClick={() => nav('/settings')}>
          <Settings size={22} />
        </button>
        <button className="nav-btn" onClick={() => nav('/settings/profile')} title={t('Profil')} aria-label={t('Profil')}>
          <Avatar name={me?.displayName ?? '?'} url={me?.avatarThumbUrl ?? me?.avatarUrl} id={me?.id} size={32} />
        </button>
      </nav>

      <section className="list-pane" aria-label="Liste">
        {updateAvailable && !nativeApp && (
          <button className="banner info" style={{ width: '100%', border: 0, cursor: 'pointer' }} onClick={() => void reloadForUpdate()}>
            <RefreshCw size={16} /> Neue Version {config!.latestVersion} verfügbar – tippen zum Aktualisieren
          </button>
        )}
        {updateAvailable && updateUrl && (
          <a className="banner info" href={updateUrl} target="_blank" rel="noreferrer">
            <Download size={16} /> Neue Version {config!.latestVersion} verfügbar – tippen zum Herunterladen
          </a>
        )}
        {/* in the apps an update announcement without a download link stays visible with its text */}
        <AnnouncementBanner skipUpdates={updateAvailable && (!nativeApp || !!updateUrl)} />
        {maintenance && (
          <div className="banner">
            <Wrench size={16} /> {maintenance.message || 'Wartungsarbeiten – einige Funktionen sind vorübergehend nicht verfügbar.'}
          </div>
        )}
        {!connected && (
          <div className="banner error">
            <WifiOff size={16} /> {navigator.onLine ? t('Verbinde …') : t('Keine Verbindung')} – Nachrichten werden gesendet, sobald du wieder online bist.
          </div>
        )}
        {connected && syncing && (
          <div className="banner info">
            <Spinner size={14} /> {t('Synchronisiere …')}
          </div>
        )}
        <Suspense fallback={<Fallback />}>
          <Routes>
            <Route path="/status/*" element={<StatusList />} />
            <Route path="/channels/*" element={<StatusList />} />
            <Route path="/communities/*" element={<CommunitiesList />} />
            <Route path="/calls/*" element={<CallsList />} />
            <Route path="/ai/*" element={<AiList />} />
            <Route path="/settings/*" element={<SettingsList />} />
            <Route path="/admin/*" element={<SettingsList />} />
            <Route path="/business/*" element={<SettingsList />} />
            <Route path="*" element={<ChatList />} />
          </Routes>
        </Suspense>
      </section>

      <main className="main-pane">
        <Suspense fallback={<Fallback />}>
          <Routes>
            <Route path="/chats/:chatId" element={<ChatView />} />
            <Route path="/channels/:channelId" element={<ChannelView />} />
            <Route path="/communities/:communityId" element={<CommunityView />} />
            <Route path="/ai/:convId" element={<AiChat />} />
            <Route path="/settings/:section/*" element={<SettingsPage />} />
            <Route path="/admin/*" element={<AdminApp />} />
            <Route path="/business/*" element={<BusinessApp />} />
            <Route path="/join/:code" element={<JoinPage kind="group" />} />
            <Route path="/community/:code" element={<JoinPage kind="community" />} />
            <Route path="/c/i/:code" element={<JoinPage kind="channel-invite" />} />
            <Route path="/c/:code" element={<JoinPage kind="channel" />} />
            <Route path="/u/:code" element={<JoinPage kind="contact" />} />
            <Route path="/call/:code" element={<JoinPage kind="call" />} />
            <Route path="/status/*" element={<Welcome kind="status" />} />
            <Route path="/channels" element={<Welcome kind="status" />} />
            <Route path="/communities" element={<Welcome kind="communities" />} />
            <Route path="/calls/*" element={<Welcome kind="calls" />} />
            <Route path="/ai" element={<Welcome kind="ai" />} />
            <Route path="/settings" element={<Welcome kind="settings" />} />
            <Route path="*" element={<Welcome />} />
          </Routes>
        </Suspense>
      </main>

      <nav className="bottom-nav" aria-label="Navigation">
        {[...tabs, { key: 'settings', path: '/settings', label: t('Einstellungen'), icon: <Settings size={22} />, badge: undefined }].map((x) => (
          <button key={x.key} className={tab === x.key ? 'active' : ''} onClick={() => nav(x.path)} aria-label={x.label} aria-current={tab === x.key ? 'page' : undefined}>
            {x.icon}
            <span>{x.key === 'ai' ? t('KI') : x.label}</span>
            {!!x.badge && <span className="badge">{x.badge}</span>}
          </button>
        ))}
      </nav>
      <CallLayer />
    </div>
  );
}
