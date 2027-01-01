import { useCallback, useEffect, useState } from 'react';
import { Bug, FileText, HelpCircle, Inbox, Info, LifeBuoy, MessageSquarePlus, Scale, Send, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { api, ApiError, cachedGet, errorText } from '../../../lib/api';
import { APP_VERSION, platform } from '../../../lib/config';
import { on, emit } from '../../../lib/bus';
import { listTime } from '../../../lib/format';
import { refreshMe } from '../../../lib/session';
import { toast, useApp } from '../../../lib/store';
import { EmptyState, Modal, SettingRow, SkeletonList, Spinner, Toggle, confirmDialog } from '../../../components/ui';
import { CHANNEL_PRIVACY } from '../../status/StatusTab';
import { AI_NOTICE } from '../../../lib/ai';
import { Note } from './common';

/* ───────────── Familie / Jugendschutz ───────────── */

interface GuardianLink {
  userId: string;
  name: string | null;
  status: 'pending' | 'active' | 'revoked';
  restrictions: { aiDisabled: boolean; contactsOnly: boolean; channelsDisabled: boolean } | null;
}

export function FamilySection() {
  const me = useApp((s) => s.me);
  // shown at once (last known state, or none), then refreshed from the server
  const [data, setData] = useState<{ guardians: GuardianLink[]; children: GuardianLink[] }>(() => cachedGet('/me/guardian') ?? { guardians: [], children: [] });
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api('/me/guardian', { cache: true })
      .then(setData)
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
      });
  }, []);
  useEffect(load, [load]);

  const invite = async () => {
    setBusy(true);
    try {
      await api('/me/guardian/invite', { body: { guardianPhone: phone.trim() } });
      toast('Anfrage gesendet. Die Begleitperson muss sie in ihren Einstellungen bestätigen.', 'success');
      setPhone('');
      load();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const act = async (child: GuardianLink, action: 'accept' | 'revoke' | 'update', restrictions?: GuardianLink['restrictions']) => {
    if (action === 'revoke' && !(await confirmDialog('Begleitung beenden?', `Einschränkungen für ${child.name ?? 'dieses Konto'} werden aufgehoben.`, { danger: true, confirmLabel: 'Beenden' }))) return;
    await api(`/me/guardian/${child.userId}`, { body: { action, restrictions: restrictions ?? undefined } }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const R = { aiDisabled: false, contactsOnly: false, channelsDisabled: false };
  const STATUS: Record<string, string> = { pending: 'Ausstehend', active: 'Aktiv', revoked: 'Beendet' };

  if (!me) return null;
  return (
    <div className="settings-page">
      <Note>
        Begleitete Konten helfen Eltern, Einstellungen für Jugendliche festzulegen. Begleitpersonen können <b>keine</b> Nachrichten, Anrufe, Kontakte oder Status einsehen – Inhalte bleiben Ende-zu-Ende-verschlüsselt. Sie können nur Funktionen
        einschränken.
      </Note>
      <div className="settings-group">
        <div className="section-title">Meine Begleitpersonen</div>
        {me.restrictions && (
          <Note>
            Aktive Einschränkungen: {[me.restrictions.aiDisabled && 'KI-Assistent deaktiviert', me.restrictions.contactsOnly && 'Nachrichten nur von Kontakten', me.restrictions.channelsDisabled && 'Kanäle deaktiviert'].filter(Boolean).join(', ') || 'keine'}
          </Note>
        )}
        {data.guardians.map((g) => (
          <SettingRow key={g.userId} icon={<Users size={20} />} title={g.name ?? 'Unbekannt'} sub={STATUS[g.status]} />
        ))}
        <div className="setting">
          <span className="ic">
            <UserPlus size={20} />
          </span>
          <span className="txt">
            <div>Begleitperson einladen</div>
            <div className="sub">Gib ihre Telefonnummer ein.</div>
            <div className="row" style={{ marginTop: 8, gap: 8, flexWrap: 'wrap' }}>
              <input className="input" type="tel" placeholder="+49 …" aria-label="Telefonnummer der Begleitperson" value={phone} onChange={(e) => setPhone(e.target.value)} style={{ flex: '1 1 150px', minWidth: 0 }} />
              <button className="btn small" disabled={busy || phone.replace(/\D/g, '').length < 6} onClick={() => void invite()}>
                Einladen
              </button>
            </div>
          </span>
        </div>
      </div>
      <div className="settings-group">
        <div className="section-title">Von mir begleitete Konten</div>
        {!data.children.length && <Note>Keine. Jugendliche können dich in ihren Einstellungen als Begleitperson einladen.</Note>}
        {data.children.map((c) => {
          const r = c.restrictions ?? R;
          return (
            <div key={c.userId} className="guardian-card">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b>{c.name ?? 'Unbekannt'}</b>
                <span className="tiny muted">{STATUS[c.status]}</span>
              </div>
              {c.status === 'pending' && (
                <div className="row">
                  <button className="btn small" onClick={() => void act(c, 'accept', R)}>
                    Annehmen
                  </button>
                  <button className="btn secondary small" onClick={() => void act(c, 'revoke')}>
                    Ablehnen
                  </button>
                </div>
              )}
              {c.status === 'active' && (
                <>
                  <SettingRow title="KI-Assistent deaktivieren" right={<Toggle on={r.aiDisabled} onChange={(v) => void act(c, 'update', { ...r, aiDisabled: v })} />} />
                  <SettingRow title="Nachrichten und Anrufe nur von Kontakten" right={<Toggle on={r.contactsOnly} onChange={(v) => void act(c, 'update', { ...r, contactsOnly: v })} />} />
                  <SettingRow title="Öffentliche Kanäle deaktivieren" right={<Toggle on={r.channelsDisabled} onChange={(v) => void act(c, 'update', { ...r, channelsDisabled: v })} />} />
                  <button className="btn secondary small" onClick={() => void act(c, 'revoke')}>
                    Begleitung beenden
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────── Mitteilungen ───────────── */

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
  system: boolean;
}

export function InboxSection() {
  const [list, setList] = useState<Notification[] | null>(() => cachedGet('/notifications') ?? null);
  const load = useCallback(() => {
    api<Notification[]>('/notifications', { cache: true })
      .then((l) => {
        setList(l);
        if (l.some((n) => !n.readAt && !n.system)) void api('/notifications/read', { body: {} }).then(() => emit('notifications:changed'));
      })
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
        setList((l) => l ?? []);
      });
  }, []);
  useEffect(() => {
    load();
    return on('notifications:changed', () => void api<Notification[]>('/notifications', { cache: true }).then(setList).catch(() => {}));
  }, [load]);
  return (
    <div className="settings-page">
      {!list && <SkeletonList rows={3} avatar={false} />}
      {list && !list.length && <EmptyState icon={<Inbox size={36} />} title="Keine Mitteilungen" text="Hier erscheinen Hinweise zu deinem Konto, Verifizierungen, Meldungen und Ankündigungen." />}
      <div className="settings-group">
        {list?.map((n) => (
          <div key={n.id} className={`inbox-item${n.readAt || n.system ? '' : ' unread'}`}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>{n.title}</b>
              <span className="tiny muted">{listTime(n.createdAt)}</span>
            </div>
            {n.body && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{n.body}</p>}
            {n.system && <span className="tiny muted">Ankündigung an alle Nutzer</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Hilfe und Feedback ───────────── */

interface Ticket {
  id: string;
  kind: 'support' | 'bug' | 'complaint' | 'feedback';
  subject: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  messages?: { id: string; body: string; isStaff: boolean; createdAt: string }[];
}

const KIND: Record<Ticket['kind'], string> = { support: 'Support-Anfrage', bug: 'Fehlermeldung', complaint: 'Beschwerde', feedback: 'Feedback' };
const TSTATUS: Record<string, string> = { open: 'Offen', pending: 'In Bearbeitung', answered: 'Beantwortet', closed: 'Geschlossen' };

function NewTicketModal({ kind: initial, onClose, onCreated }: { kind: Ticket['kind']; onClose: () => void; onCreated: (id: string) => void }) {
  const [kind, setKind] = useState<Ticket['kind']>(initial);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/support/tickets', {
        body: { kind, subject: subject.trim(), body: body.trim(), meta: { appVersion: APP_VERSION, platform: platform(), userAgent: navigator.userAgent.slice(0, 400), screen: `${screen.width}x${screen.height}` } },
      });
      toast('Gesendet – du erhältst die Antwort hier und als Mitteilung.', 'success');
      onCreated(r.id);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Support kontaktieren"
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || subject.trim().length < 3 || !body.trim()} onClick={() => void submit()}>
          {busy ? <Spinner size={16} /> : <Send size={16} />} Senden
        </button>
      }
    >
      <div className="col">
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Ticket['kind'])} aria-label="Art">
          {Object.entries(KIND).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <input className="input" placeholder="Betreff" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <textarea className="textarea" rows={6} placeholder={kind === 'bug' ? 'Was ist passiert? Was hast du erwartet? Schritte zum Nachstellen …' : 'Beschreibe dein Anliegen'} maxLength={8000} value={body} onChange={(e) => setBody(e.target.value)} />
        <p className="tiny muted" style={{ margin: 0 }}>
          Mitgesendet werden App-Version ({APP_VERSION}), Plattform und Bildschirmgröße. Keine Chatinhalte – füge bei Bedarf selbst Details hinzu.
        </p>
      </div>
    </Modal>
  );
}

function TicketModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [t, setT] = useState<Ticket | null>(() => cachedGet(`/support/tickets/${id}`) ?? null);
  const [reply, setReply] = useState('');
  const load = useCallback(() => {
    api<Ticket>(`/support/tickets/${id}`, { cache: true })
      .then(setT)
      .catch((e) => toast(errorText(e), 'error'));
  }, [id]);
  useEffect(load, [load]);
  const send = async () => {
    await api(`/support/tickets/${id}/messages`, { body: { body: reply.trim() } }).catch((e) => toast(errorText(e), 'error'));
    setReply('');
    load();
  };
  const close = async () => {
    await api(`/support/tickets/${id}/close`, { method: 'POST' }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <Modal title={t?.subject ?? 'Anfrage'} onClose={onClose} wide>
      {!t ? (
        <SkeletonList rows={2} avatar={false} />
      ) : (
        <div className="col">
          <div className="tiny muted">
            {KIND[t.kind]} · {TSTATUS[t.status] ?? t.status} · erstellt {listTime(t.createdAt)}
          </div>
          <div className="ticket-thread">
            {t.messages?.map((m) => (
              <div key={m.id} className={`ticket-msg${m.isStaff ? ' staff' : ''}`}>
                <div className="tiny muted">
                  {m.isStaff ? 'Verda-Support' : 'Du'} · {listTime(m.createdAt)}
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
              </div>
            ))}
          </div>
          {t.status !== 'closed' && (
            <>
              <textarea className="textarea" rows={3} placeholder="Antwort" value={reply} onChange={(e) => setReply(e.target.value)} maxLength={8000} />
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <button className="btn secondary small" onClick={() => void close()}>
                  Anfrage schließen
                </button>
                <button className="btn small" disabled={!reply.trim()} onClick={() => void send()}>
                  <Send size={15} /> Senden
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

const PRIVACY_TEXT = `Was Verda speichert und was nicht

• Persönliche Nachrichten, Gruppen-Nachrichten, Medien, Sprachnachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt (Signal-Protokoll). Der Server sieht nur verschlüsselte Daten und leitet sie weiter. Zugestellte Nachrichten werden vom Server gelöscht, nicht abgerufene spätestens nach der eingestellten Aufbewahrungsfrist.
• Auf dem Server liegen: Telefonnummer, Profil (Name, Bild, Info, Benutzername), Kontaktliste, Gruppenmitgliedschaften, Geräte, Zeitpunkte der letzten Aktivität, verschlüsselte Backups und technische Protokolle.
• Administratoren können verschlüsselte Inhalte nicht lesen. Sie sehen nur Meldungen, die Nutzer ausdrücklich mit Beweisnachrichten einreichen.
• Status-Updates werden für 24 Stunden auf dem Server gespeichert und nur an die gewählte Zielgruppe ausgeliefert. Sie sind nicht Ende-zu-Ende-verschlüsselt.

Öffentliche Kanäle
${CHANNEL_PRIVACY}

KI-Assistent
${AI_NOTICE}

Deine Rechte
Du kannst unter „Konto → Kontodaten anfordern“ alle gespeicherten Daten herunterladen und unter „Konto → Konto löschen“ dein Konto löschen. Die vollständige Datenschutzerklärung stellt der Betreiber dieses Servers bereit.`;

export function HelpSection() {
  const me = useApp((s) => s.me);
  const config = useApp((s) => s.config);
  const [tickets, setTickets] = useState<Ticket[] | null>(() => cachedGet('/support/tickets') ?? null);
  const [create, setCreate] = useState<Ticket['kind'] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState<null | 'privacy' | 'about' | 'faq'>(null);
  const load = useCallback(() => {
    api<Ticket[]>('/support/tickets', { cache: true })
      .then(setTickets)
      .catch(() => setTickets((l) => l ?? []));
  }, []);
  useEffect(load, [load]);
  useEffect(() => on('ws:support:reply', load), [load]);

  return (
    <div className="settings-page">
      <div className="settings-group">
        <SettingRow icon={<HelpCircle size={20} />} title="Häufige Fragen" onClick={() => setText('faq')} />
        <SettingRow icon={<LifeBuoy size={20} />} title="Support kontaktieren" sub="Frage oder Problem melden" onClick={() => setCreate('support')} />
        <SettingRow icon={<Bug size={20} />} title="Fehler melden" onClick={() => setCreate('bug')} />
        <SettingRow icon={<MessageSquarePlus size={20} />} title="Feedback und Ideen" onClick={() => setCreate('feedback')} />
      </div>
      {!!tickets?.length && (
        <div className="settings-group">
          <div className="section-title">Meine Anfragen</div>
          {tickets.map((t) => (
            <SettingRow key={t.id} icon={<FileText size={20} />} title={t.subject} sub={`${KIND[t.kind]} · ${TSTATUS[t.status] ?? t.status} · ${listTime(t.updatedAt ?? t.createdAt)}`} onClick={() => setOpen(t.id)} />
          ))}
        </div>
      )}
      <div className="settings-group">
        <SettingRow icon={<ShieldCheck size={20} />} title="Datenschutz und Sicherheit" onClick={() => setText('privacy')} />
        <SettingRow icon={<Scale size={20} />} title="Meldungen und Missbrauch" sub="Kontakte, Gruppen, Kanäle und Status lassen sich über ihr Menü melden. Gemeldete Nachrichten werden dabei von deinem Gerät an das Moderationsteam übermittelt." />
        <SettingRow icon={<Info size={20} />} title="App-Info" sub={`Verda ${APP_VERSION} · Server ${config?.version ?? '–'}`} onClick={() => setText('about')} />
      </div>

      {create && (
        <NewTicketModal
          kind={create}
          onClose={() => setCreate(null)}
          onCreated={(id) => {
            setCreate(null);
            load();
            setOpen(id);
          }}
        />
      )}
      {open && (
        <TicketModal
          id={open}
          onClose={() => {
            setOpen(null);
            load();
          }}
        />
      )}
      {text === 'privacy' && (
        <Modal title="Datenschutz und Sicherheit" onClose={() => setText(null)} wide>
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>{PRIVACY_TEXT}</div>
        </Modal>
      )}
      {text === 'faq' && (
        <Modal title="Häufige Fragen" onClose={() => setText(null)} wide>
          <div className="faq">
            {FAQ.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </Modal>
      )}
      {text === 'about' && (
        <Modal title="App-Info" onClose={() => setText(null)}>
          <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
            <img src="/logo.svg" alt="" style={{ width: 72 }} />
            <h3 style={{ margin: 0 }}>Verda</h3>
            <div className="small muted">
              App {APP_VERSION} · Server {config?.version ?? '–'} · Plattform {platform()}
            </div>
            <div className="small muted">Server: {config?.publicUrl}</div>
            <div className="small muted">
              Integrationen: SMS {config?.integrations.sms ?? '–'} · KI {config?.integrations.ai ? 'aktiv' : 'nicht eingerichtet'} · TURN {config?.integrations.turn ? 'aktiv' : 'nicht eingerichtet'} · GIFs {config?.integrations.gifs ? 'aktiv' : 'nicht eingerichtet'}
            </div>
            <div className="small muted">Konto-ID: {me?.id}</div>
            <button
              className="btn secondary small"
              onClick={async () => {
                await refreshMe().catch(() => {});
                toast('Aktualisiert', 'success');
              }}
            >
              Kontodaten neu laden
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const FAQ: [string, string][] = [
  ['Wer kann meine Nachrichten lesen?', 'Nur du und die Empfänger. Nachrichten werden auf deinem Gerät verschlüsselt und erst auf dem Gerät des Empfängers entschlüsselt. Der Server und seine Administratoren sehen nur verschlüsselte Daten.'],
  ['Was bedeuten die Häkchen?', 'Uhr: wird gesendet. Ein Häkchen: beim Server angekommen. Zwei graue Häkchen: auf dem Gerät des Empfängers zugestellt. Zwei grüne Häkchen: gelesen (bei Sprachnachrichten: angehört). In Gruppen erscheinen die Häkchen, wenn alle Mitglieder zugestellt bzw. gelesen haben.'],
  ['Wie nutze ich Verda auf dem Computer?', 'Öffne Verda im Browser oder in der Desktop-App, wähle „Mit QR-Code verknüpfen“ und scanne den Code unter Du → Verknüpfte Geräte. Dein Telefon muss danach nicht online bleiben.'],
  ['Ich habe mein Telefon verloren. Was tun?', 'Registriere deine Nummer auf einem neuen Gerät – damit werden alte Geräte abgemeldet. Mit Zwei-Schritt-Verifizierung brauchst du zusätzlich deine PIN. Dein Verlauf lässt sich aus einem verschlüsselten Backup wiederherstellen.'],
  ['Warum kommen Anrufe nicht zustande?', 'Für Anrufe über verschiedene Netzwerke (z. B. Mobilfunk ↔ Firmen-WLAN) braucht der Server einen TURN-Relay. Wenn der Betreiber keinen eingerichtet hat, funktionieren Anrufe nur in einfachen Netzwerken.'],
  ['Wie erstelle ich eine Community?', 'Tab „Communitys“ → „Neue Community“. Füge bestehende Gruppen hinzu oder erstelle neue. Ankündigungen erreichen alle Mitglieder.'],
  ['Was passiert mit selbstlöschenden Nachrichten?', 'Sie verschwinden nach der eingestellten Zeit auf allen Geräten. Empfänger können sie dennoch vorher weiterleiten, kopieren oder abfotografieren.'],
  ['Wie funktionieren Push-Benachrichtigungen?', 'Der Server sendet nur einen Hinweis ohne Inhalt. Dein Gerät lädt und entschlüsselt die Nachricht und zeigt die Vorschau lokal an.'],
];
