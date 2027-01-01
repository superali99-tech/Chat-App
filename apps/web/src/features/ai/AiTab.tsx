import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { EllipsisVertical, MessageSquarePlus, ShieldCheck, Sparkles, Trash2, Info } from 'lucide-react';
import { api, errorText, cachedGet, ApiError } from '../../lib/api';
import { AI_NOTICE, aiStatus, ensureAiConsent, type AiStatus, lastAiStatus } from '../../lib/ai';
import { listTime } from '../../lib/format';
import { toast } from '../../lib/store';
import { emit, on } from '../../lib/bus';
import { EmptyState, Menu, Modal, confirmDialog, useMenu, SkeletonList } from '../../components/ui';
import { useT } from '../../i18n';
import { AiAccessBanner } from './AiAccess';

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export async function newAiConversation(): Promise<string | null> {
  if (!(await ensureAiConsent())) return null;
  try {
    const c = await api<AiConversation>('/ai/conversations', { body: {} });
    emit('ai:conversations');
    return c.id;
  } catch (e) {
    toast(errorText(e), 'error');
    return null;
  }
}

export function AiPrivacyModal({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<AiStatus | null>(null);
  useEffect(() => {
    aiStatus(true)
      .then(setS)
      .catch(() => {});
  }, []);
  return (
    <Modal title="Datenschutz beim KI-Assistenten" onClose={onClose}>
      <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55, marginTop: 0 }}>{AI_NOTICE}</p>
      {s && (
        <div className="small muted col" style={{ gap: 4 }}>
          <span>Anbieter: {s.provider}</span>
          <span>Modell: {s.model}</span>
          <span>Websuche: {s.webSearch ? 'aktiviert (Suchanfragen gehen an den Anbieter)' : 'deaktiviert'}</span>
          <span>Stand der Hinweise: {s.privacyVersion}</span>
          <span>{s.consent ? `Zugestimmt am ${new Date(s.consent.at).toLocaleString('de-DE')}` : 'Noch nicht zugestimmt'}</span>
          <span>
            Nutzung heute: {s.usedToday} {s.access === 'own' ? 'Anfragen mit deinem Schlüssel' : `von ${s.dailyLimit} Anfragen`}
          </span>
        </div>
      )}
    </Modal>
  );
}

export default function AiTab() {
  const t = useT();
  const nav = useNavigate();
  const { convId } = useParams();
  const [list, setList] = useState<AiConversation[] | null>(() => cachedGet<AiConversation[]>('/ai/conversations') ?? null);
  const [status, setStatus] = useState<AiStatus | null>(lastAiStatus);
  const [privacy, setPrivacy] = useState(false);
  const menu = useMenu<AiConversation>();
  const headMenu = useMenu();
  const active = convId ?? window.location.pathname.split('/ai/')[1];

  const load = useCallback(async () => {
    try {
      const [s, l] = await Promise.all([aiStatus(true), api<AiConversation[]>('/ai/conversations', { cache: true })]);
      setStatus(s);
      setList(l);
    } catch (e) {
      setList((x) => x ?? []);
      if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
    }
  }, []);
  useEffect(() => {
    void load();
    return on('ai:conversations', () => void load());
  }, [load]);

  const create = async () => {
    const id = await newAiConversation();
    if (id) nav(`/ai/${id}`);
  };
  const remove = async (c: AiConversation) => {
    if (!(await confirmDialog('Unterhaltung löschen?', `„${c.title}“ wird auf allen Geräten gelöscht.`, { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/ai/conversations/${c.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    if (active === c.id) nav('/ai');
    void load();
  };
  const clearAll = async () => {
    if (!(await confirmDialog('Alle KI-Unterhaltungen löschen?', 'Alle Verläufe werden dauerhaft gelöscht.', { danger: true, confirmLabel: 'Alle löschen' }))) return;
    await api('/ai/conversations', { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    nav('/ai');
    void load();
  };

  return (
    <>
      <div className="pane-header">
        <h1>{t('KI-Assistent')}</h1>
        <button className="icon-btn" onClick={() => void create()} title="Neue Unterhaltung" aria-label="Neue Unterhaltung">
          <MessageSquarePlus size={21} />
        </button>
        <button className="icon-btn" onClick={(e) => headMenu.openAt(e.currentTarget, undefined)} aria-label="Menü">
          <EllipsisVertical size={20} />
        </button>
      </div>
      <div className="pane-body scroll">
        {status?.access === 'none' && <AiAccessBanner status={status} />}
        {status && !status.available && !status.access && (
          <div className="banner" style={{ margin: 12, borderRadius: 10, alignItems: 'flex-start' }}>
            <Info size={18} style={{ flex: 'none', marginTop: 2 }} />
            <span>
              <b>Noch nicht verfügbar:</b> Der KI-Assistent startet, sobald er auf dem Verda-Server eingerichtet ist. Du selbst musst nichts tun.
            </span>
          </div>
        )}
        {status?.blockedReason && status.available && <div className="banner error" style={{ margin: 12, borderRadius: 10 }}>{status.blockedReason}</div>}
        <button className="list-item" onClick={() => void create()}>
          <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'linear-gradient(135deg,var(--brand),var(--accent))', color: '#fff' }}>
            <Sparkles size={22} />
          </div>
          <div className="body">
            <div className="name">Neue Unterhaltung</div>
            <div className="preview">Fragen, Texte schreiben, übersetzen, Ideen sammeln</div>
          </div>
        </button>
        <button className="list-item" onClick={() => setPrivacy(true)}>
          <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--brand-soft)', color: 'var(--brand)' }}>
            <ShieldCheck size={22} />
          </div>
          <div className="body">
            <div className="name">Datenschutz beim KI-Assistenten</div>
            <div className="preview">{status?.consent ? 'Zugestimmt · Widerruf in den Einstellungen' : 'Deine Chats bleiben privat – Details ansehen'}</div>
          </div>
        </button>
        {list && list.length > 0 && <div className="section-title">Verlauf</div>}
        {!list && <SkeletonList rows={3} avatar={false} />}
        {list && !list.length && <EmptyState icon={<Sparkles size={36} />} title="Noch keine Unterhaltungen" text="Deine KI-Unterhaltungen werden geräteübergreifend gespeichert und können jederzeit gelöscht werden." />}
        {list?.map((c) => (
          <div key={c.id} className={`list-item${active === c.id ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => nav(`/ai/${c.id}`)} onContextMenu={(e) => menu.open(e, c)}>
            <div className="body">
              <div className="line1">
                <span className="name">{c.title}</span>
                <span className="time">{listTime(c.updatedAt)}</span>
              </div>
            </div>
            <button
              className="icon-btn"
              onClick={(e) => {
                e.stopPropagation();
                menu.openAt(e.currentTarget, c);
              }}
              aria-label="Optionen"
            >
              <EllipsisVertical size={18} />
            </button>
          </div>
        ))}
      </div>
      {menu.menu && <Menu x={menu.menu.x} y={menu.menu.y} flip={menu.menu.flip} onClose={menu.close} items={[{ label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(menu.menu!.data) }]} />}
      {headMenu.menu && (
        <Menu
          x={headMenu.menu.x}
          y={headMenu.menu.y}
          onClose={headMenu.close}
          items={[
            { label: 'Datenschutz', icon: <ShieldCheck size={18} />, onClick: () => setPrivacy(true) },
            { label: 'KI-Einstellungen', icon: <Sparkles size={18} />, onClick: () => nav('/settings/ai') },
            { label: 'Alle Unterhaltungen löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void clearAll() },
          ]}
        />
      )}
      {privacy && <AiPrivacyModal onClose={() => setPrivacy(false)} />}
    </>
  );
}
