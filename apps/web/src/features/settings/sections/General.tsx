import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Archive,
  Bell,
  BellRing,
  CloudUpload,
  Contrast,
  FileText,
  LayoutGrid,
  HardDrive,
  Image as ImageIcon,
  CalendarClock,
  Keyboard,
  MessageCircle,
  Link2,
  Mic,
  Moon,
  Music,
  Palette,
  PhoneCall,
  PhoneIncoming,
  Play,
  ShieldCheck,
  SmilePlus,
  Smartphone,
  Sparkles,
  Trash2,
  PartyPopper,
  Type,
  Users,
  Video,
  Wallpaper,
  Wifi,
  Zap,
} from 'lucide-react';
import { api, errorText } from '../../../lib/api';
import { AI_NOTICE, aiStatus, setAiConsent, type AiStatus, lastAiStatus } from '../../../lib/ai';
import { setChatState } from '../../../lib/chatActions';
import { clearMediaForChat, storageUsage } from '../../../lib/db';
import { chatTitle, fileSize } from '../../../lib/format';
import { defaultNotificationSettings, notificationSettings, type NotificationSettings } from '../../../lib/notify';
import { disablePush, enablePush, pushSupported, type PushResult } from '../../../lib/push';
import type { NativePushState } from '../../../lib/nativePush';
import { PREMIUM_TONES, playMessageTone, type ToneName } from '../../../lib/sound';
import { accentName, bubblesName, openPlusUpsell, useAccent, useBubbles, usePlus, useQuickReactions } from '../../../lib/plus';
import { BubblesModal } from '../../plus/Looks';
import { AiAccessRows } from '../../ai/AiAccess';
import { PlannedModal } from '../../chats/SendOptions';
import { usePlanned } from '../../../lib/schedule';
import { isNativeApp } from '../../../lib/config';
import { AccentModal, PlusCrown, ReactionsModal } from '../../plus/Plus';
import { toast, useApp, useChats, useUi } from '../../../lib/store';
import { emit } from '../../../lib/bus';
import { LANGUAGES } from '../../../i18n';
import { Modal, SettingRow, Spinner, Toggle, confirmDialog, SkeletonList } from '../../../components/ui';
import { WallpaperPicker } from '../../chats/ChatInfo';
import { Note, RadioList, saveSettings } from './common';

/* ───────────── KI-Assistent ───────────── */

export function AiSection() {
  const nav = useNavigate();
  const me = useApp((s) => s.me);
  const [s, setS] = useState<AiStatus | null>(lastAiStatus);
  const [notice, setNotice] = useState(false);
  const load = useCallback(() => {
    aiStatus(true)
      .then(setS)
      .catch((e) => toast(errorText(e), 'error'));
  }, []);
  useEffect(load, [load]);

  const toggleConsent = async (on: boolean) => {
    if (on) return setNotice(true);
    if (!(await confirmDialog('Einwilligung widerrufen?', 'Der KI-Assistent und KI-Funktionen in Chats (Zusammenfassen, Übersetzen, Antwortvorschläge) sind dann deaktiviert, bis du erneut zustimmst.', { confirmLabel: 'Widerrufen', danger: true }))) return;
    await setAiConsent(false).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const clearAll = async () => {
    if (!(await confirmDialog('Alle KI-Unterhaltungen löschen?', 'Alle Verläufe werden auf dem Server und allen Geräten dauerhaft gelöscht.', { danger: true, confirmLabel: 'Alle löschen' }))) return;
    await api('/ai/conversations', { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    emit('ai:conversations');
    toast('KI-Verlauf gelöscht', 'success');
  };

  if (!s) return <SkeletonList rows={3} />;
  return (
    <div className="settings-page">
      {!s.available && !s.access && (
        <div className="banner" style={{ margin: 12, borderRadius: 10 }}>
          <span>
            Der KI-Assistent startet, sobald er auf dem Verda-Server eingerichtet ist. Du selbst musst nichts tun.
          </span>
        </div>
      )}
      {s.available && s.blockedReason && <div className="banner error" style={{ margin: 12, borderRadius: 10 }}>{s.blockedReason}</div>}
      <AiAccessRows status={s} onChange={load} />
      <div className="settings-group">
        <SettingRow icon={<ShieldCheck size={20} />} title="Einwilligung zur KI-Nutzung" sub={s.consent ? `Erteilt am ${new Date(s.consent.at).toLocaleString('de-DE')}` : 'Nicht erteilt – KI-Funktionen sind deaktiviert'} right={<Toggle on={!!s.consent} onChange={(v) => void toggleConsent(v)} label="Einwilligung" />} />
        <SettingRow icon={<FileText size={20} />} title="Datenschutzhinweise zum KI-Assistenten" sub={`Version ${s.privacyVersion}`} onClick={() => setNotice(true)} />
        <SettingRow
          icon={<Sparkles size={20} />}
          title="KI-Funktionen in Chats anzeigen"
          sub="Schaltflächen zum Zusammenfassen, Übersetzen und für Antwortvorschläge. Inhalte werden nur übermittelt, wenn du sie antippst."
          right={<Toggle on={me?.settings?.aiInChats !== false} onChange={(v) => void saveSettings({ aiInChats: v })} label="KI-Funktionen in Chats" />}
        />
      </div>
      <div className="settings-group">
        <div className="section-title">Details</div>
        <SettingRow title="Anbieter" sub={s.provider} />
        <SettingRow title="Modell" sub={s.model} />
        <SettingRow title="Websuche" sub={s.webSearch ? 'Aktiviert – Suchanfragen werden an den Anbieter übermittelt' : 'Deaktiviert'} />
        <SettingRow title="Nutzung heute" sub={s.access === 'own' ? `${s.usedToday} Anfragen mit deinem Schlüssel` : `${s.usedToday} von ${s.dailyLimit} Anfragen`} />
        <SettingRow icon={<Trash2 size={20} />} title="Alle KI-Unterhaltungen löschen" danger onClick={() => void clearAll()} />
        <SettingRow icon={<Sparkles size={20} />} title="Zum KI-Assistenten" onClick={() => nav('/ai')} />
      </div>
      <Note>
        Der KI-Assistent ist ein getrennter Dienst mit eigenen Datenschutzregeln. Private, Ende-zu-Ende-verschlüsselte Chats werden niemals automatisch übermittelt – nur Inhalte, die du ausdrücklich an die KI sendest oder freigibst.
      </Note>
      {notice && (
        <Modal
          title="Datenschutz beim KI-Assistenten"
          onClose={() => setNotice(false)}
          footer={
            !s.consent ? (
              <button
                className="btn"
                onClick={async () => {
                  await setAiConsent(true).catch((e) => toast(errorText(e), 'error'));
                  setNotice(false);
                  load();
                }}
              >
                Zustimmen
              </button>
            ) : undefined
          }
        >
          <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55, marginTop: 0 }}>{AI_NOTICE}</p>
        </Modal>
      )}
    </div>
  );
}

/* ───────────── Design ───────────── */

export function DesignSection() {
  const me = useApp((s) => s.me);
  const ui = useUi();
  const [wp, setWp] = useState(false);
  const [colors, setColors] = useState(false);
  const plus = usePlus();
  const accent = useAccent();
  const bubbles = useBubbles();
  const [bubblesOpen, setBubblesOpen] = useState(false);
  if (!me) return null;
  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="setting">
          <span className="ic">
            <Moon size={20} />
          </span>
          <span className="txt">
            <div>App-Design</div>
            <div className="segmented" role="radiogroup" aria-label="App-Design">
              {(
                [
                  ['system', 'System'],
                  ['light', 'Hell'],
                  ['dark', 'Dunkel'],
                ] as const
              ).map(([v, l]) => (
                <button key={v} role="radio" aria-checked={ui.theme === v} className={ui.theme === v ? 'on' : ''} onClick={() => ui.set({ theme: v })}>
                  {l}
                </button>
              ))}
            </div>
          </span>
        </div>
        {plus.offered && (
          <SettingRow
            icon={<Palette size={20} />}
            title={
              <span className="row" style={{ gap: 6 }}>
                App-Farbe {plus.offered && !plus.active && <PlusCrown size={13} />}
              </span>
            }
            sub={accentName(accent)}
            onClick={() => setColors(true)}
          />
        )}
        {plus.offered && (
          <SettingRow
            icon={<MessageCircle size={20} />}
            title={
              <span className="row" style={{ gap: 6 }}>
                Sprechblasen {!plus.active && <PlusCrown size={13} />}
              </span>
            }
            sub={bubblesName(bubbles)}
            onClick={() => setBubblesOpen(true)}
          />
        )}
        <SettingRow icon={<Wallpaper size={20} />} title="Standard-Chathintergrund" sub={me.settings?.wallpaper ? 'Eigene Auswahl' : 'Standard'} onClick={() => setWp(true)} />
        <SettingRow
          icon={<PartyPopper size={20} />}
          title="Start-Animation"
          sub={ui.reduceMotion ? 'Aus, weil „Animationen reduzieren“ eingeschaltet ist' : 'Feuerwerk, wenn du Verda öffnest'}
          right={<Toggle on={ui.startAnimation && !ui.reduceMotion} disabled={ui.reduceMotion} onChange={(v) => ui.set({ startAnimation: v })} label="Start-Animation" />}
        />
        {isNativeApp() && (
          <SettingRow
            icon={<LayoutGrid size={20} />}
            title="Widget für den Startbildschirm"
            sub="Neue Nachrichten und Anrufe auf einen Blick"
            onClick={async () => {
              const { pinWidget } = await import('../../../lib/widget');
              if ((await pinWidget()) === 'requested') toast('Bestätige jetzt „Hinzufügen“ – das Widget erscheint auf deinem Startbildschirm.');
              else toast('Halte eine freie Stelle auf dem Startbildschirm gedrückt, tippe auf „Widgets“ und wähle „Verda“.');
            }}
          />
        )}
      </div>
      {wp && (
        <Modal title="Standard-Chathintergrund" onClose={() => setWp(false)}>
          <WallpaperPicker value={me.settings?.wallpaper ?? null} onChange={(v) => void saveSettings({ wallpaper: v })} />
        </Modal>
      )}
      {colors && <AccentModal onClose={() => setColors(false)} />}
      {bubblesOpen && <BubblesModal onClose={() => setBubblesOpen(false)} />}
    </div>
  );
}

/* ───────────── App-Sprache ───────────── */

export function LanguageSection() {
  const ui = useUi();
  const setLanguage = async (code: 'de' | 'en') => {
    ui.set({ lang: code });
    await api('/me', { method: 'PATCH', body: { locale: code } })
      .then((next) => useApp.getState().set({ me: next }))
      .catch(() => {});
  };
  return (
    <div className="settings-page">
      <div className="settings-group">
        <RadioList name="lang" value={ui.lang} options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))} onChange={(v) => void setLanguage(v as 'de' | 'en')} />
      </div>
      <Note>Die Sprache gilt für Verda auf diesem Gerät.</Note>
    </div>
  );
}

/* ───────────── Chats ───────────── */

export function ChatsSection() {
  const me = useApp((s) => s.me);
  const ui = useUi();
  const nav = useNavigate();
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const planned = usePlanned((s) => s.items);
  const [plannedOpen, setPlannedOpen] = useState(false);
  const chats = useChats((s) => s.chats);
  const plus = usePlus();
  const reactions = useQuickReactions();

  const archiveAll = async () => {
    const list = Object.values(chats).filter((c) => !c.me.archived && !c.me.locked);
    if (!(await confirmDialog('Alle Chats archivieren?', `${list.length} Chats werden archiviert. Neue Nachrichten holen sie nicht zurück in die Chatliste.`, { confirmLabel: 'Archivieren' }))) return;
    for (const c of list) await setChatState(c.id, { archived: true }).catch(() => {});
    toast('Alle Chats archiviert', 'success');
  };

  if (!me) return null;
  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="section-title">Schreiben und senden</div>
        {plus.offered && (
          <SettingRow
            icon={<SmilePlus size={20} />}
            title={
              <span className="row" style={{ gap: 6 }}>
                Schnellreaktionen {!plus.active && <PlusCrown size={13} />}
              </span>
            }
            sub={reactions.join(' ')}
            onClick={() => (plus.active ? setReactionsOpen(true) : openPlusUpsell('reactions'))}
          />
        )}
        {(plus.active || planned.length > 0) && (
          <SettingRow icon={<CalendarClock size={20} />} title="Geplante Nachrichten" sub={planned.length ? `${planned.length} ${planned.length === 1 ? 'Nachricht wartet' : 'Nachrichten warten'}` : 'Halte beim Schreiben den Senden-Knopf gedrückt'} onClick={() => setPlannedOpen(true)} />
        )}
        <SettingRow icon={<Keyboard size={20} />} title="Eingabetaste sendet" sub="Mit der Eingabetaste senden, Umschalt+Eingabe für neue Zeile" right={<Toggle on={ui.enterToSend} onChange={(v) => ui.set({ enterToSend: v })} label="Eingabetaste sendet" />} />
        <SettingRow
          icon={<Link2 size={20} />}
          title="Link-Vorschau"
          sub="Vorschau für Links in deinen Nachrichten erstellen. Die Vorschau wird über den Server abgerufen; der Link selbst bleibt verschlüsselt."
          right={<Toggle on={me.settings?.linkPreviews !== false} onChange={(v) => void saveSettings({ linkPreviews: v })} label="Link-Vorschau" />}
        />
        <SettingRow
          icon={<Mic size={20} />}
          title="Sprachnachrichten transkribieren"
          sub="Beim Aufnehmen mit der Spracherkennung des Browsers bzw. Betriebssystems. Je nach Browser kann diese einen Online-Dienst des Herstellers nutzen."
          right={<Toggle on={!!me.settings?.voiceTranscripts} onChange={(v) => void saveSettings({ voiceTranscripts: v })} label="Transkription" />}
        />
        <SettingRow
          icon={<ImageIcon size={20} />}
          title="Fotos und Videos in HD senden"
          sub="Standardmäßig höhere Qualität senden (größere Dateien)"
          right={<Toggle on={me.settings?.mediaQuality === 'hd'} onChange={(v) => void saveSettings({ mediaQuality: v ? 'hd' : 'standard' })} label="HD" />}
        />
      </div>

      <div className="settings-group">
        <div className="section-title">Chatverlauf</div>
        <SettingRow icon={<CloudUpload size={20} />} title="Chat-Backup" sub="Verschlüsselte Sicherung und Wiederherstellung" onClick={() => nav('/settings/backups')} />
        <SettingRow icon={<Archive size={20} />} title="Alle Chats archivieren" onClick={() => void archiveAll()} />
      </div>

      {reactionsOpen && <ReactionsModal onClose={() => setReactionsOpen(false)} />}
      {plannedOpen && <PlannedModal items={planned} chatNames onClose={() => setPlannedOpen(false)} />}
    </div>
  );
}

/* ───────────── Benachrichtigungen ───────────── */

/** what Verda can do while the Android app is closed (Firebase from the server, see lib/nativePush.ts) */
const CLOSED_APP: Record<NativePushState, string> = {
  active: 'Aktiv – Nachrichten und Anrufe kommen auch an, wenn Verda geschlossen ist',
  not_configured: 'Noch nicht eingerichtet – ein Admin richtet es unter Du → Administration → „Push & Anrufe“ ein',
  unavailable: 'Auf diesem Handy nicht möglich (es fehlen die Google-Dienste)',
  pending: 'Wird geprüft …',
};

/** Android app: the system's notification permission, a test, pushes while closed and the call screen. */
function AppNotificationsGroup() {
  const [perm, setPerm] = useState<'granted' | 'denied' | 'prompt' | null>(null);
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<NativePushState>('pending');
  const [fullScreen, setFullScreen] = useState<boolean | null>(null);
  useEffect(() => {
    void import('../../../lib/native').then((n) => n.notificationPermission()).then(setPerm);
    let off = () => {};
    void import('../../../lib/nativePush').then((p) => {
      setPush(p.useNativePush.getState().state);
      off = p.useNativePush.subscribe((st) => setPush(st.state));
      void p.syncNativePush();
      void p.fullScreenAllowed().then(setFullScreen);
    });
    // back from the system settings: ask again
    const again = () => {
      if (document.visibilityState === 'visible') void import('../../../lib/nativePush').then((p) => p.fullScreenAllowed()).then(setFullScreen);
    };
    document.addEventListener('visibilitychange', again);
    return () => {
      off();
      document.removeEventListener('visibilitychange', again);
    };
  }, []);
  const allowFullScreen = () => void import('../../../lib/nativePush').then((p) => p.openFullScreenSettings());
  const allow = async () => {
    setBusy(true);
    const p = await (await import('../../../lib/native')).requestNotificationPermission();
    setBusy(false);
    setPerm(p);
    if (p === 'granted') toast('Benachrichtigungen sind aktiviert', 'success');
  };
  const test = async () => {
    const { showSystemNotice } = await import('../../../lib/systemNotice');
    await showSystemNotice({ title: 'Verda', body: 'So sehen Benachrichtigungen von Verda aus.', tag: 'test', url: '/settings/notifications', channel: 'messages' });
    toast('Test-Benachrichtigung gesendet');
  };
  return (
    <div className="settings-group">
      <div className="section-title">Benachrichtigungen (dieses Gerät)</div>
      <SettingRow
        icon={<BellRing size={20} />}
        title={'Benach\u00adrichtigungen erlauben'}
        sub={perm === 'granted' ? 'Aktiv – für Nachrichten und Anrufe' : perm === 'denied' ? 'Blockiert – in den Android-Einstellungen erlauben' : 'Nicht erlaubt'}
        right={
          perm === 'granted' ? (
            <span className="tag brand">Aktiv</span>
          ) : perm === 'prompt' ? (
            <button className="btn small" disabled={busy} onClick={() => void allow()}>
              {busy ? <Spinner size={14} /> : 'Erlauben'}
            </button>
          ) : undefined
        }
      />
      {perm === 'granted' && <SettingRow icon={<Bell size={20} />} title="Test-Benachrichtigung anzeigen" onClick={() => void test()} />}
      {perm === 'denied' && <Note>Android fragt nicht noch einmal. Öffne Einstellungen → Apps → Verda → Benachrichtigungen und schalte sie dort ein.</Note>}
      <SettingRow
        icon={<BellRing size={20} />}
        title="Auch bei geschlossener App"
        sub={CLOSED_APP[push]}
        right={push === 'active' ? <span className="tag brand">Aktiv</span> : undefined}
      />
      <SettingRow
        icon={<PhoneIncoming size={20} />}
        title="Anruf-Bildschirm"
        sub={fullScreen === false ? 'Ausgeschaltet – Anrufe erscheinen nur als Banner. Tippe auf „Erlauben“ und schalte Verda ein.' : '„Anruf von …“ mit Annehmen und Ablehnen, auch auf dem Sperrbildschirm'}
        right={
          fullScreen === false ? (
            <button className="btn small" onClick={allowFullScreen}>
              Erlauben
            </button>
          ) : fullScreen ? (
            <span className="tag brand">Aktiv</span>
          ) : undefined
        }
      />
      {push !== 'active' && (
        <Note>Bis dahin meldet Verda neue Nachrichten und Anrufe, solange die App im Hintergrund läuft. Hat Android die App beendet, siehst du neue Nachrichten beim nächsten Öffnen.</Note>
      )}
    </div>
  );
}

const TONES: { value: ToneName; label: string }[] = [
  { value: 'verda', label: 'Verda' },
  { value: 'chime', label: 'Glocke' },
  { value: 'pop', label: 'Pop' },
  { value: 'soft', label: 'Sanft' },
  { value: 'crystal', label: 'Kristall' },
  { value: 'aurora', label: 'Aurora' },
  { value: 'harp', label: 'Harfe' },
  { value: 'bubble', label: 'Blubb' },
  { value: 'marimba', label: 'Marimba' },
  { value: 'drop', label: 'Tropfen' },
  { value: 'galaxy', label: 'Galaxie' },
  { value: 'arcade', label: 'Arcade' },
  { value: 'none', label: 'Kein Ton' },
];

export function NotificationsSection() {
  const me = useApp((s) => s.me);
  const config = useApp((s) => s.config);
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [busy, setBusy] = useState(false);
  const [tonePick, setTonePick] = useState<null | 'tone' | 'groupTone'>(null);
  const n: NotificationSettings = me ? notificationSettings() : defaultNotificationSettings;
  const set = (patch: Partial<NotificationSettings>) => void saveSettings({ notifications: { ...n, ...patch } });
  const native = !!(window as any).verdaNative?.registerPush;
  const pushConfigured = native || !!config?.vapidPublicKey;
  const plus = usePlus();
  const app = isNativeApp();

  const enable = async () => {
    setBusy(true);
    const r: PushResult = await enablePush(true);
    setBusy(false);
    if ('Notification' in window) setPerm(Notification.permission);
    const msg: Record<PushResult, string> = {
      granted: 'Push-Benachrichtigungen aktiviert',
      denied: 'Benachrichtigungen sind im Browser blockiert. Erlaube sie in den Website-Einstellungen.',
      unsupported: 'Dieser Browser unterstützt keine Push-Benachrichtigungen. Auf dem iPhone: Verda zum Home-Bildschirm hinzufügen.',
      not_configured: 'Der Server hat keine Push-Schlüssel (VAPID) konfiguriert.',
      error: 'Push-Benachrichtigungen konnten nicht aktiviert werden.',
    };
    toast(msg[r], r === 'granted' ? 'success' : 'error');
  };
  const test = async () => {
    await api('/push/test', { method: 'POST' })
      .then(() => toast('Test gesendet – die Benachrichtigung erscheint, wenn Verda im Hintergrund ist.'))
      .catch((e) => toast(errorText(e), 'error'));
  };

  if (!me) return null;
  return (
    <div className="settings-page">
      {app ? (
        <AppNotificationsGroup />
      ) : (
      <div className="settings-group">
        <div className="section-title">Push-Benachrichtigungen (dieses Gerät)</div>
        {!pushConfigured && <Note>Der Server hat keine Push-Zugangsdaten konfiguriert (VAPID-Schlüssel bzw. FCM/APNs). Benachrichtigungen erscheinen nur, solange Verda geöffnet ist.</Note>}
        {perm === 'unsupported' && !native ? (
          <Note>Dieser Browser unterstützt keine Benachrichtigungen. {pushSupported() ? '' : 'Auf iOS: Verda über „Teilen → Zum Home-Bildschirm“ installieren.'}</Note>
        ) : (
          <SettingRow
            icon={<BellRing size={20} />}
            title={'Benach\u00adrichtigungen erlauben'}
            sub={perm === 'granted' ? 'Aktiv' : perm === 'denied' ? 'Im Browser blockiert' : 'Nicht aktiviert'}
            right={
              perm === 'granted' ? (
                <button className="btn secondary small" onClick={() => void disablePush().then(() => toast('Push für dieses Gerät deaktiviert'))}>
                  Deaktivieren
                </button>
              ) : (
                <button className="btn small" disabled={busy} onClick={() => void enable()}>
                  {busy ? <Spinner size={14} /> : 'Aktivieren'}
                </button>
              )
            }
          />
        )}
        {perm === 'granted' && <SettingRow icon={<Bell size={20} />} title="Test-Benachrichtigung senden" onClick={() => void test()} />}
      </div>
      )}

      <div className="settings-group">
        <div className="section-title">Nachrichten</div>
        <SettingRow icon={<Bell size={20} />} title="Benachrichtigungen für Nachrichten" right={<Toggle on={n.messages} onChange={(v) => set({ messages: v })} label="Nachrichten" />} />
        <SettingRow icon={<Music size={20} />} title="Benachrichtigungston" sub={TONES.find((t) => t.value === n.tone)?.label} onClick={() => setTonePick('tone')} />
        <SettingRow icon={<Zap size={20} />} title="Reaktionen" sub="Benachrichtigen, wenn jemand auf deine Nachricht reagiert" right={<Toggle on={n.reactions} onChange={(v) => set({ reactions: v })} label="Reaktionen" />} />
      </div>
      <div className="settings-group">
        <div className="section-title">Gruppen</div>
        <SettingRow icon={<Users size={20} />} title="Benachrichtigungen für Gruppen" right={<Toggle on={n.groups} onChange={(v) => set({ groups: v })} label="Gruppen" />} />
        <SettingRow icon={<Music size={20} />} title="Benachrichtigungston" sub={TONES.find((t) => t.value === n.groupTone)?.label} onClick={() => setTonePick('groupTone')} />
      </div>
      <div className="settings-group">
        <div className="section-title">Allgemein</div>
        <SettingRow icon={<FileText size={20} />} title="Vorschau anzeigen" sub="Nachrichtentext in Benachrichtigungen anzeigen" right={<Toggle on={n.preview} onChange={(v) => set({ preview: v })} label="Vorschau" />} />
        <SettingRow icon={<Play size={20} />} title="Töne in der App" right={<Toggle on={n.sound} onChange={(v) => set({ sound: v })} label="Töne" />} />
        <SettingRow icon={<Smartphone size={20} />} title="Vibration" right={<Toggle on={n.vibrate} onChange={(v) => set({ vibrate: v })} label="Vibration" />} />
        <SettingRow icon={<PhoneCall size={20} />} title="Anrufe" sub="Eingehende Anrufe klingeln" right={<Toggle on={n.calls} onChange={(v) => set({ calls: v })} label="Anrufe" />} />
        <SettingRow icon={<Sparkles size={20} />} title="Status-Updates" sub="Benachrichtigen bei Reaktionen auf deinen Status" right={<Toggle on={n.status} onChange={(v) => set({ status: v })} label="Status" />} />
      </div>
      <Note>Push-Nachrichten enthalten keine Nachrichteninhalte: Der Server sendet nur „Neue Nachricht“, dein Gerät entschlüsselt die Nachricht und zeigt die Vorschau lokal an.</Note>
      {tonePick && (
        <Modal title="Benachrichtigungston" onClose={() => setTonePick(null)}>
          <RadioList
            name="tone"
            value={n[tonePick]}
            options={TONES.filter((t) => plus.offered || !PREMIUM_TONES.includes(t.value)).map((t) => ({
              value: t.value,
              label: PREMIUM_TONES.includes(t.value) ? (
                <span className="row" style={{ gap: 6 }}>
                  {t.label} <PlusCrown size={13} />
                </span>
              ) : (
                t.label
              ),
            }))}
            onChange={(v) => {
              playMessageTone(v);
              if (PREMIUM_TONES.includes(v) && !plus.active) {
                setTonePick(null);
                openPlusUpsell('tones');
                return;
              }
              set({ [tonePick]: v } as Partial<NotificationSettings>);
            }}
          />
          {plus.offered && !plus.active && <Note>Töne mit Krone gehören zu Verda Plus – tippe darauf, um sie anzuhören.</Note>}
        </Modal>
      )}
    </div>
  );
}

/* ───────────── Speicher und Daten ───────────── */

type AutoMode = 'always' | 'wifi' | 'never';
const AUTO_LABEL: Record<AutoMode, string> = { always: 'Immer', wifi: 'Nur über WLAN', never: 'Nie' };
const AUTO_DEFAULTS: Record<string, AutoMode> = { photos: 'always', audio: 'always', video: 'wifi', documents: 'never' };

export function StorageSection() {
  const me = useApp((s) => s.me);
  const [usage, setUsage] = useState<{ chatId: string; bytes: number; count: number }[] | null>(null);
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [pick, setPick] = useState<null | 'photos' | 'audio' | 'video' | 'documents'>(null);
  const auto = { ...AUTO_DEFAULTS, ...(me?.settings?.autoDownload ?? {}) } as Record<string, AutoMode>;

  const load = useCallback(async () => {
    setUsage(await storageUsage());
    if (navigator.storage?.estimate) setEst(await navigator.storage.estimate());
    if (navigator.storage?.persisted) setPersisted(await navigator.storage.persisted());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const clear = async (chatId: string) => {
    if (!(await confirmDialog('Medien löschen?', `Heruntergeladene Medien aus „${chatId ? chatTitle(chatId) : 'Sonstiges'}“ werden von diesem Gerät entfernt. Sie können erneut geladen werden, solange sie auf dem Server verfügbar sind.`, { danger: true, confirmLabel: 'Löschen' }))) return;
    await clearMediaForChat(chatId);
    void load();
  };
  const persist = async () => {
    const ok = await navigator.storage?.persist?.();
    setPersisted(!!ok);
    toast(ok ? 'Speicher ist jetzt dauerhaft' : 'Der Browser hat dauerhaften Speicher abgelehnt', ok ? 'success' : 'error');
  };
  const total = usage?.reduce((a, b) => a + b.bytes, 0) ?? 0;

  if (!me) return null;
  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="section-title">Automatischer Download</div>
        <SettingRow icon={<ImageIcon size={20} />} title="Fotos" sub={AUTO_LABEL[auto.photos]} onClick={() => setPick('photos')} />
        <SettingRow icon={<Mic size={20} />} title="Audio" sub={AUTO_LABEL[auto.audio]} onClick={() => setPick('audio')} />
        <SettingRow icon={<Video size={20} />} title="Videos" sub={AUTO_LABEL[auto.video]} onClick={() => setPick('video')} />
        <SettingRow icon={<FileText size={20} />} title="Dokumente" sub={AUTO_LABEL[auto.documents]} onClick={() => setPick('documents')} />
        <Note>Sprachnachrichten werden immer geladen. Mit aktiviertem Datensparmodus des Geräts werden nur Sticker und kurze Sprachnachrichten automatisch geladen.</Note>
      </div>
      <div className="settings-group">
        <div className="section-title">Anrufe</div>
        <SettingRow
          icon={<Wifi size={20} />}
          title="Weniger Daten für Anrufe verwenden"
          sub="Geringere Videoauflösung und Bitrate"
          right={<Toggle on={!!me.settings?.callLowData} onChange={(v) => void saveSettings({ callLowData: v })} label="Datensparen bei Anrufen" />}
        />
      </div>
      <div className="settings-group">
        <div className="section-title">Speicher verwalten (dieses Gerät)</div>
        {est?.quota ? (
          <div className="setting">
            <span className="ic">
              <HardDrive size={20} />
            </span>
            <span className="txt">
              <div>
                {fileSize(est.usage ?? 0)} von {fileSize(est.quota)} belegt
              </div>
              <div className="meter" aria-hidden>
                <span style={{ width: `${Math.min(100, ((est.usage ?? 0) / est.quota) * 100)}%` }} />
              </div>
              <div className="sub">Davon Medien: {fileSize(total)}</div>
            </span>
          </div>
        ) : null}
        {persisted === false && <SettingRow icon={<ShieldCheck size={20} />} title="Speicher dauerhaft machen" sub="Verhindert, dass der Browser Chats und Schlüssel bei Speicherknappheit löscht" onClick={() => void persist()} />}
        {!usage && <SkeletonList rows={2} />}
        {usage && !usage.length && <Note>Keine heruntergeladenen Medien auf diesem Gerät.</Note>}
        {usage?.map((u) => (
          <SettingRow
            key={u.chatId || 'other'}
            title={u.chatId ? chatTitle(u.chatId) : 'Sonstiges'}
            sub={`${u.count} Dateien · ${fileSize(u.bytes)}`}
            right={
              <button className="icon-btn" onClick={() => void clear(u.chatId)} aria-label="Medien löschen">
                <Trash2 size={18} />
              </button>
            }
          />
        ))}
      </div>
      {pick && (
        <Modal title={{ photos: 'Fotos', audio: 'Audio', video: 'Videos', documents: 'Dokumente' }[pick]} onClose={() => setPick(null)}>
          <RadioList
            name="auto"
            value={auto[pick]}
            options={(['always', 'wifi', 'never'] as AutoMode[]).map((v) => ({ value: v, label: AUTO_LABEL[v] }))}
            onChange={(v) => {
              void saveSettings({ autoDownload: { ...auto, [pick]: v } });
              setPick(null);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

/* ───────────── Bedienungshilfen ───────────── */

export function AccessibilitySection() {
  const ui = useUi();
  const steps = [0.85, 1, 1.15, 1.3, 1.5];
  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="setting">
          <span className="ic">
            <Type size={20} />
          </span>
          <span className="txt">
            <div>Schriftgröße</div>
            <input
              type="range"
              min={0}
              max={steps.length - 1}
              step={1}
              value={Math.max(0, steps.indexOf(ui.fontScale))}
              onChange={(e) => ui.set({ fontScale: steps[Number(e.target.value)] })}
              aria-label="Schriftgröße"
              aria-valuetext={`${Math.round(ui.fontScale * 100)} %`}
              style={{ width: '100%' }}
            />
            <div className="sub">{Math.round(ui.fontScale * 100)} % – Vorschau: So sieht eine Nachricht aus.</div>
          </span>
        </div>
        <SettingRow icon={<Contrast size={20} />} title="Hoher Kontrast" sub="Stärkere Farben und Rahmen" right={<Toggle on={ui.contrast} onChange={(v) => ui.set({ contrast: v })} label="Hoher Kontrast" />} />
        <SettingRow icon={<Palette size={20} />} title="Animationen reduzieren" sub="Bewegungen und Übergänge minimieren" right={<Toggle on={ui.reduceMotion} onChange={(v) => ui.set({ reduceMotion: v })} label="Animationen reduzieren" />} />
      </div>
      <Note>
        Verda unterstützt Bildschirmleser (VoiceOver, TalkBack, NVDA), vollständige Tastaturbedienung (Tab, Eingabe, Escape, Pfeiltasten in Menüs) und die Systemschriftgröße. Sprachnachrichten können transkribiert werden (Du → Chats).
      </Note>
    </div>
  );
}
