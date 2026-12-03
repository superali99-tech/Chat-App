import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, MessageSquare, Plus, Search, Tags, Trash2, Users } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { openDirectChat } from '../../lib/chatActions';
import { fmtDate, fmtNum, listTime, profileName } from '../../lib/format';
import { toast } from '../../lib/store';
import { Avatar, EmptyState, Modal, Spinner, confirmDialog } from '../../components/ui';
import { Chips, KV, LoadError, Loading, useLoad } from '../admin/common';
import { useBiz } from './BusinessApp';
import type { Customer, Label } from './types';

/** label colours to choose from; a label always shows its name too, the colour is only a visual aid */
const LABEL_COLORS: [string, string][] = [
  ['#25a36f', 'Grün'],
  ['#2f7de1', 'Blau'],
  ['#8b5cf6', 'Violett'],
  ['#e0457b', 'Pink'],
  ['#e5484d', 'Rot'],
  ['#f08c00', 'Orange'],
  ['#c9a400', 'Gelb'],
  ['#0f9fa8', 'Türkis'],
  ['#6b7280', 'Grau'],
];

export function LabelTag({ label }: { label: Label }) {
  return (
    <span className="tag label-tag">
      <i style={{ background: label.color }} aria-hidden />
      {label.name}
    </span>
  );
}

export default function Customers() {
  const { role } = useBiz();
  const list = useLoad(() => api<Customer[]>('/business/customers'), []);
  const labels = useLoad(() => api<Label[]>('/business/labels'), []);
  const [q, setQ] = useState('');
  const [label, setLabel] = useState('all');
  const [open, setOpen] = useState<Customer | null>(null);
  const [manage, setManage] = useState(false);
  const byId = useMemo(() => new Map((labels.data ?? []).map((l) => [l.id, l])), [labels.data]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (list.data ?? []).filter((c) => {
      if (label !== 'all' && !c.labels.includes(label)) return false;
      if (!term) return true;
      const p = c.profile;
      return [profileName(p, ''), p?.phone ?? '', p?.username ?? '', c.note].some((s) => s.toLowerCase().includes(term));
    });
  }, [list.data, q, label]);

  const err = list.error ?? labels.error;
  return (
    <div className="admin-page">
      <div className="admin-filters">
        <div className="search grow" style={{ margin: 0, minWidth: 200 }}>
          <Search size={17} />
          <input placeholder="Name, Nummer oder Notiz" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Kunden durchsuchen" />
        </div>
        {role !== 'agent' && (
          <button className="btn secondary small" onClick={() => setManage(true)}>
            <Tags size={15} /> Labels verwalten
          </button>
        )}
      </div>
      {!!labels.data?.length && (
        <Chips
          label="Nach Label filtern"
          value={label}
          onChange={setLabel}
          options={[
            { value: 'all', label: 'Alle' },
            ...labels.data.map((l) => ({ value: l.id, label: `${l.name} (${(list.data ?? []).filter((c) => c.labels.includes(l.id)).length})` })),
          ]}
        />
      )}
      {err && <LoadError error={err} retry={() => (list.reload(), labels.reload())} />}
      {!list.data && !err && <Loading />}
      {list.data && !rows.length && (
        <EmptyState
          icon={<Users size={36} />}
          title={list.data.length ? 'Keine Treffer' : 'Noch keine Kunden'}
          text={list.data.length ? 'Niemand passt zur Suche oder zum Filter.' : 'Wer deinem Unternehmen schreibt oder bestellt, erscheint hier. Du kannst Notizen und Labels vergeben.'}
        />
      )}
      {!!rows.length && (
        <div className={`table-wrap${list.loading ? ' refreshing' : ''}`}>
          <table className="table hover">
            <thead>
              <tr>
                <th>Kunde</th>
                <th>Labels</th>
                <th className="num">Bestellungen</th>
                <th>Letzter Kontakt</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const name = c.profile ? profileName(c.profile) : 'Gelöschtes Konto';
                return (
                  <tr key={c.userId} onClick={() => setOpen(c)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(c)}>
                    <td>
                      <div className="row" style={{ gap: 10 }}>
                        <Avatar name={name} url={c.profile?.avatarThumbUrl ?? c.profile?.avatarUrl} id={c.userId} size={32} />
                        <div style={{ minWidth: 0 }}>
                          <div className="ellipsis">{name}</div>
                          {c.note && <div className="tiny muted ellipsis" style={{ maxWidth: 260 }}>{c.note}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="wrap">
                      {c.labels.map((id) => byId.get(id)).filter(Boolean).map((l) => <LabelTag key={l!.id} label={l!} />)}
                    </td>
                    <td className="num">{fmtNum(c.orders)}</td>
                    <td className="nowrap muted">{listTime(c.lastContactAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <CustomerModal
          customer={open}
          labels={labels.data ?? []}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            list.reload();
          }}
        />
      )}
      {manage && (
        <LabelsModal
          labels={labels.data ?? []}
          onClose={() => setManage(false)}
          onChanged={() => {
            labels.reload();
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function CustomerModal({ customer: c, labels, onClose, onSaved }: { customer: Customer; labels: Label[]; onClose: () => void; onSaved: () => void }) {
  const nav = useNavigate();
  const [note, setNote] = useState(c.note);
  const [sel, setSel] = useState<string[]>(c.labels.filter((id) => labels.some((l) => l.id === id)));
  const [busy, setBusy] = useState(false);
  const name = c.profile ? profileName(c.profile) : 'Gelöschtes Konto';
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const save = async () => {
    setBusy(true);
    try {
      await api(`/business/customers/${c.userId}`, { method: 'PATCH', body: { note, labels: sel } });
      toast('Gespeichert', 'success');
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const chat = async () => {
    const id = await openDirectChat(c.userId);
    if (id) nav(`/chats/${id}`);
  };

  return (
    <Modal
      title={name}
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={busy} onClick={() => void save()}>
            {busy && <Spinner size={16} />} Speichern
          </button>
        </>
      }
    >
      <div className="row" style={{ gap: 12, marginBottom: 12 }}>
        <Avatar name={name} url={c.profile?.avatarThumbUrl ?? c.profile?.avatarUrl} id={c.userId} size={48} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis">
            <b>{name}</b>
          </div>
          {c.profile?.phone && <div className="small muted">{c.profile.phone}</div>}
        </div>
        {c.profile && !c.profile.deleted && (
          <button className="btn secondary small" onClick={() => void chat()}>
            <MessageSquare size={15} /> Chat
          </button>
        )}
      </div>
      <KV
        rows={[
          ['Erster Kontakt', fmtDate(c.firstContactAt)],
          ['Letzter Kontakt', listTime(c.lastContactAt)],
          ['Bestellungen', fmtNum(c.orders)],
        ]}
      />
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="cu-note">Notiz (nur für dein Team sichtbar)</label>
        <textarea id="cu-note" className="textarea" rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Lieblingsprodukte, Lieferhinweise …" />
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="small" style={{ marginBottom: 6 }}>
          Labels
        </legend>
        {!labels.length ? (
          <p className="small muted" style={{ margin: 0 }}>
            Noch keine Labels angelegt.
          </p>
        ) : (
          <div className="label-picker">
            {labels.map((l) => (
              <button key={l.id} className={`chip${sel.includes(l.id) ? ' active' : ''}`} role="checkbox" aria-checked={sel.includes(l.id)} onClick={() => toggle(l.id)} disabled={!sel.includes(l.id) && sel.length >= 20}>
                <i className="label-dot" style={{ background: l.color }} aria-hidden />
                {l.name}
                {sel.includes(l.id) && <Check size={14} aria-hidden />}
              </button>
            ))}
          </div>
        )}
      </fieldset>
    </Modal>
  );
}

function LabelsModal({ labels, onClose, onChanged }: { labels: Label[]; onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_COLORS[0][0]);
  const [busy, setBusy] = useState(false);
  const exists = labels.some((l) => l.name.toLowerCase() === name.trim().toLowerCase());

  const add = async () => {
    setBusy(true);
    try {
      await api('/business/labels', { body: { name: name.trim(), color } });
      setName('');
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (l: Label) => {
    if (!(await confirmDialog(`Label „${l.name}“ löschen?`, 'Das Label wird bei allen Kunden entfernt.', { danger: true, confirmLabel: 'Löschen' }))) return;
    try {
      await api(`/business/labels/${l.id}`, { method: 'DELETE' });
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <Modal title="Labels verwalten" onClose={onClose} footer={<button className="btn" onClick={onClose}>Fertig</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Mit Labels ordnest du Kunden, z. B. „Neukunde“, „Stammkunde“ oder „Rückruf“. Labels sieht nur dein Team.
      </p>
      {!!labels.length && (
        <ul className="plain-list">
          {labels.map((l) => (
            <li key={l.id} className="row">
              <span className="grow">
                <LabelTag label={l} />
              </span>
              <button className="icon-btn" onClick={() => void remove(l)} aria-label={`Label ${l.name} löschen`}>
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="col"
        style={{ gap: 8, marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !exists) void add();
        }}
      >
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="lb-name">Neues Label</label>
          <input id="lb-name" className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          {exists && <span className="hint danger-text">Ein Label mit diesem Namen gibt es schon.</span>}
        </div>
        <div className="color-picker" role="radiogroup" aria-label="Farbe">
          {LABEL_COLORS.map(([c, n]) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={n} title={n} className={color === c ? 'active' : ''} style={{ background: c }} onClick={() => setColor(c)}>
              {color === c && <Check size={14} />}
            </button>
          ))}
        </div>
        <button className="btn small" style={{ alignSelf: 'flex-start' }} disabled={busy || !name.trim() || exists || labels.length >= 100}>
          <Plus size={15} /> Label anlegen
        </button>
      </form>
    </Modal>
  );
}
