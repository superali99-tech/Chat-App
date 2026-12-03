/** Chats, notifications, storage & data, accessibility and about pages. */
import { useEffect, useState } from 'react';
import { Archive, Bell, BellRing, Contrast, Download, HardDrive, Image as ImageIcon, Languages, Mic, Moon, Palette, Phone, Send, Sparkles, Trash2, Type, Vibrate, Wifi, Zap } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { toast, useApp, useChats, useUi } from '../../lib/store';
import { LANGUAGES } from '../../i18n';
import { chatTitle, fileSize } from '../../lib/format';
import { clearMediaForChat, storageUsage } from '../../lib/db';
import { defaultNotificationSettings, notificationSettings, type NotificationSettings } from '../../lib/notify';
import { playMessageTone, type ToneName } from '../../lib/sound';
import { disablePush, enablePush, pushSupported } from '../../lib/push';
import { setChatState } from '../../lib/chatActions';
import { setLowData, useCall } from '../../lib/call';
import { Modal, Section, SettingRow, Spinner, Toggle, confirmDialog } from '../../components/ui';
import { WallpaperPicker } from '../chats/ChatInfo';
import { Page, RadioList, saveSettings } from './common';
import { a11yPrefs, applyA11y, type A11y } from '../../lib/a11y';

/* ───────────── Chats ───────────── */

export function ChatSettings() {
  const me = useApp((s) => s.me)!;
  const ui = useUi();
  const chats = useChats((s) => s.chats);
  const [modal, setModal] = useState<null | 'theme' | 'lang' | 'wallpaper'>(null);
  const themeLabel = { system: 'Systemstandard', light: 'Hell', dark: 'Dunkel' }[ui.theme as 'system'] ?? ui.theme;
  const fontLabel = ui.fontScale <= 0.9 ? 'Klein' : ui.fontScale >= 1.2 ? 'Sehr groß' : ui.fontScale >= 1.1 ? 'Groß' : 'Mittel';
  const archiveAll = async () => {
    const list = Object.values(chats).filter((c) => !c.me.archived);
    if (!(await confirmDialog('Alle Chats archivieren?', `${list.length} Chats werden archiviert. Du kannst sie jederzeit wiederherstellen.`, { confirmLabel: 'Archivieren' }))) return;
    for (const c of list) await setChatState(c.id, { archived: true }).catch(() => {});
    toast('Alle Chats archiviert', 'success');
  };

  return (
    <Page title="Chats">
      <Section title="Anzeige">
        <SettingRow icon={<Moon size={20} />} title="Design" sub={themeLabel} onClick={() => setModal('theme')} />
        <SettingRow icon={<Palette size={20} />} title="Hintergrund" sub={me.settings?.wallpaper ? 'Angepasst' : 'Standard'} onClick={() => setModal('wallpaper')} />
        <div className="setting">
          <span className="ic">
            <Type size={20} />
          </span>
          <span className="txt">
            <div>Schriftgröße</div>
            <div className="sub">{fontLabel}</div>
            <input type="range" min={0.85} max={1.3} step={0.05} value={ui.fontScale} onChange={(e) => ui.set({ fontScale: Number(e.target.value) })} style={{ width: '100%', accentColor: 'var(--brand)' }} aria-label="Schriftgröße" />
          </span>
        </div>
        <SettingRow icon={<Languages size={20} />} title="App-Sprache" sub={LANGUAGES.find((l) => l.code === ui.lang)?.name ?? ui.lang} onClick={() => setModal('lang')} />
      </Section>
      <Section title="Chat-Einstellungen">
        <SettingRow icon={<Send size={20} />} title="Eingabetaste sendet" sub="Mit Umschalt + Enter fügst du einen Zeilenumbruch ein" right={<Toggle on={ui.enterToSend} onChange={(v) => ui.set({ enterToSend: v })} />} />
        <SettingRow
          icon={<Mic size={20} />}
          title="Sprachnachrichten-Transkripte"
          sub="Beim Aufnehmen wird der Text mit der Spracherkennung deines Browsers erzeugt und verschlüsselt mitgesendet. Hinweis: In Chrome/Edge verarbeitet der Browser-Anbieter das Audio dafür auf seinen Servern."
          right={<Toggle on={!!me.settings?.voiceTranscripts} onChange={(v) => void saveSettings({ voiceTranscripts: v })} />}
        />
        <SettingRow
          icon={<ImageIcon size={20} />}
          title="Linkvorschauen"
          sub="Vorschau für Links in deinen Nachrichten erstellen"
          right={<Toggle on={me.settings?.linkPreviews !== false} onChange={(v) => void saveSettings({ linkPreviews: v })} />}
        />
      </Section>
      <Section title="Archivierte Chats">
        <SettingRow
          icon={<Archive size={20} />}
          title="Chats archiviert lassen"
          sub="Archivierte Chats bleiben archiviert, wenn eine neue Nachricht eingeht"
          right={<Toggle on={me.settings?.keepArchived !== false} onChange={(v) => void saveSettings({ keepArchived: v })} />}
        />
        <SettingRow icon={<Archive size={20} />} title="Alle Chats archivieren" onClick={() => void archiveAll()} />
      </Section>
      {modal === 'theme' && (
        <Modal title="Design" onClose={() => setModal(null)}>
          <RadioList
            name="Design"
            value={ui.theme}
            options={[
              { value: 'system', label: 'Systemstandard' },
              { value: 'light', label: 'Hell' },
              { value: 'dark', label: 'Dunkel' },
            ]}
            onChange={(v) => {
              ui.set({ theme: v as any });
              void saveSettings({ theme: v });
              setModal(null);
            }}
          />
        </Modal>
      )}
      {modal === 'lang' && (
        <Modal title="App-Sprache" onClose={() => setModal(null)}>
          <RadioList
            name="Sprache"
            value={ui.lang}
            options={LANGUAGES.map((l) => ({ value: l.code as string, label: l.name }))}
            onChange={(v) => {
              ui.set({ lang: v as any });
              void api('/me', { method: 'PATCH', body: { locale: v } }).catch(() => {});
              setModal(null);
            }}
          />
          <p className="tiny muted">Die Übersetzung ins Englische ist noch nicht vollständig; fehlende Texte werden auf Deutsch angezeigt.</p>
        </Modal>
      )}
      {modal === 'wallpaper' && (
        <Modal title="Standard-Hintergrund" onClose={() => setModal(null)}>
          <WallpaperPicker value={me.settings?.wallpaper} onChange={(v) => void saveSettings({ wallpaper: v })} />
        </Modal>
      )}
    </Page>
  );
}

/* ───────────── Notifications ───────────── */

const TONES: { value: ToneName; label: string }[] = [
  { value: 'verda', label: 'Verda (Standard)' },
  { value: 'chime', label: 'Glocke' },
  { value: 'pop', label: 'Pop' },
  { value: 'soft', label: 'Sanft' },
  { value: 'none', label: 'Kein Ton' },
];

export function NotificationSettingsPage() {
  useApp((s) => s.me?.settings?.notifications);
  const config = useApp((s) => s.config);
  const n = notificationSettings();
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  const [tone, setTone] = useState<null | 'tone' | 'groupTone'>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<NotificationSettings>) => void saveSettings({ notifications: { ...n, ...patch } }).catch((e) => toast(errorText(e), 'error'));
  const pushConfigured = !!config?.integrations.push.web;

  const enable = async () => {
    setBusy(true);
    const r = await enablePush(true);
    setBusy(false);
    setPerm(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
    const msg: Record<string, string> = {
      granted: 'Benachrichtigungen aktiviert',
      denied: 'Benachrichtigungen wurden im Browser blockiert. Erlaube sie in den Website-Einstellungen.',
      unsupported: 'Dieser Browser unterstützt keine Push-Benachrichtigungen.',
      not_configured: 'Auf dem Server sind keine Push-Schlüssel (VAPID) konfiguriert. Benachrichtigungen erscheinen nur, solange Verda geöffnet ist.',
      error: 'Push konnte nicht aktiviert werden.',
    };
    toast(msg[r], r === 'granted' ? 'success' : 'error');
  };

  return (
    <Page title="Benachrichtigungen">
      <Section title="Systembenachrichtigungen">
        {!pushSupported() ? (
          <SettingRow icon={<BellRing size={20} />} title="Nicht unterstützt" sub="Dieser Browser unterstützt keine Push-Benachrichtigungen. Installiere Verda als App oder nutze einen anderen Browser." />
        ) : perm === 'granted' ? (
          <>
            <SettingRow
              icon={<BellRing size={20} />}
              title="Push-Benachrichtigungen aktiv"
              sub={pushConfigured ? 'Du wirst auch benachrichtigt, wenn Verda geschlossen ist.' : 'Push-Dienst auf dem Server nicht konfiguriert (VAPID-Schlüssel fehlen) – Hinweise nur bei geöffneter App.'}
            />
            <SettingRow icon={<Bell size={20} />} title="Testbenachrichtigung senden" onClick={() => void api('/push/test', { body: {} }).then(() => toast('Gesendet'), (e) => toast(errorText(e), 'error'))} />
            <SettingRow
              icon={<Bell size={20} />}
              title="Auf diesem Gerät deaktivieren"
              onClick={async () => {
                await disablePush();
                toast('Push für dieses Gerät deaktiviert');
              }}
            />
          </>
        ) : (
          <SettingRow icon={busy ? <Spinner size={20} /> : <BellRing size={20} />} title="Benachrichtigungen aktivieren" sub={perm === 'denied' ? 'Im Browser blockiert – erlaube sie in den Website-Einstellungen' : 'Erhalte Hinweise auf neue Nachrichten und Anrufe'} onClick={busy ? undefined : () => void enable()} />
        )}
      </Section>
      <Section title="Nachrichten">
        <SettingRow title="Benachrichtigungen anzeigen" right={<Toggle on={n.messages} onChange={(v) => set({ messages: v })} />} />
        <SettingRow title="Ton" sub={TONES.find((t) => t.value === n.tone)?.label} onClick={() => setTone('tone')} />
        <SettingRow title="Reaktionsbenachrichtigungen" sub="Benachrichtigen, wenn jemand auf deine Nachrichten reagiert" right={<Toggle on={n.reactions} onChange={(v) => set({ reactions: v })} />} />
      </Section>
      <Section title="Gruppen">
        <SettingRow title="Benachrichtigungen anzeigen" right={<Toggle on={n.groups} onChange={(v) => set({ groups: v })} />} />
        <SettingRow title="Ton" sub={TONES.find((t) => t.value === n.groupTone)?.label} onClick={() => setTone('groupTone')} />
      </Section>
      <Section title="Weitere">
        <SettingRow icon={<Phone size={20} />} title="Anrufe" sub="Klingeln bei eingehenden Anrufen" right={<Toggle on={n.calls} onChange={(v) => set({ calls: v })} />} />
        <SettingRow title="Status-Updates" sub="Benachrichtigen, wenn Kontakte einen Status posten" right={<Toggle on={n.status} onChange={(v) => set({ status: v })} />} />
        <SettingRow title="Vorschau anzeigen" sub="Nachrichtentext in Benachrichtigungen anzeigen (nur auf diesem Gerät entschlüsselt)" right={<Toggle on={n.preview} onChange={(v) => set({ preview: v })} />} />
        <SettingRow title="Töne in der App" right={<Toggle on={n.sound} onChange={(v) => set({ sound: v })} />} />
        <SettingRow icon={<Vibrate size={20} />} title="Vibration" right={<Toggle on={n.vibrate} onChange={(v) => set({ vibrate: v })} />} />
        <SettingRow
          title="Benachrichtigungseinstellungen zurücksetzen"
          danger
          onClick={async () => {
            if (await confirmDialog('Zurücksetzen?', 'Alle Benachrichtigungseinstellungen werden auf die Standardwerte gesetzt.', { confirmLabel: 'Zurücksetzen' })) set({ ...defaultNotificationSettings });
          }}
        />
      </Section>
      <p className="tiny muted" style={{ padding: '0 16px 16px' }}>
        Push-Benachrichtigungen enthalten keine Nachrichteninhalte. Der Server sendet nur „Neue Nachricht“; die Vorschau wird erst auf deinem Gerät entschlüsselt.
      </p>
      {tone && (
        <Modal title="Benachrichtigungston" onClose={() => setTone(null)}>
          <RadioList
            name="Ton"
            value={n[tone]}
            options={TONES}
            onChange={(v) => {
              playMessageTone(v);
              set({ [tone]: v });
            }}
          />
        </Modal>
      )}
    </Page>
  );
}

/* ───────────── Storage & data ───────────── */

type AutoMode = 'always' | 'wifi' | 'never';
const AUTO_LABEL: Record<AutoMode, string> = { always: 'Immer', wifi: 'Nur über WLAN', never: 'Nie' };
const AUTO_DEFAULTS: Record<string, AutoMode> = { photos: 'always', audio: 'always', video: 'wifi', documents: 'never' };
const AUTO_KINDS = [
  { key: 'photos', label: 'Fotos' },
  { key: 'audio', label: 'Audio' },
  { key: 'video', label: 'Videos' },
  { key: 'documents', label: 'Dokumente' },
];

export function StorageSettings() {
  const me = useApp((s) => s.me)!;
  const lowData = useCall((s) => s.lowData);
  const [usage, setUsage] = useState<{ chatId: string; bytes: number; count: number }[] | null>(null);
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const auto = { ...AUTO_DEFAULTS, ...(me.settings?.autoDownload ?? {}) } as Record<string, AutoMode>;

  const load = async () => {
    setUsage((await storageUsage()).sort((a, b) => b.bytes - a.bytes));
    setEstimate((await navigator.storage?.estimate?.()) ?? null);
    setPersisted((await navigator.storage?.persisted?.()) ?? null);
  };
  useEffect(() => void load(), []);

  const clear = async (chatId: string) => {
    if (!(await confirmDialog(`Medien in „${chatTitle(chatId)}“ löschen?`, 'Die Medien werden von diesem Gerät gelöscht. Nachrichten bleiben erhalten; Medien können erneut geladen werden, solange sie auf dem Server liegen.', { danger: true, confirmLabel: 'Löschen' })))
      return;
    await clearMediaForChat(chatId);
    void load();
  };
  const total = (usage ?? []).reduce((s, u) => s + u.bytes, 0);

  return (
    <Page title="Speicher und Daten">
      <Section title="Speicher auf diesem Gerät">
        <SettingRow
          icon={<HardDrive size={20} />}
          title="Speicher verwalten"
          sub={estimate?.usage != null ? `${fileSize(estimate.usage)} belegt${estimate.quota ? ` von ${fileSize(estimate.quota)} verfügbar` : ''} · Medien: ${fileSize(total)}` : `Medien: ${fileSize(total)}`}
        />
        {persisted === false && (
          <SettingRow
            title="Dauerhaften Speicher anfordern"
            sub="Verhindert, dass der Browser Chats und Schlüssel bei Speicherknappheit löscht"
            onClick={async () => {
              const ok = await navigator.storage.persist();
              setPersisted(ok);
              toast(ok ? 'Speicher ist jetzt dauerhaft' : 'Der Browser hat die Anfrage abgelehnt', ok ? 'success' : 'error');
            }}
          />
        )}
        {usage === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          usage.slice(0, 50).map((u) => (
            <div key={u.chatId} className="setting">
              <span className="txt">
                <div>{chatTitle(u.chatId)}</div>
                <div className="sub">
                  {fileSize(u.bytes)} · {u.count} Dateien
                </div>
              </span>
              <button className="icon-btn danger" aria-label="Medien löschen" onClick={() => void clear(u.chatId)}>
                <Trash2 size={17} />
              </button>
            </div>
          ))
        )}
      </Section>
      <Section title="Automatischer Download">
        {AUTO_KINDS.map((k) => (
          <SettingRow key={k.key} icon={<Download size={20} />} title={k.label} sub={AUTO_LABEL[auto[k.key]]} onClick={() => setEdit(k.key)} />
        ))}
        <p className="tiny muted" style={{ padding: '0 18px 12px' }}>
          Sprachnachrichten und Sticker werden immer geladen. Ist der Datensparmodus des Systems aktiv, werden andere Medien nicht automatisch geladen. Ob WLAN genutzt wird, kann nicht jeder Browser erkennen.
        </p>
      </Section>
      <Section title="Anrufe">
        <SettingRow icon={<Zap size={20} />} title="Weniger Daten für Anrufe nutzen" sub="Niedrigere Video-Auflösung und Bitrate" right={<Toggle on={lowData} onChange={setLowData} />} />
        <SettingRow icon={<Wifi size={20} />} title="Proxy" sub="Verda verbindet sich über die Proxy-Einstellungen deines Systems bzw. Browsers." />
      </Section>
      {edit && (
        <Modal title={`${AUTO_KINDS.find((k) => k.key === edit)?.label} automatisch laden`} onClose={() => setEdit(null)}>
          <RadioList
            name="Automatischer Download"
            value={auto[edit]}
            options={(['always', 'wifi', 'never'] as AutoMode[]).map((v) => ({ value: v, label: AUTO_LABEL[v] }))}
            onChange={(v) => {
              void saveSettings({ autoDownload: { ...auto, [edit]: v } });
              setEdit(null);
            }}
          />
        </Modal>
      )}
    </Page>
  );
}

/* ───────────── Accessibility ───────────── */

export function AccessibilitySettings() {
  const ui = useUi();
  const [p, setP] = useState(a11yPrefs);
  const update = (patch: Partial<A11y>) => {
    const next = { ...p, ...patch };
    setP(next);
    localStorage.setItem('verda.a11y', JSON.stringify(next));
    applyA11y(next);
  };
  return (
    <Page title="Bedienungshilfen">
      <Section>
        <SettingRow icon={<Sparkles size={20} />} title="Animationen reduzieren" sub="Übergänge und Animationen abschalten" right={<Toggle on={p.reduceMotion} onChange={(v) => update({ reduceMotion: v })} />} />
        <SettingRow icon={<Contrast size={20} />} title="Hoher Kontrast" sub="Stärkere Kontraste für Text und Rahmen" right={<Toggle on={p.highContrast} onChange={(v) => update({ highContrast: v })} />} />
        <SettingRow title="Größere Bedienelemente" sub="Mehr Abstand und größere Schaltflächen" right={<Toggle on={p.largeTargets} onChange={(v) => update({ largeTargets: v })} />} />
        <div className="setting">
          <span className="ic">
            <Type size={20} />
          </span>
          <span className="txt">
            <div>Schriftgröße ({Math.round(ui.fontScale * 100)} %)</div>
            <input type="range" min={0.85} max={1.4} step={0.05} value={ui.fontScale} onChange={(e) => ui.set({ fontScale: Number(e.target.value) })} style={{ width: '100%', accentColor: 'var(--brand)' }} aria-label="Schriftgröße" />
          </span>
        </div>
      </Section>
      <p className="tiny muted" style={{ padding: '0 16px' }}>
        Verda unterstützt Screenreader (ARIA-Beschriftungen), Tastaturbedienung und die Systemeinstellung „Bewegung reduzieren“. Diese Einstellungen gelten nur für dieses Gerät.
      </p>
    </Page>
  );
}

/* ───────────── About ───────────── */

export function AboutSettings() {
  const config = useApp((s) => s.config);
  const i = config?.integrations;
  const rows: [string, boolean | undefined, string][] = [
    ['SMS-Versand', i ? i.sms !== 'console' : undefined, i?.sms === 'console' ? 'Entwicklungsmodus – Codes erscheinen im Server-Log (SMS_PROVIDER + Zugangsdaten nötig)' : (i?.sms ?? '')],
    ['Web-Push', i?.push.web, 'VAPID-Schlüssel'],
    ['Android-Push (FCM)', i?.push.fcm, 'FCM-Dienstkonto'],
    ['iOS-Push (APNs)', i?.push.apns, 'APNs-Schlüssel'],
    ['KI-Assistent', i?.ai, 'ANTHROPIC_API_KEY'],
    ['KI-Websuche', i?.aiWebSearch, 'AI_WEB_SEARCH'],
    ['TURN-Server (Anrufe hinter NAT)', i?.turn, 'TURN_URLS / TURN_SECRET'],
    ['E-Mail (PIN-Zurücksetzung)', i?.email, 'SMTP_URL'],
    ['GIF-Suche', i?.gifs, 'GIPHY_API_KEY'],
    ['Zahlungen (Business)', i?.payments, 'STRIPE_SECRET_KEY'],
  ];
  return (
    <Page title="Über Verda">
      <div className="col pad" style={{ alignItems: 'center', textAlign: 'center' }}>
        <img src="/logo.svg" alt="" width={84} height={84} />
        <h3 style={{ margin: 0 }}>{config?.appName ?? 'Verda'}</h3>
        <div className="small muted">
          Version {config?.version ?? '–'}
          {config?.latestVersion && config.latestVersion !== config.version ? ` · Neue Version ${config.latestVersion} verfügbar` : ''}
        </div>
        <div className="tiny muted">Server: {config?.publicUrl ?? location.origin}</div>
      </div>
      <Section title="Dienste auf diesem Server">
        {rows.map(([label, on, hint]) => (
          <div key={label} className="setting">
            <span className="txt">
              <div>{label}</div>
              <div className="sub">{on ? 'Eingerichtet' : `Nicht eingerichtet${hint ? ` – ${hint}` : ''}`}</div>
            </span>
            <span className={`tag${on ? ' ok' : ''}`}>{on ? 'aktiv' : 'aus'}</span>
          </div>
        ))}
        <div className="setting">
          <span className="txt">
            <div>Medienspeicher</div>
            <div className="sub">{i?.storage === 's3' ? 'S3-kompatibler Objektspeicher' : 'Lokales Dateisystem des Servers'}</div>
          </span>
        </div>
      </Section>
      <Section title="Rechtliches">
        <SettingRow title="Datenschutz KI-Assistent" onClick={() => window.open('/privacy-ai.html', '_blank', 'noopener')} />
        <SettingRow title="Datenschutz Kanäle und Status" onClick={() => window.open('/privacy-channels.html', '_blank', 'noopener')} />
        <SettingRow title="Open-Source-Lizenzen" sub="React, Fastify, Socket.IO, @noble/curves, @noble/hashes, lucide, jsQR, idb, zustand und weitere (MIT/ISC/Apache-2.0)" />
      </Section>
    </Page>
  );
}
