/** How to get to the assistant: included in Verda Plus without any key, or with an API key of one's own. */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Crown, KeyRound, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { Modal, SettingRow, Spinner, confirmDialog } from '../../components/ui';
import { aiStatus, lastAiStatus, useAiAccessSheet, type AiStatus } from '../../lib/ai';
import { removeAiKey, saveAiKey, useAiKey } from '../../lib/aiKey';
import { startPlusTrial, usePlus } from '../../lib/plus';
import { errorText } from '../../lib/api';
import { emit } from '../../lib/bus';
import { toast, useApp } from '../../lib/store';
import { trialLabel } from '../plus/Plus';

const KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

/** Enter an API key; it is checked with the provider before it is kept. */
export function AiKeyModal({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    const k = key.trim();
    if (!KEY_RE.test(k)) return setError('Das sieht nicht nach einem API-Schlüssel aus. Er beginnt mit „sk-ant-“.');
    setBusy(true);
    setError('');
    try {
      await saveAiKey(k);
      toast('Schlüssel gespeichert – der KI-Assistent ist bereit.', 'success');
      onSaved?.();
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <Modal
      title="Eigener API-Schlüssel"
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || !key.trim()} onClick={() => void save()}>
          {busy ? <Spinner size={16} /> : null} Prüfen und speichern
        </button>
      }
    >
      <p className="muted small" style={{ margin: '0 0 12px', lineHeight: 1.5 }}>
        Den Schlüssel erstellst du bei Anthropic unter{' '}
        <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
          console.anthropic.com
        </a>
        . Anthropic rechnet die Nutzung direkt mit dir ab.
      </p>
      <form onSubmit={(e) => (e.preventDefault(), void save())}>
        <input className="input" type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" aria-label="API-Schlüssel" value={key} onChange={(e) => (setKey(e.target.value), setError(''))} />
      </form>
      {error && <div className="small danger-text" style={{ marginTop: 8 }}>{error}</div>}
      <p className="muted tiny row" style={{ gap: 8, margin: '14px 0 0', alignItems: 'flex-start', lineHeight: 1.5 }}>
        <ShieldCheck size={15} style={{ flex: 'none', marginTop: 1 }} />
        <span>Der Schlüssel bleibt auf diesem Gerät. Der Verda-Server gibt ihn nur mit deinen KI-Anfragen weiter und speichert ihn nicht.</span>
      </p>
    </Modal>
  );
}

/** Opened by openAiAccess, when someone without access asks the assistant. */
export function AiAccessHost() {
  const open = useAiAccessSheet((s) => s.open);
  return open ? <AccessSheet onClose={() => useAiAccessSheet.setState({ open: false })} /> : null;
}

function AccessSheet({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const s = lastAiStatus();
  const { offered, active, state, offer } = usePlus();
  const [entering, setEntering] = useState(false);
  const [busy, setBusy] = useState(false);
  if (entering) return <AiKeyModal onClose={onClose} onSaved={() => emit('ai:conversations')} />;
  const included = offered && s?.serverKey;
  const trial = async () => {
    setBusy(true);
    const ok = await startPlusTrial();
    setBusy(false);
    if (!ok) return;
    toast('Verda Plus ist aktiv – der KI-Assistent ist bereit. 👑', 'success');
    emit('ai:conversations');
    onClose();
  };
  return (
    <Modal onClose={onClose}>
      <div className="plus-upsell">
        <div className="orb ai">
          <Sparkles size={34} />
        </div>
        <h3>KI-Assistent</h3>
        <p>
          {included
            ? 'Mit Verda Plus ist der KI-Assistent schon dabei – ganz ohne API-Schlüssel.'
            : active
              ? 'Mit deinem Verda Plus ist der KI-Assistent inklusive. Er startet, sobald er auf dem Verda-Server eingerichtet ist – du selbst musst nichts tun.'
              : 'Der Betreiber deines Verda-Servers hat den KI-Zugang noch nicht eingerichtet.'}
        </p>
        <div className="actions">
          {included && !active && state?.trialAvailable && offer && (
            <button className="btn gold large block" disabled={busy} onClick={() => void trial()}>
              {busy ? <Spinner size={18} /> : <Crown size={19} strokeWidth={2.4} />} {trialLabel(offer.trialDays)}
            </button>
          )}
          {included && !active && (
            <button className={`btn block ${state?.trialAvailable ? 'secondary' : 'gold large'}`} onClick={() => (onClose(), nav('/settings/plus'))}>
              Verda Plus ansehen
            </button>
          )}
          {s?.ownKeys && (
            <button className="btn secondary block" onClick={() => setEntering(true)}>
              <KeyRound size={17} /> Eigenen API-Schlüssel nutzen
            </button>
          )}
          <button className="btn ghost block" onClick={onClose}>
            Nicht jetzt
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Settings → KI-Assistent: how this account reaches the assistant. Nothing on servers from before this choice. */
export function AiAccessRows({ status, onChange }: { status: AiStatus; onChange: () => void }) {
  const nav = useNavigate();
  const key = useAiKey((s) => s.key);
  const { offered, active } = usePlus();
  const [entering, setEntering] = useState(false);
  if (!status.access) return null;
  const drop = async () => {
    if (!(await confirmDialog('Schlüssel entfernen?', 'Dein API-Schlüssel wird von diesem Gerät gelöscht.', { confirmLabel: 'Entfernen', danger: true }))) return;
    await removeAiKey();
    onChange();
  };
  return (
    <div className="settings-group">
      <div className="section-title">Zugang</div>
      {offered && (
        <SettingRow
          icon={<Crown size={20} />}
          title={active ? 'In Verda Plus enthalten' : 'Mit Verda Plus ohne API-Schlüssel'}
          sub={
            !status.serverKey
              ? 'Startet, sobald er auf dem Verda-Server eingerichtet ist.'
              : active
                ? `Kein API-Schlüssel nötig · bis zu ${status.dailyLimit} Anfragen am Tag`
                : `Einfach loslegen – bis zu ${status.plusDailyLimit ?? 100} Anfragen am Tag`
          }
          onClick={active ? undefined : () => nav('/settings/plus')}
          right={active ? undefined : <ChevronRight size={18} className="muted" />}
        />
      )}
      {status.ownKeys && status.access !== 'plus' && (
        <SettingRow
          icon={<KeyRound size={20} />}
          title="Eigener API-Schlüssel"
          sub={key ? `Gespeichert auf diesem Gerät (…${key.slice(-4)})` : 'Nicht eingetragen'}
          onClick={() => setEntering(true)}
          right={
            key ? (
              <button className="icon-btn" aria-label="Schlüssel entfernen" onClick={(e) => (e.stopPropagation(), void drop())}>
                <Trash2 size={18} />
              </button>
            ) : (
              <ChevronRight size={18} className="muted" />
            )
          }
        />
      )}
      {entering && <AiKeyModal onClose={() => setEntering(false)} onSaved={onChange} />}
    </div>
  );
}

/** On the page of the assistant, while this person cannot ask it yet. */
export function AiAccessBanner({ status }: { status: AiStatus }) {
  const plusActive = useApp((s) => !!s.me?.plus?.active);
  // Plus or the key changed somewhere else: ask again
  const key = useAiKey((s) => s.key);
  useEffect(() => {
    void aiStatus(true).then(() => emit('ai:status')).catch(() => {});
  }, [plusActive, key]);
  if (status.access !== 'none') return null;
  return (
    <button className="ai-access" onClick={() => useAiAccessSheet.setState({ open: true })}>
      <span className="orb">{status.serverKey ? <Crown size={22} strokeWidth={2.4} /> : <KeyRound size={21} />}</span>
      <span className="txt">
        <b>{status.serverKey ? 'Mit Verda Plus ohne API-Schlüssel' : 'KI-Zugang einrichten'}</b>
        <span>{status.serverKey ? 'Freischalten und sofort losfragen' : 'So kannst du den Assistenten nutzen'}</span>
      </span>
      <ChevronRight size={20} />
    </button>
  );
}
