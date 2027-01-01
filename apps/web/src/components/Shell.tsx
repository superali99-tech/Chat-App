import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ErrorBoundary } from './ErrorBoundary';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { CircleDashed, Leaf, MessageSquareText, Phone, Sparkles, Users, WifiOff, Lock, Wrench, Shield } from 'lucide-react';
import { useApp, useChats } from '../lib/store';
import { Avatar, Spinner } from './ui';
import { useT } from '../i18n';
import ChatList from '../features/chats/ChatList';
import ChatView from '../features/chats/ChatView';
import { CallLayer } from '../features/calls/CallLayer';
import { updateAppBadge } from '../lib/notify';
import { useUpdate } from '../lib/update';
import { PlusUpsellHost } from '../features/plus/Plus';
import { AiAccessHost } from '../features/ai/AiAccess';
import { EffectLayer } from './EffectLayer';
import { StartSheets } from './StartSheets';
import { featureOn } from '../lib/features';
import { AnnouncementBanner } from './Announcements';
import { useNewsDot } from '../lib/news';

// the screens' code is loaded in the background after the start (see preloadScreens), so opening them doesn't wait
const screens = {
  status: () => import('../features/status/StatusTab'),
  channel: () => import('../features/channels/ChannelView'),
  communities: () => import('../features/communities/CommunitiesTab'),
  community: () => import('../features/communities/CommunityView'),
  calls: () => import('../features/calls/CallsTab'),
  ai: () => import('../features/ai/AiTab'),
  aiChat: () => import('../features/ai/AiChat'),
  settings: () => import('../features/settings/SettingsTab'),
  settingsPage: () => import('../features/settings/SettingsPage'),
  join: () => import('../features/chats/JoinPage'),
};
const StatusList = lazy(screens.status);
const ChannelView = lazy(screens.channel);
const CommunitiesList = lazy(screens.communities);
const CommunityView = lazy(screens.community);
const CallsList = lazy(screens.calls);
const AiList = lazy(screens.ai);
const AiChat = lazy(screens.aiChat);
const SettingsList = lazy(screens.settings);
const SettingsPage = lazy(screens.settingsPage);
const AdminApp = lazy(() => import('../features/admin/AdminApp'));
const BusinessApp = lazy(() => import('../features/business/BusinessApp'));
const JoinPage = lazy(screens.join);

function preloadScreens() {
  for (const load of Object.values(screens)) void load().catch(() => {});
}

interface Tab {
  key: string;
  path: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  dot?: boolean;
}

const STAFF = ['support', 'moderator', 'admin', 'superadmin'];

function Fallback() {
  return (
    <div className="center" style={{ flex: 1, height: '100%' }}>
      <Spinner late />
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
  useEffect(() => {
    const id = setTimeout(preloadScreens, 1200);
    return () => clearTimeout(id);
  }, []);

  const news = useNewsDot();
  // the phone's bottom bar: these and "Du"
  const mainTabs: Tab[] = [
    { key: 'chats', path: '/chats', label: t('Chats'), icon: <MessageSquareText size={24} />, badge: unreadChats },
    ...(featureOn('status', config) || featureOn('channels', config) ? [{ key: 'status', path: '/status', label: t('Aktuelles'), icon: <CircleDashed size={24} />, dot: news }] : []),
    ...(featureOn('communities', config) ? [{ key: 'communities', path: '/communities', label: t('Communitys'), icon: <Users size={24} /> }] : []),
    { key: 'calls', path: '/calls', label: t('Anrufe'), icon: <Phone size={23} /> },
  ];
  // the sidebar on large screens has room for the rest; on phones, Server is under Communitys and the assistant on Chats
  const railTabs: Tab[] = [
    ...mainTabs,
    { key: 'servers', path: '/server', label: 'Server', icon: <Leaf size={23} /> },
    ...(featureOn('ai', config) ? [{ key: 'ai', path: '/ai', label: t('KI-Assistent'), icon: <Sparkles size={23} /> }] : []),
  ];
  const you = <Avatar name={me?.displayName || '?'} url={me?.avatarThumbUrl ?? me?.avatarUrl} id={me?.id} size={26} />;
  const isStaff = me && STAFF.includes(me.role);

  // a new version is shown as a card on Home and in the settings (UpdateCard), not as an announcement
  const update = useUpdate();

  return (
    <div className={`shell${hasMain ? ' has-main' : ''}`}>
      <nav className="nav-rail" aria-label="Hauptnavigation">
        {railTabs.map((x) => (
          <button key={x.key} className={`nav-btn${tab === x.key ? ' active' : ''}`} title={x.label} aria-label={x.label} onClick={() => nav(x.path)}>
            {x.icon}
            {x.badge ? <span className="badge">{x.badge}</span> : x.dot && <span className="badge dot" role="img" aria-label="Neu" />}
          </button>
        ))}
        <div className="spacer" />
        {isStaff && (
          <button className={`nav-btn${tab === 'admin' ? ' active' : ''}`} title="Administration" aria-label="Administration" onClick={() => nav('/admin')}>
            <Shield size={22} />
          </button>
        )}
        <button className={`nav-btn you${tab === 'settings' ? ' active' : ''}`} title={t('Du')} aria-label={`${t('Du')} – ${t('Einstellungen')}`} onClick={() => nav('/settings')}>
          {you}
        </button>
      </nav>

      <section className="list-pane" aria-label="Liste">
        <AnnouncementBanner skipUpdates={!!update} />
        {maintenance && (
          <div className="banner">
            <Wrench size={16} /> {maintenance.message || 'Wartungsarbeiten – einige Funktionen sind vorübergehend nicht verfügbar.'}
          </div>
        )}
        <ConnectionNotice />
        <ErrorBoundary resetKey={loc.pathname}>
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
        </ErrorBoundary>
      </section>

      <main className="main-pane">
        <ErrorBoundary resetKey={loc.pathname}>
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
        </ErrorBoundary>
      </main>

      <nav className="bottom-nav" aria-label="Navigation">
        {[...mainTabs, { key: 'settings', path: '/settings', label: t('Du'), icon: you, badge: 0, dot: !!update }].map((x) => {
          const active = (tab === 'ai' ? 'chats' : tab === 'admin' || tab === 'business' ? 'settings' : tab) === x.key;
          return (
            <button key={x.key} className={active ? 'active' : ''} onClick={() => nav(x.path)} aria-label={x.label} aria-current={active ? 'page' : undefined}>
              <span className="pill">
                {x.icon}
                {x.badge ? <span className="badge">{x.badge}</span> : x.dot && <span className="badge dot" role="img" aria-label="Neu" />}
              </span>
              <span className="label">{x.label}</span>
            </button>
          );
        })}
      </nav>
      <ErrorBoundary variant="overlay">
        <CallLayer />
      </ErrorBoundary>
      <ErrorBoundary variant="overlay" resetKey={loc.pathname}>
        <PlusUpsellHost />
        <AiAccessHost />
        <EffectLayer />
        <StartSheets />
      </ErrorBoundary>
    </div>
  );
}

/**
 * Shown under the header only when the connection has been gone for a moment, so short drops (coming back from the
 * background, switching networks) go unnoticed. A server that was asleep needs up to a minute to start.
 */
function ConnectionNotice() {
  const t = useT();
  const connected = useApp((s) => s.connected);
  const [since, setSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (connected) return setSince(null);
    setSince(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [connected]);
  if (connected || since === null || now - since < 2500) return null;
  const offline = !navigator.onLine;
  const slow = now - since > 9000;
  return (
    <div className={`conn-notice${offline ? ' offline' : ''}`} role="status">
      {offline ? <WifiOff size={16} /> : <span className="dots" aria-hidden="true"><i /><i /><i /></span>}
      <span>
        <b>{offline ? t('Kein Internet') : t('Verbinde …')}</b>{' '}
        {offline ? 'Nachrichten werden gesendet, sobald du wieder online bist.' : slow ? 'Der Server startet gerade – das kann bis zu einer Minute dauern.' : ''}
      </span>
    </div>
  );
}
