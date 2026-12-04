import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Megaphone, MessageCircle, Paperclip, Pencil, Phone, Plus, Search, Send, Star, StarOff, Trash2, UserPlus } from 'lucide-react';
import { api, errorText, cachedGet, ApiError } from '../../../lib/api';
import { starredMessages } from '../../../lib/db';
import { chatTitle, listTime, previewText, profileName, senderName } from '../../../lib/format';
import { setStarred, sendContent } from '../../../lib/messaging';
import { sendMedia } from '../../../lib/media';
import { importContacts, saveContact, useContacts, type Contact } from '../../../lib/contacts';
import { openDirectChat } from '../../../lib/chatActions';
import { startCall } from '../../calls/CallLayer';
import { toast, useChats } from '../../../lib/store';
import type { LocalMessage } from '../../../lib/types';
import { Avatar, EmptyState, Menu, Modal, Spinner, confirmDialog, promptDialog, useMenu, SkeletonList } from '../../../components/ui';
import { AddContactModal, PeoplePicker } from '../../chats/NewChat';
import { Note } from './common';

/* ───────────── Markierte Nachrichten ───────────── */

export function StarredSection() {
  const nav = useNavigate();
  const [list, setList] = useState<LocalMessage[] | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => void starredMessages().then(setList), []);
  useEffect(load, [load]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list ?? []).filter((m) => !t || `${previewText(m)} ${chatTitle(m.chatId)}`.toLowerCase().includes(t));
  }, [list, q]);
  const unstar = async (m: LocalMessage) => {
    await setStarred(m.chatId, [m.id], false);
    load();
  };
  const unstarAll = async () => {
    if (!list?.length || !(await confirmDialog('Alle Markierungen entfernen?', undefined, { confirmLabel: 'Entfernen', danger: true }))) return;
    const byChat = new Map<string, string[]>();
    for (const m of list) byChat.set(m.chatId, [...(byChat.get(m.chatId) ?? []), m.id]);
    for (const [chatId, ids] of byChat) await setStarred(chatId, ids, false);
    load();
  };
  return (
    <div className="settings-page">
      <div className="row" style={{ padding: '8px 12px 0' }}>
        <div className="search" style={{ flex: 1, margin: 0 }}>
          <Search size={17} />
          <input placeholder="Markierte Nachrichten durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!!list?.length && (
          <button className="icon-btn" onClick={() => void unstarAll()} title="Alle Markierungen entfernen" aria-label="Alle Markierungen entfernen">
            <StarOff size={19} />
          </button>
        )}
      </div>
      {!list && <SkeletonList rows={3} avatar={false} />}
      {list && !list.length && <EmptyState icon={<Star size={36} />} title="Keine markierten Nachrichten" text="Halte eine Nachricht gedrückt (oder Rechtsklick) und wähle „Markieren“, um sie hier wiederzufinden." />}
      <div className="settings-group">
        {shown.map((m) => (
          <div key={m.id} className="list-item starred-item" role="button" tabIndex={0} onClick={() => nav(`/chats/${m.chatId}?m=${m.id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/chats/${m.chatId}?m=${m.id}`)}>
            <Star size={18} color="var(--brand)" />
            <div className="body">
              <div className="tiny muted">
                {senderName(m.senderId)} → {chatTitle(m.chatId)} · {listTime(m.ts)}
              </div>
              <div className="ellipsis">{previewText(m)}</div>
            </div>
            <button
              className="icon-btn"
              onClick={(e) => {
                e.stopPropagation();
                void unstar(m);
              }}
              aria-label="Markierung entfernen"
            >
              <StarOff size={17} />
            </button>
          </div>
        ))}
      </div>
      <Note>Markierungen werden zwischen deinen Geräten synchronisiert.</Note>
    </div>
  );
}

/* ───────────── Broadcast-Listen ───────────── */

interface BroadcastList {
  id: string;
  name: string;
  recipientIds: string[];
  createdAt: string;
}

function EditBroadcastModal({ list, onClose, onSaved }: { list: BroadcastList | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(list?.name ?? '');
  const [sel, setSel] = useState<string[]>(list?.recipientIds ?? []);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (list) await api(`/broadcast-lists/${list.id}`, { method: 'PATCH', body: { name: name.trim(), recipientIds: sel } });
      else await api('/broadcast-lists', { body: { name: name.trim(), recipientIds: sel } });
      onSaved();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={list ? 'Broadcast-Liste bearbeiten' : 'Neue Broadcast-Liste'}
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || !name.trim() || !sel.length} onClick={() => void save()}>
          {busy && <Spinner size={16} />} Speichern ({sel.length})
        </button>
      }
    >
      <input className="input" placeholder="Name der Liste" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} style={{ marginBottom: 10 }} />
      <PeoplePicker selected={sel} onChange={setSel} />
    </Modal>
  );
}

function SendBroadcastModal({ list, onClose }: { list: BroadcastList; onClose: () => void }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const send = async () => {
    setBusy(true);
    try {
      const targets = await api<{ userId: string; chatId: string }[]>(`/broadcast-lists/${list.id}/chats`, { method: 'POST' });
      if (!targets.length) {
        toast('Niemand auf der Liste hat deine Nummer gespeichert – Broadcasts erreichen nur Personen, die dich als Kontakt haben.', 'error');
        return;
      }
      for (const t of targets) {
        for (const f of files) await sendMedia(t.chatId, f, { caption: files.length === 1 ? text.trim() || undefined : undefined });
        if (text.trim() && files.length !== 1) await sendContent(t.chatId, { type: 'text', text: text.trim() });
      }
      const skipped = list.recipientIds.length - targets.length;
      toast(`An ${targets.length} Empfänger gesendet${skipped ? ` (${skipped} haben dich nicht als Kontakt gespeichert)` : ''}`, 'success');
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`An „${list.name}“ senden`}
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || (!text.trim() && !files.length)} onClick={() => void send()}>
          {busy ? <Spinner size={16} /> : <Send size={16} />} Senden
        </button>
      }
    >
      <div className="col">
        <textarea className="textarea" rows={4} placeholder="Nachricht" value={text} onChange={(e) => setText(e.target.value)} autoFocus maxLength={65536} />
        <div className="row wrap">
          <button className="btn secondary small" onClick={() => fileRef.current?.click()}>
            <Paperclip size={16} /> Datei anhängen
          </button>
          {files.map((f, i) => (
            <span key={i} className="chip" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
              {f.name} ✕
            </span>
          ))}
        </div>
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, 10))} />
        <p className="tiny muted" style={{ margin: 0 }}>
          Jeder Empfänger erhält die Nachricht als Einzelnachricht von dir, für jedes Gerät einzeln verschlüsselt. Antworten erscheinen im jeweiligen Einzelchat.
        </p>
      </div>
    </Modal>
  );
}

export function BroadcastsSection() {
  const [lists, setLists] = useState<BroadcastList[] | null>(() => cachedGet('/broadcast-lists') ?? null);
  const [edit, setEdit] = useState<BroadcastList | null | 'new'>(null);
  const [send, setSend] = useState<BroadcastList | null>(null);
  const profiles = useChats((s) => s.profiles);
  const menu = useMenu<BroadcastList>();
  const load = useCallback(() => {
    api<BroadcastList[]>('/broadcast-lists', { cache: true })
      .then(setLists)
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
        setLists((l) => l ?? []);
      });
  }, []);
  useEffect(load, [load]);
  const remove = async (l: BroadcastList) => {
    if (!(await confirmDialog(`„${l.name}“ löschen?`, 'Bereits gesendete Nachrichten bleiben in den Einzelchats erhalten.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/broadcast-lists/${l.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <div className="settings-page">
      <button className="list-item" onClick={() => setEdit('new')}>
        <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--grad)', color: '#fff' }}>
          <Plus size={22} />
        </div>
        <div className="body">
          <div className="name">Neue Broadcast-Liste</div>
          <div className="preview">Eine Nachricht an mehrere Kontakte auf einmal</div>
        </div>
      </button>
      {!lists && <SkeletonList rows={2} />}
      {lists?.map((l) => (
        <div key={l.id} className="list-item" role="button" tabIndex={0} onClick={() => setSend(l)} onContextMenu={(e) => menu.open(e, l)}>
          <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--brand-soft)', color: 'var(--brand)' }}>
            <Megaphone size={20} />
          </div>
          <div className="body">
            <div className="name">{l.name}</div>
            <div className="preview ellipsis">
              {l.recipientIds.length} Empfänger: {l.recipientIds.slice(0, 5).map((id) => profileName(profiles[id], '…')).join(', ')}
            </div>
          </div>
          <button
            className="icon-btn"
            onClick={(e) => {
              e.stopPropagation();
              menu.openAt(e.currentTarget, l);
            }}
            aria-label="Optionen"
          >
            <Pencil size={17} />
          </button>
        </div>
      ))}
      <Note>Nur Kontakte, die deine Nummer in ihrem Adressbuch gespeichert haben, erhalten deine Broadcast-Nachrichten. Die Empfänger sehen nicht, wer sonst auf der Liste steht.</Note>
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            { label: 'Nachricht senden', icon: <Send size={18} />, onClick: () => setSend(menu.menu!.data) },
            { label: 'Bearbeiten', icon: <Pencil size={18} />, onClick: () => setEdit(menu.menu!.data) },
            { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(menu.menu!.data) },
          ]}
        />
      )}
      {edit && <EditBroadcastModal list={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={load} />}
      {send && <SendBroadcastModal list={send} onClose={() => setSend(null)} />}
    </div>
  );
}

/* ───────────── Kontakte ───────────── */

export function ContactsSection() {
  const nav = useNavigate();
  const { list, loaded, load } = useContacts();
  const [q, setQ] = useState('');
  const [add, setAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const menu = useMenu<Contact>();
  useEffect(() => {
    void load().catch((e) => toast(errorText(e), 'error'));
  }, [load]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const l = list.filter((c) => !t || `${c.name} ${c.phone} ${c.profile?.username ?? ''}`.toLowerCase().includes(t));
    return [...l.filter((c) => c.isFavorite), ...l.filter((c) => !c.isFavorite)];
  }, [list, q]);

  const open = async (c: Contact) => {
    if (!c.userId) return invite(c);
    const id = await openDirectChat(c.userId);
    if (id) nav(`/chats/${id}`);
  };
  const invite = async (c: Contact) => {
    const r = await api<{ text: string }>('/contacts/invite-text').catch(() => ({ text: 'Lass uns auf Verda schreiben!' }));
    const body = encodeURIComponent(r.text);
    if (navigator.share) await navigator.share({ text: r.text }).catch(() => {});
    else location.href = `sms:${c.phone}?body=${body}`;
  };
  const rename = async (c: Contact) => {
    const name = await promptDialog('Kontakt umbenennen', { initial: c.name });
    if (!name) return;
    await saveContact(c.phone, name).catch((e) => toast(errorText(e), 'error'));
  };
  const fav = async (c: Contact) => {
    await saveContact(c.phone, c.name, { isFavorite: !c.isFavorite }).catch((e) => toast(errorText(e), 'error'));
  };
  const remove = async (c: Contact) => {
    if (!(await confirmDialog(`${c.name} löschen?`, 'Der Kontakt wird aus deinem Verda-Adressbuch entfernt. Chats bleiben erhalten.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/contacts/${encodeURIComponent(c.phone)}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    void load();
  };
  const doImport = async () => {
    setBusy(true);
    try {
      const n = await importContacts();
      toast(n ? `${n} Kontakte importiert` : 'Keine Kontakte importiert', n ? 'success' : 'info');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const exportVcf = () => {
    const vcf = list.map((c) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${c.name}\r\nTEL;TYPE=CELL:${c.phone}\r\nEND:VCARD`).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([vcf], { type: 'text/vcard' }));
    a.download = 'verda-kontakte.vcf';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  return (
    <div className="settings-page">
      <div className="row" style={{ padding: '8px 12px 0' }}>
        <div className="search" style={{ flex: 1, margin: 0 }}>
          <Search size={17} />
          <input placeholder="Kontakte durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="settings-group">
        <button className="setting" onClick={() => setAdd(true)}>
          <span className="ic">
            <UserPlus size={20} />
          </span>
          <span className="txt">Neuer Kontakt</span>
        </button>
        <button className="setting" disabled={busy} onClick={() => void doImport()}>
          <span className="ic">{busy ? <Spinner size={18} /> : <Download size={20} />}</span>
          <span className="txt">
            <div>Kontakte importieren</div>
            <div className="sub">Aus dem Adressbuch (Android/Chrome) oder einer vCard-Datei (.vcf)</div>
          </span>
        </button>
        {list.length > 0 && (
          <button className="setting" onClick={exportVcf}>
            <span className="ic">
              <Paperclip size={20} />
            </span>
            <span className="txt">Als vCard exportieren</span>
          </button>
        )}
      </div>
      {!loaded && <SkeletonList rows={4} />}
      {loaded && !list.length && <EmptyState title="Noch keine Kontakte" text="Füge Kontakte hinzu oder importiere dein Adressbuch, um zu sehen, wer Verda nutzt." />}
      <div className="settings-group">
        {shown.map((c) => (
          <div key={c.phone} className="list-item" role="button" tabIndex={0} onClick={() => void open(c)} onContextMenu={(e) => menu.open(e, c)}>
            <Avatar name={c.name} url={c.profile?.avatarThumbUrl ?? c.profile?.avatarUrl} id={c.userId ?? c.phone} size={42} />
            <div className="body">
              <div className="name">
                {c.name} {c.isFavorite && <Star size={13} color="var(--brand)" fill="var(--brand)" />}
              </div>
              <div className="preview ellipsis">{c.userId ? (c.profile?.about ?? c.phone) : `${c.phone} · nicht auf Verda`}</div>
            </div>
            {c.userId ? (
              <button
                className="icon-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  void startCall({ userIds: [c.userId!] }, 'audio');
                }}
                aria-label="Anrufen"
              >
                <Phone size={18} />
              </button>
            ) : (
              <button
                className="btn secondary small"
                onClick={(e) => {
                  e.stopPropagation();
                  void invite(c);
                }}
              >
                Einladen
              </button>
            )}
            <button
              className="icon-btn"
              onClick={(e) => {
                e.stopPropagation();
                menu.openAt(e.currentTarget, c);
              }}
              aria-label="Optionen"
            >
              <Pencil size={16} />
            </button>
          </div>
        ))}
      </div>
      <Note>Dein Verda-Adressbuch wird zwischen deinen Geräten synchronisiert. Beim Import werden nur Telefonnummern und Namen übertragen, um registrierte Nutzer zu erkennen.</Note>
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            ...(menu.menu.data.userId ? [{ label: 'Nachricht', icon: <MessageCircle size={18} />, onClick: () => void open(menu.menu!.data) }] : []),
            { label: menu.menu.data.isFavorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten', icon: <Star size={18} />, onClick: () => void fav(menu.menu!.data) },
            { label: 'Umbenennen', icon: <Pencil size={18} />, onClick: () => void rename(menu.menu!.data) },
            { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(menu.menu!.data) },
          ]}
        />
      )}
      {add && <AddContactModal onClose={() => setAdd(false)} onDone={() => void load()} />}
    </div>
  );
}
