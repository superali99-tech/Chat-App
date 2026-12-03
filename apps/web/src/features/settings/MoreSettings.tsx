/** Starred messages, broadcast lists, contacts, inbox (notifications), help & support, parental controls. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Baby, Bug, CheckCheck, Download, Heart, LifeBuoy, Megaphone, MessageSquare, Plus, Search, Send, Share2, Star, StarOff, Trash2, UserPlus, Users, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { emit, on } from '../../lib/bus';
import { toast, useApp, useChats } from '../../lib/store';
import { chatTitle, listTime, previewText, profileName, senderName } from '../../lib/format';
import { starredMessages } from '../../lib/db';
import { importContacts, saveContact, useContacts, type Contact } from '../../lib/contacts';
import { openDirectChat } from '../../lib/chatActions';
import { sendContent, setStarred } from '../../lib/messaging';
import { Avatar, EmptyState, Modal, Section, SettingRow, Spinner, Toggle, confirmDialog } from '../../components/ui';
import { AddContactModal, PeoplePicker } from '../chats/NewChat';
import { Page, relTime } from './common';
import type { LocalMessage } from '../../lib/types';

/* ───────────── Starred ───────────── */

export function StarredSettings() {
  const nav = useNavigate();
  const [list, setList] = useState<LocalMessage[] | null>(null);
  const load = () => starredMessages().then(setList, () => setList([]));
  useEffect(() => {
    void load();
    return on('message', () => void load());
  }, []);
  const unstar = async (m: LocalMessage) => {
    await setStarred(m.chatId, [m.id], false);
    void load();
  };
  return (
    <Page
      title="Markierte Nachrichten"
      actions={
        !!list?.length && (
          <button
            className="icon-btn"
            aria-label="Alle Markierungen entfernen"
            title="Alle Markierungen entfernen"
            onClick={async () => {
              if (!(await confirmDialog('Alle Markierungen entfernen?', undefined, { confirmLabel: 'Entfernen' }))) return;
              const byChat = new Map<string, string[]>();
              for (const m of list) byChat.set(m.chatId, [...(byChat.get(m.chatId) ?? []), m.id]);
              for (const [chatId, ids] of byChat) await setStarred(chatId, ids, false);
              void load();
            }}
          >
            <StarOff size={20} />
          </button>
        )
      }
    >
      {list === null ? (
        <div className="center pad">
          <Spinner />
        </div>
      ) : list.length === 0 ? (
        <EmptyState icon={<Star size={40} />} title="Keine markierten Nachrichten" text="Halte eine Nachricht in einem Chat gedrückt (oder öffne ihr Menü) und wähle „Markieren“, um sie hier wiederzufinden." />
      ) : (
        list.map((m) => (
          <div key={m.id} className="list-item" role="button" tabIndex={0} onClick={() => nav(`/chats/${m.chatId}?m=${m.id}`)}>
            <Avatar name={senderName(m.senderId)} id={m.senderId} size={40} />
            <div className="body">
              <div className="line1">
                <span className="name">
                  {senderName(m.senderId)} <span className="muted small">· {chatTitle(m.chatId)}</span>
                </span>
                <span className="time">{listTime(m.ts)}</span>
              </div>
              <div className="line2">
                <span className="preview">{previewText(m)}</span>
              </div>
            </div>
            <button
              className="icon-btn"
              aria-label="Markierung entfernen"
              onClick={(e) => {
                e.stopPropagation();
                void unstar(m);
              }}
            >
              <StarOff size={17} />
            </button>
          </div>
        ))
      )}
    </Page>
  );
}

/* ───────────── Broadcast lists ───────────── */

interface Broadcast {
  id: string;
  name: string;
  recipientIds: string[];
  createdAt: string;
}

export function BroadcastSettings() {
  const [list, setList] = useState<Broadcast[] | null>(null);
  const [edit, setEdit] = useState<Broadcast | 'new' | null>(null);
  const [open, setOpen] = useState<Broadcast | null>(null);
  const load = () => api<Broadcast[]>('/broadcast-lists').then(setList, () => setList([]));
  useEffect(() => void load(), []);
  return (
    <Page
      title="Broadcast-Listen"
      actions={
        <button className="icon-btn" aria-label="Neue Liste" onClick={() => setEdit('new')}>
          <Plus size={21} />
        </button>
      }
    >
      <p className="small muted" style={{ padding: '12px 16px 0' }}>
        Sende eine Nachricht an mehrere Kontakte gleichzeitig. Jede Person erhält sie als Einzelnachricht (einzeln Ende-zu-Ende-verschlüsselt). Nur Kontakte, die deine Nummer gespeichert haben, erhalten Broadcasts.
      </p>
      {list === null ? (
        <div className="center pad">
          <Spinner />
        </div>
      ) : (
        <Section>
          {list.map((b) => (
            <SettingRow key={b.id} icon={<Megaphone size={20} />} title={b.name} sub={`${b.recipientIds.length} Empfänger`} onClick={() => setOpen(b)} />
          ))}
          <SettingRow icon={<Plus size={20} />} title="Neue Liste" onClick={() => setEdit('new')} />
        </Section>
      )}
      {edit && (
        <BroadcastEditModal
          list={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            setOpen(null);
            void load();
          }}
        />
      )}
      {open && (
        <BroadcastSendModal
          list={open}
          onClose={() => setOpen(null)}
          onEdit={() => setEdit(open)}
          onDeleted={() => {
            setOpen(null);
            void load();
          }}
        />
      )}
    </Page>
  );
}

function BroadcastEditModal({ list, onClose, onSaved }: { list: Broadcast | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(list?.name ?? '');
  const [ids, setIds] = useState<string[]>(list?.recipientIds ?? []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (list) await api(`/broadcast-lists/${list.id}`, { method: 'PATCH', body: { name, recipientIds: ids } });
      else await api('/broadcast-lists', { body: { name, recipientIds: ids } });
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={list ? 'Liste bearbeiten' : 'Neue Broadcast-Liste'}
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || !name.trim() || !ids.length} onClick={() => void save()}>
          Speichern
        </button>
      }
    >
      <div className="field">
        <input className="input" placeholder="Name der Liste" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </div>
      <PeoplePicker selected={ids} onChange={setIds} />
    </Modal>
  );
}

function BroadcastSendModal({ list, onClose, onEdit, onDeleted }: { list: Broadcast; onClose: () => void; onEdit: () => void; onDeleted: () => void }) {
  const profiles = useChats((s) => s.profiles);
  const [text, setText] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setSending('0');
    try {
      const chats = await api<{ userId: string; chatId: string }[]>(`/broadcast-lists/${list.id}/chats`, { body: {} });
      let n = 0;
      for (const c of chats) {
        await sendContent(c.chatId, { type: 'text', text: body });
        setSending(`${++n}/${chats.length}`);
      }
      const skipped = list.recipientIds.length - chats.length;
      toast(`An ${chats.length} Empfänger gesendet${skipped > 0 ? ` (${skipped} haben deine Nummer nicht gespeichert)` : ''}`, 'success');
      setText('');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setSending(null);
    }
  };
  return (
    <Modal title={list.name} onClose={onClose}>
      <div className="chips" style={{ flexWrap: 'wrap', padding: 0 }}>
        {list.recipientIds.map((id) => (
          <span key={id} className="chip">
            {profileName(profiles[id], 'Kontakt')}
          </span>
        ))}
      </div>
      <textarea className="textarea" rows={4} placeholder="Nachricht an alle Empfänger" value={text} onChange={(e) => setText(e.target.value)} style={{ marginTop: 12 }} />
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
        <div className="row">
          <button className="btn ghost small" onClick={onEdit}>
            Bearbeiten
          </button>
          <button
            className="btn ghost small danger"
            onClick={async () => {
              if (!(await confirmDialog('Liste löschen?', undefined, { danger: true, confirmLabel: 'Löschen' }))) return;
              await api(`/broadcast-lists/${list.id}`, { method: 'DELETE' });
              onDeleted();
            }}
          >
            <Trash2 size={15} /> Löschen
          </button>
        </div>
        <button className="btn" disabled={!text.trim() || sending !== null} onClick={() => void send()}>
          {sending !== null ? (
            <>
              <Spinner size={16} /> {sending}
            </>
          ) : (
            <>
              <Send size={16} /> Senden
            </>
          )}
        </button>
      </div>
    </Modal>
  );
}

/* ───────────── Contacts ───────────── */

export function ContactsSettings() {
  const nav = useNavigate();
  const { list, loaded, load } = useContacts();
  const [query, setQuery] = useState('');
  const [add, setAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!loaded) void load().catch(() => {});
  }, []);
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => list.filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q)), [list, q]);
  const invite = async (c?: Contact) => {
    const { text } = await api<{ text: string }>('/contacts/invite-text');
    if (c && /Android|iPhone|iPad/i.test(navigator.userAgent)) location.href = `sms:${c.phone}?body=${encodeURIComponent(text)}`;
    else if (navigator.share) await navigator.share({ text }).catch(() => {});
    else {
      await navigator.clipboard.writeText(text);
      toast('Einladungstext kopiert', 'success');
    }
  };
  const remove = async (c: Contact) => {
    if (!(await confirmDialog(`${c.name} löschen?`, 'Der Kontakt wird aus deinem Verda-Adressbuch entfernt.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/contacts/${encodeURIComponent(c.phone)}`, { method: 'DELETE' });
    void load();
  };
  const exportVcf = () => {
    const vcf = list.map((c) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${c.name}\r\nTEL:${c.phone}\r\nEND:VCARD`).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([vcf], { type: 'text/vcard' }));
    a.download = 'verda-kontakte.vcf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  return (
    <Page title="Kontakte">
      <div className="search">
        <Search size={17} />
        <input placeholder="Kontakte durchsuchen" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && (
          <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setQuery('')} aria-label="Suche leeren">
            <X size={16} />
          </button>
        )}
      </div>
      <Section>
        <SettingRow icon={<UserPlus size={20} />} title="Neuer Kontakt" onClick={() => setAdd(true)} />
        <SettingRow
          icon={busy ? <Spinner size={20} /> : <Download size={20} />}
          title="Kontakte importieren"
          sub="Aus dem Adressbuch des Geräts (falls unterstützt) oder aus einer vCard-Datei (.vcf). Nur Nummern werden übertragen, um registrierte Kontakte zu finden."
          onClick={
            busy
              ? undefined
              : async () => {
                  setBusy(true);
                  try {
                    const n = await importContacts();
                    if (n) toast(`${n} Kontakte importiert`, 'success');
                  } catch (e) {
                    toast(errorText(e), 'error');
                  } finally {
                    setBusy(false);
                  }
                }
          }
        />
        {list.length > 0 && <SettingRow icon={<Share2 size={20} />} title="Als vCard exportieren" onClick={exportVcf} />}
        <SettingRow icon={<Users size={20} />} title="Freunde einladen" onClick={() => void invite()} />
      </Section>
      <Section title={`${shown.length} Kontakte`}>
        {!loaded ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          shown.map((c) => (
            <div key={c.phone} className="list-item">
              <Avatar name={c.name} url={c.profile?.avatarThumbUrl ?? c.profile?.avatarUrl} id={c.userId ?? c.phone} size={42} />
              <div className="body">
                <div className="line1">
                  <span className="name">
                    {c.name} {c.isFavorite && <Heart size={12} fill="currentColor" color="var(--danger)" />}
                  </span>
                </div>
                <div className="line2">
                  <span className="preview">{c.userId ? c.profile?.about || c.phone : `${c.phone} · nicht auf Verda`}</span>
                </div>
              </div>
              {c.userId ? (
                <button
                  className="icon-btn brand"
                  aria-label="Nachricht"
                  onClick={async () => {
                    const id = await openDirectChat(c.userId!);
                    if (id) nav(`/chats/${id}`);
                  }}
                >
                  <MessageSquare size={18} />
                </button>
              ) : (
                <button className="btn small secondary" onClick={() => void invite(c)}>
                  Einladen
                </button>
              )}
              <button className="icon-btn" aria-label={c.isFavorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten'} onClick={() => void saveContact(c.phone, c.name, { isFavorite: !c.isFavorite })}>
                <Heart size={17} fill={c.isFavorite ? 'currentColor' : 'none'} />
              </button>
              <button className="icon-btn danger" aria-label="Kontakt löschen" onClick={() => void remove(c)}>
                <Trash2 size={17} />
              </button>
            </div>
          ))
        )}
      </Section>
      {add && <AddContactModal onClose={() => setAdd(false)} onDone={() => setAdd(false)} />}
    </Page>
  );
}

/* ───────────── Inbox (system notifications) ───────────── */

interface Notice {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: any;
  readAt: string | null;
  createdAt: string;
  system: boolean;
}

export function InboxSettings() {
  const [list, setList] = useState<Notice[] | null>(null);
  const load = () => api<Notice[]>('/notifications').then(setList, () => setList([]));
  useEffect(() => {
    void load().then(() => api('/notifications/read', { body: {} }).then(() => emit('notifications:changed')).catch(() => {}));
    return on('notifications:changed', () => void api<Notice[]>('/notifications').then(setList, () => {}));
  }, []);
  return (
    <Page
      title="Mitteilungen"
      actions={
        <button className="icon-btn" aria-label="Alle als gelesen markieren" onClick={() => void api('/notifications/read', { body: {} }).then(() => emit('notifications:changed'))}>
          <CheckCheck size={20} />
        </button>
      }
    >
      {list === null ? (
        <div className="center pad">
          <Spinner />
        </div>
      ) : list.length === 0 ? (
        <EmptyState title="Keine Mitteilungen" text="Hier erscheinen Hinweise zu deinem Konto, Ergebnisse von Meldungen und Ankündigungen." />
      ) : (
        list.map((n) => (
          <div key={n.id} className="card" style={{ margin: '10px 12px', borderLeft: n.readAt ? undefined : '3px solid var(--brand)' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>{n.title}</b>
              <span className="tiny muted">{relTime(n.createdAt)}</span>
            </div>
            {n.body && <p className="small" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{n.body}</p>}
            {n.system && <div className="tiny muted" style={{ marginTop: 4 }}>Ankündigung an alle Nutzer</div>}
          </div>
        ))
      )}
    </Page>
  );
}

/* ───────────── Help & support ───────────── */

interface Ticket {
  id: string;
  kind: string;
  subject: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  messages?: { id: string; body: string; isStaff: boolean; createdAt: string }[];
}

const KIND_LABEL: Record<string, string> = { support: 'Hilfe', bug: 'Fehler', complaint: 'Beschwerde', feedback: 'Feedback' };
const STATUS_LABEL: Record<string, string> = { open: 'Offen', pending: 'Wartet auf dich', answered: 'Beantwortet', closed: 'Geschlossen', resolved: 'Gelöst' };

const FAQ: [string, string][] = [
  ['Wie sicher sind meine Nachrichten?', 'Private Chats und Gruppen sind Ende-zu-Ende-verschlüsselt. Nur du und deine Gesprächspartner können sie lesen – nicht Verda und keine Administratoren. Prüfe die Sicherheitsnummer in den Kontaktinfos, um sicherzugehen.'],
  ['Wie übertrage ich meine Chats auf ein neues Gerät?', 'Verknüpfe das neue Gerät per QR-Code (Einstellungen → Verknüpfte Geräte) und wähle „Übertragen“. Alternativ: Chat-Backup erstellen und auf dem neuen Gerät wiederherstellen.'],
  ['Ich habe meine PIN vergessen.', 'Wenn du eine E-Mail-Adresse hinterlegt hast, kannst du bei der Anmeldung einen Link zum Zurücksetzen anfordern. Ohne E-Mail ist eine Anmeldung erst nach 7 Tagen ohne PIN möglich.'],
  ['Warum erhalte ich keine Benachrichtigungen?', 'Prüfe unter Einstellungen → Benachrichtigungen, ob Push aktiviert ist, und ob dein Browser/Betriebssystem Benachrichtigungen für Verda erlaubt. Push funktioniert nur, wenn der Server-Betreiber die Push-Schlüssel eingerichtet hat.'],
  ['Wie melde ich Spam oder Missbrauch?', 'Öffne den Chat, tippe auf den Namen und wähle „Melden“. Standardmäßig werden nur Metadaten übermittelt; du kannst freiwillig die letzten Nachrichten anhängen.'],
  ['Kann die KI meine Chats lesen?', 'Nein. Der KI-Assistent erhält nur Inhalte, die du ihm direkt schreibst oder ausdrücklich freigibst (z. B. eine Nachricht zum Übersetzen). Du siehst vorher immer, was übermittelt wird.'],
];

export function HelpSettings() {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [newTicket, setNewTicket] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [faq, setFaq] = useState<number | null>(null);
  const load = () => api<Ticket[]>('/support/tickets').then(setTickets, () => setTickets([]));
  useEffect(() => {
    void load();
    return on('ws:support:reply', () => void load());
  }, []);
  return (
    <Page title="Hilfe">
      <Section title="Häufige Fragen">
        {FAQ.map(([q, a], i) => (
          <div key={q}>
            <SettingRow title={q} onClick={() => setFaq(faq === i ? null : i)} />
            {faq === i && <p className="small muted" style={{ padding: '0 18px 12px', margin: 0, lineHeight: 1.55 }}>{a}</p>}
          </div>
        ))}
      </Section>
      <Section title="Kontakt">
        <SettingRow icon={<LifeBuoy size={20} />} title="Support kontaktieren" sub="Frage zu deinem Konto oder zur Nutzung" onClick={() => setNewTicket('support')} />
        <SettingRow icon={<Bug size={20} />} title="Fehler melden" sub="Gerätedaten (App-Version, Browser) werden mitgesendet – keine Nachrichten" onClick={() => setNewTicket('bug')} />
        <SettingRow icon={<Megaphone size={20} />} title="Beschwerde einreichen" onClick={() => setNewTicket('complaint')} />
        <SettingRow icon={<Heart size={20} />} title="Feedback geben" onClick={() => setNewTicket('feedback')} />
      </Section>
      <Section title="Meine Anfragen">
        {tickets === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : tickets.length === 0 ? (
          <p className="small muted" style={{ padding: '4px 18px 12px' }}>Noch keine Anfragen.</p>
        ) : (
          tickets.map((t) => <SettingRow key={t.id} title={t.subject} sub={`${KIND_LABEL[t.kind] ?? t.kind} · ${STATUS_LABEL[t.status] ?? t.status} · ${relTime(t.updatedAt ?? t.createdAt)}`} onClick={() => setOpen(t.id)} />)
        )}
      </Section>
      {newTicket && (
        <NewTicketModal
          kind={newTicket}
          onClose={() => setNewTicket(null)}
          onCreated={(id) => {
            setNewTicket(null);
            void load();
            setOpen(id);
          }}
        />
      )}
      {open && <TicketModal id={open} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </Page>
  );
}

function NewTicketModal({ kind, onClose, onCreated }: { kind: string; onClose: () => void; onCreated: (id: string) => void }) {
  const config = useApp((s) => s.config);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/support/tickets', {
        body: {
          kind,
          subject,
          body,
          meta: { appVersion: config?.version, platform: (navigator as any).userAgentData?.platform ?? navigator.platform, userAgent: navigator.userAgent.slice(0, 400), screen: `${screen.width}x${screen.height}` },
        },
      });
      toast('Anfrage gesendet', 'success');
      onCreated(r.id);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={{ support: 'Support kontaktieren', bug: 'Fehler melden', complaint: 'Beschwerde', feedback: 'Feedback' }[kind]}
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || subject.trim().length < 3 || !body.trim()} onClick={() => void submit()}>
          {busy ? <Spinner size={18} /> : 'Senden'}
        </button>
      }
    >
      <div className="field">
        <label>Betreff</label>
        <input className="input" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label>{kind === 'bug' ? 'Was ist passiert? Was hast du erwartet?' : 'Beschreibung'}</label>
        <textarea className="textarea" rows={6} value={body} maxLength={8000} onChange={(e) => setBody(e.target.value)} />
      </div>
      <p className="tiny muted">Teile niemals deine PIN, Bestätigungscodes oder Wiederherstellungsschlüssel – auch nicht mit dem Support.</p>
    </Modal>
  );
}

function TicketModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [t, setT] = useState<Ticket | null>(null);
  const [reply, setReply] = useState('');
  const load = () => api<Ticket>(`/support/tickets/${id}`).then(setT, (e) => toast(errorText(e), 'error'));
  useEffect(() => {
    void load();
    return on('ws:support:reply', () => void load());
  }, [id]);
  const send = async () => {
    await api(`/support/tickets/${id}/messages`, { body: { body: reply } }).catch((e) => toast(errorText(e), 'error'));
    setReply('');
    void load();
    onChanged();
  };
  return (
    <Modal title={t?.subject ?? 'Anfrage'} onClose={onClose} wide>
      {!t ? (
        <Spinner />
      ) : (
        <div className="col">
          <div className="tiny muted">
            {KIND_LABEL[t.kind]} · {STATUS_LABEL[t.status] ?? t.status} · erstellt {relTime(t.createdAt)}
          </div>
          {t.messages?.map((m) => (
            <div key={m.id} className="card" style={{ alignSelf: m.isStaff ? 'flex-start' : 'flex-end', maxWidth: '85%', background: m.isStaff ? undefined : 'var(--bubble-out)' }}>
              <div className="tiny muted">{m.isStaff ? 'Verda-Support' : 'Du'} · {relTime(m.createdAt)}</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            </div>
          ))}
          {t.status !== 'closed' ? (
            <>
              <textarea className="textarea" rows={3} placeholder="Antwort schreiben" value={reply} onChange={(e) => setReply(e.target.value)} />
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <button
                  className="btn ghost small"
                  onClick={async () => {
                    await api(`/support/tickets/${id}/close`, { body: {} });
                    void load();
                    onChanged();
                  }}
                >
                  Anfrage schließen
                </button>
                <button className="btn" disabled={!reply.trim()} onClick={() => void send()}>
                  <Send size={16} /> Senden
                </button>
              </div>
            </>
          ) : (
            <p className="small muted">Diese Anfrage ist geschlossen. Schreibe eine neue Nachricht, um sie wieder zu öffnen.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ───────────── Parental controls ───────────── */

interface GuardianLink {
  userId: string;
  name: string | null;
  status: string;
  restrictions: { aiDisabled?: boolean; contactsOnly?: boolean; channelsDisabled?: boolean };
}

export function GuardianSettings() {
  const me = useApp((s) => s.me)!;
  const [data, setData] = useState<{ guardians: GuardianLink[]; children: GuardianLink[] } | null>(null);
  const [phone, setPhone] = useState('');
  const load = () => api('/me/guardian').then(setData, () => setData({ guardians: [], children: [] }));
  useEffect(() => {
    void load();
    return on('ws:notification', () => void load());
  }, []);
  const act = async (childId: string, action: 'accept' | 'revoke' | 'update', restrictions?: GuardianLink['restrictions']) => {
    await api(`/me/guardian/${childId}`, { body: { action, restrictions } }).catch((e) => toast(errorText(e), 'error'));
    void load();
  };
  const r = me.restrictions;
  return (
    <Page title="Elternkontrolle">
      <p className="small muted" style={{ padding: '12px 16px 0', lineHeight: 1.5 }}>
        Ein Konto (z. B. eines Kindes) kann eine erziehungsberechtigte Person einladen. Diese kann Einschränkungen festlegen – sie kann aber <b>keine Nachrichten lesen</b>: Chats bleiben Ende-zu-Ende-verschlüsselt.
      </p>
      {r && (
        <div className="notice warn" style={{ margin: 12 }}>
          Für dein Konto gelten Einschränkungen: {[r.aiDisabled && 'KI-Assistent deaktiviert', r.contactsOnly && 'nur Nachrichten von Kontakten', r.channelsDisabled && 'Kanäle deaktiviert'].filter(Boolean).join(', ') || 'keine'}
        </div>
      )}
      <Section title="Meine Erziehungsberechtigten">
        {data?.guardians.map((g) => (
          <SettingRow key={g.userId} icon={<Baby size={20} />} title={g.name ?? 'Unbekannt'} sub={g.status === 'active' ? 'Aktiv' : g.status === 'pending' ? 'Einladung ausstehend' : 'Beendet'} />
        ))}
        <div className="setting">
          <input className="input" type="tel" placeholder="Telefonnummer der erziehungsberechtigten Person" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button
            className="btn small"
            disabled={phone.replace(/\D/g, '').length < 5}
            onClick={async () => {
              try {
                await api('/me/guardian/invite', { body: { guardianPhone: phone } });
                toast('Einladung gesendet', 'success');
                setPhone('');
                void load();
              } catch (e) {
                toast(errorText(e), 'error');
              }
            }}
          >
            Einladen
          </button>
        </div>
      </Section>
      <Section title="Konten, die ich betreue">
        {data === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : data.children.length === 0 ? (
          <p className="small muted" style={{ padding: '4px 18px 12px' }}>Niemand hat dich als erziehungsberechtigte Person eingeladen.</p>
        ) : (
          data.children.map((c) => (
            <div key={c.userId} className="card" style={{ margin: '8px 12px' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b>{c.name ?? 'Unbekannt'}</b>
                <span className="tag">{c.status === 'active' ? 'Aktiv' : c.status === 'pending' ? 'Anfrage' : 'Beendet'}</span>
              </div>
              {c.status === 'pending' && (
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn small" onClick={() => void act(c.userId, 'accept')}>
                    Annehmen
                  </button>
                  <button className="btn small ghost" onClick={() => void act(c.userId, 'revoke')}>
                    Ablehnen
                  </button>
                </div>
              )}
              {c.status === 'active' && (
                <>
                  {(
                    [
                      ['aiDisabled', 'KI-Assistent deaktivieren'],
                      ['contactsOnly', 'Nur Nachrichten und Anrufe von Kontakten'],
                      ['channelsDisabled', 'Kanäle deaktivieren'],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="row small" style={{ justifyContent: 'space-between', padding: '6px 0' }}>
                      {label}
                      <Toggle
                        on={!!c.restrictions?.[k]}
                        onChange={(v) => void act(c.userId, 'update', { aiDisabled: !!c.restrictions?.aiDisabled, contactsOnly: !!c.restrictions?.contactsOnly, channelsDisabled: !!c.restrictions?.channelsDisabled, [k]: v })}
                      />
                    </label>
                  ))}
                  <button className="btn small ghost danger" onClick={() => void act(c.userId, 'revoke')}>
                    Betreuung beenden
                  </button>
                </>
              )}
            </div>
          ))
        )}
      </Section>
    </Page>
  );
}
