/** The ways to send besides "now": with an effect, or later (Verda Plus). Opened by holding the send button. */
import { useState } from 'react';
import { CalendarClock, Clock, Moon, PartyPopper, Sun, Trash2, TriangleAlert } from 'lucide-react';
import { Modal, Spinner } from '../../components/ui';
import { EFFECTS, effectName, playEffect, type EffectId } from '../../lib/effects';
import { MAX_AHEAD_DAYS, sendPlannedNow, unplan, usePlanned, type PlannedMessage } from '../../lib/schedule';
import { openPlusUpsell, usePlus } from '../../lib/plus';
import { chatTitle, mentionText } from '../../lib/format';
import { errorText } from '../../lib/api';
import { toast } from '../../lib/store';
import { PlusCrown } from '../plus/Plus';

/** "heute, 20:00", "morgen, 08:00", "Mo., 5. Januar, 08:00" */
export function whenLabel(at: number, now = Date.now()) {
  const d = new Date(at);
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const day = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return `heute, ${time}`;
  if (days === 1) return `morgen, ${time}`;
  return `${d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' })}, ${time}`;
}

const at = (daysAhead: number, hour: number) => {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.setHours(hour, 0, 0, 0);
};

/** value of a datetime-local field, in local time */
const fieldValue = (t: number) => {
  const d = new Date(t);
  return new Date(t - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function SendOptions({ onEffect, onLater, onClose, start, noLater }: { onEffect: (e: EffectId) => void; onLater: (at: number) => Promise<void>; onClose: () => void; start?: 'later'; noLater?: boolean }) {
  const plus = usePlus();
  const [custom, setCustom] = useState(start === 'later' ? fieldValue(Date.now() + 3_600_000) : '');
  const [busy, setBusy] = useState(false);

  const later = async (t: number) => {
    if (!plus.active) return (onClose(), openPlusUpsell('schedule'));
    if (!(t > Date.now() + 30_000)) return toast('Wähle einen Zeitpunkt in der Zukunft.', 'error');
    if (t > Date.now() + MAX_AHEAD_DAYS * 86_400_000) return toast(`Höchstens ${MAX_AHEAD_DAYS} Tage im Voraus.`, 'error');
    setBusy(true);
    await onLater(t);
    setBusy(false);
  };
  const effect = (e: EffectId) => {
    onClose();
    if (plus.active) return onEffect(e);
    // without Plus: show what it would look like
    playEffect(e, true);
    openPlusUpsell('effects');
  };
  const evening = at(0, 20);
  const times = [
    { label: 'In 1 Stunde', t: Date.now() + 3_600_000, icon: <Clock size={20} /> },
    ...(evening > Date.now() + 90 * 60_000 ? [{ label: 'Heute Abend', t: evening, icon: <Moon size={20} /> }] : []),
    { label: 'Morgen früh', t: at(1, 8), icon: <Sun size={20} /> },
  ];

  return (
    <Modal
      title={
        <span className="row" style={{ gap: 8 }}>
          {start === 'later' ? 'Später senden' : 'Senden mit …'} {!plus.active && <PlusCrown size={15} />}
        </span>
      }
      onClose={onClose}
    >
      {start !== 'later' && (
        <>
          <div className="sheet-label">
            <PartyPopper size={16} /> Effekt
          </div>
          <div className="effect-grid">
            {EFFECTS.map((e) => (
              <button key={e.id} onClick={() => effect(e.id)}>
                <span aria-hidden="true">{e.emoji}</span>
                {e.name}
              </button>
            ))}
          </div>
        </>
      )}
      {!noLater && <>
      <div className="sheet-label">
        <CalendarClock size={16} /> {start === 'later' ? 'Wann soll die Nachricht ankommen?' : 'Später senden'}
      </div>
      <div className="later-list">
        {times.map((x) => (
          <button key={x.label} className="setting" disabled={busy} onClick={() => void later(x.t)}>
            <span className="ic">{x.icon}</span>
            <span className="txt">
              <div>{x.label}</div>
              <div className="sub">{whenLabel(x.t)}</div>
            </span>
          </button>
        ))}
        {!custom ? (
          <button className="setting" disabled={busy} onClick={() => setCustom(fieldValue(Date.now() + 3_600_000))}>
            <span className="ic">
              <CalendarClock size={20} />
            </span>
            <span className="txt">
              <div>Datum und Uhrzeit wählen</div>
              <div className="sub">Bis zu {MAX_AHEAD_DAYS} Tage im Voraus</div>
            </span>
          </button>
        ) : (
          <div className="later-custom">
            <input type="datetime-local" className="input" aria-label="Datum und Uhrzeit" value={custom} min={fieldValue(Date.now())} max={fieldValue(Date.now() + MAX_AHEAD_DAYS * 86_400_000)} onChange={(e) => setCustom(e.target.value)} />
            <button className="btn" disabled={busy || !custom} onClick={() => void later(new Date(custom).getTime())}>
              {busy ? <Spinner size={16} /> : <CalendarClock size={17} />} Planen
            </button>
          </div>
        )}
      </div>
      </>}
    </Modal>
  );
}

/** Thin line over the composer while messages of this chat are waiting. */
export function PlannedBar({ chatId, onEdit }: { chatId: string; onEdit: (text: string) => void }) {
  const items = usePlanned((s) => s.items);
  const [open, setOpen] = useState(false);
  const mine = items.filter((m) => m.chatId === chatId);
  if (!mine.length) return null;
  const failed = mine.some((m) => m.error);
  return (
    <>
      <button className={`planned-bar${failed ? ' failed' : ''}`} onClick={() => setOpen(true)}>
        {failed ? <TriangleAlert size={16} /> : <CalendarClock size={16} />}
        <span className="ellipsis">{mine.length === 1 ? (failed ? 'Geplante Nachricht nicht gesendet' : `Geplant für ${whenLabel(mine[0].at)}`) : `${mine.length} geplante Nachrichten`}</span>
        <b>Ansehen</b>
      </button>
      {open && <PlannedModal items={mine} onEdit={onEdit} onClose={() => setOpen(false)} />}
    </>
  );
}

export function PlannedModal({ items, onEdit, onClose, chatNames }: { items: PlannedMessage[]; onEdit?: (text: string) => void; onClose: () => void; chatNames?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = (id: string, what: () => Promise<unknown>) => async () => {
    setBusy(id);
    try {
      await what();
    } catch (e) {
      toast(errorText(e), 'error');
    }
    setBusy(null);
  };
  return (
    <Modal title="Geplante Nachrichten" onClose={onClose}>
      {!items.length && <p className="muted center" style={{ padding: '18px 0' }}>Gerade ist nichts geplant.</p>}
      <div className="planned-list">
        {items.map((m) => (
          <div key={m.id} className="planned-item">
            <div className="when">
              <CalendarClock size={15} /> <span>{whenLabel(m.at)}</span>
              {chatNames && <span className="ellipsis to">an {chatTitle(m.chatId)}</span>}
            </div>
            <div className="what">{mentionText(m.content.text ?? '')}</div>
            {m.content.effect && <div className="tiny muted">Mit Effekt: {effectName(m.content.effect)}</div>}
            {m.error ? <div className="tiny danger-text">{m.error}</div> : m.by === 'app' && <div className="tiny muted">Wird gesendet, sobald Verda um diese Zeit geöffnet ist.</div>}
            <div className="acts">
              <button className="btn small" disabled={!!busy} onClick={run(m.id, () => sendPlannedNow(m.id))}>
                {busy === m.id && <Spinner size={14} />} Jetzt senden
              </button>
              {onEdit && (
                <button
                  className="btn small secondary"
                  disabled={!!busy}
                  onClick={run(m.id, async () => {
                    if (!(await unplan(m.id))) return;
                    onEdit(mentionText(m.content.text ?? ''));
                    onClose();
                  })}
                >
                  Bearbeiten
                </button>
              )}
              <button className="btn small secondary" disabled={!!busy} aria-label="Geplante Nachricht löschen" onClick={run(m.id, async () => (await unplan(m.id)) && toast('Geplante Nachricht gelöscht'))}>
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
