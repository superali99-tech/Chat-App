/** AI assistant: conversation list, availability and consent state. */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { EllipsisVertical, MessageSquarePlus, Pencil, Search, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on, emit } from '../../lib/bus';
import { toast } from '../../lib/store';
import { aiStatus, ensureAiConsent, type AiStatus } from '../../lib/ai';
import { listTime } from '../../lib/format';
import { EmptyState, Menu, Spinner, confirmDialog, promptDialog, useLongPress, useMenu } from '../../components/ui';

export interface AiConversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export async function newConversation(nav: (p: string) => void) {
  if (!(await ensureAiConsent())) return;
  try {
    const c = await api<AiConversation>('/ai/conversations', { body: {} });
    emit('ai:changed');
    nav(`/ai/${c.id}`);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export default function AiTab() {
  const nav = useNavigate();
  const loc = useLocation();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [list, setList] = useState<AiConversation[] | null>(null);
  const [query, setQuery] = useState('');
  const header = useMenu();
  const item = useMenu<AiConversation>();
  const active = loc.pathname.match(/^\/ai\/([^/]+)/)?.[1];

  const load = async () => {
    try {
      const s = await aiStatus(true);
      setStatus(s);
      setList(s.consent ? await api<AiConversation[]>('/ai/conversations') : []);
    } catch (e) {
      toast(errorText(e), 'error');
      setList([]);
    }
  };
  useEffect(() => {
    void load();
    return on('ai:changed', () => void load());
  }, []);

  const rename = async (c: AiConversation) => {
    const title = await promptDialog('Unterhaltung umbenennen', { initial: c.title });
    if (!title) return;
    await api(`/ai/conversations/${c.id}`, { method: 'PATCH', body: { title } }).catch((e) => toast(errorText(e), 'error'));
    void load();
  };
  const remove = async (c: AiConversation) => {
    if (!(await confirmDialog('Unterhaltung löschen?', `„${c.title}“ wird dauerhaft gelöscht.`, { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/ai/conversations/${c.id}`, { method: 'DELETE' });
    if (active === c.id) nav('/ai');
    void load();
  };

  const shown = (list ?? []).filter((c) => !query || c.title.toLowerCase().includes(query.toLowerCase()));

  return (
    <>
      <div className="pane-header">
        <h1>KI-Assistent</h1>
        <button className="icon-btn" title="Neue Unterhaltung" aria-label="Neue Unterhaltung" disabled={!status?.available} onClick={() => void newConversation(nav).then(load)}>
          <MessageSquarePlus size={21} />
        </button>
        <button className="icon-btn" aria-label="Menü" onClick={(e) => header.openAt(e.currentTarget, undefined)}>
          <EllipsisVertical size={20} />
        </button>
      </div>
      {status?.consent && (
        <div className="search">
          <Search size={17} />
          <input placeholder="Unterhaltungen durchsuchen" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && (
            <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setQuery('')} aria-label="Suche leeren">
              <X size={16} />
            </button>
          )}
        </div>
      )}
      <div className="pane-body scroll">
        {!status || list === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : !status.available ? (
          <div className="pad">
            <div className="notice warn">
              <b>Nicht eingerichtet.</b> Auf diesem Server ist kein KI-Dienst konfiguriert. Der Betreiber muss <code>ANTHROPIC_API_KEY</code> in der Server-Konfiguration hinterlegen. Alle anderen
              Funktionen von Verda sind davon nicht betroffen.
            </div>
          </div>
        ) : status.blockedReason ? (
          <div className="pad">
            <div className="notice warn">{status.blockedReason}</div>
          </div>
        ) : !status.consent ? (
          <div className="pad col" style={{ gap: 12 }}>
            <EmptyState icon={<Sparkles size={36} />} title="Dein persönlicher KI-Assistent" text="Stelle Fragen, lass dir Texte schreiben, übersetzen oder erklären – auch mit Bildern und (falls aktiviert) aktueller Websuche." />
            <div className="notice">
              <ShieldCheck size={16} /> Die KI hat keinen Zugriff auf deine Chats. Übermittelt wird nur, was du hier eingibst oder ausdrücklich freigibst.
            </div>
            <button className="btn block" onClick={() => void ensureAiConsent().then((ok) => void (ok && load()))}>
              Datenschutzhinweise lesen & starten
            </button>
            <a className="small center" href="/privacy-ai.html" target="_blank" rel="noreferrer">
              Datenschutzerklärung KI-Assistent
            </a>
          </div>
        ) : (
          <>
            <button className="list-item" onClick={() => void newConversation(nav).then(load)}>
              <div className="avatar" style={{ width: 46, height: 46, background: 'linear-gradient(135deg,var(--brand),var(--accent))', color: '#fff' }}>
                <Sparkles size={22} />
              </div>
              <div className="body">
                <div className="line1">
                  <span className="name">Neue Unterhaltung</span>
                </div>
                <div className="line2">
                  <span className="preview">
                    {status.provider} · {status.usedToday}/{status.dailyLimit} Anfragen heute
                  </span>
                </div>
              </div>
            </button>
            {shown.length === 0 && <p className="small muted" style={{ padding: '6px 16px' }}>{query ? 'Keine Treffer.' : 'Noch keine Unterhaltungen.'}</p>}
            {shown.map((c) => (
              <ConvRow key={c.id} c={c} active={active === c.id} onOpen={() => nav(`/ai/${c.id}`)} onMenu={(e) => item.open(e, c)} />
            ))}
            <p className="tiny muted" style={{ padding: '10px 16px', display: 'flex', gap: 6 }}>
              <ShieldCheck size={13} style={{ flex: 'none' }} /> KI-Unterhaltungen werden für die Synchronisierung auf deinen Geräten auf dem Server gespeichert (nicht Ende-zu-Ende-verschlüsselt) und können jederzeit
              gelöscht werden.
            </p>
          </>
        )}
      </div>
      {header.menu && (
        <Menu
          x={header.menu.x}
          y={header.menu.y}
          onClose={header.close}
          items={[
            { label: 'Datenschutz KI-Assistent', icon: <ShieldCheck size={18} />, onClick: () => window.open('/privacy-ai.html', '_blank', 'noopener') },
            { label: 'KI-Einstellungen', icon: <Sparkles size={18} />, onClick: () => nav('/settings/privacy') },
            {
              label: 'Alle Unterhaltungen löschen',
              icon: <Trash2 size={18} />,
              danger: true,
              hidden: !list?.length,
              onClick: async () => {
                if (!(await confirmDialog('Alle KI-Unterhaltungen löschen?', 'Dies kann nicht rückgängig gemacht werden.', { danger: true, confirmLabel: 'Alle löschen' }))) return;
                await api('/ai/conversations', { method: 'DELETE' });
                nav('/ai');
                void load();
              },
            },
          ]}
        />
      )}
      {item.menu && (
        <Menu
          x={item.menu.x}
          y={item.menu.y}
          onClose={item.close}
          items={[
            { label: 'Umbenennen', icon: <Pencil size={18} />, onClick: () => void rename(item.menu!.data) },
            { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(item.menu!.data) },
          ]}
        />
      )}
    </>
  );
}

function ConvRow({ c, active, onOpen, onMenu }: { c: AiConversation; active: boolean; onOpen: () => void; onMenu: (e: { clientX: number; clientY: number }) => void }) {
  const lp = useLongPress(onMenu);
  return (
    <button className={`list-item${active ? ' active' : ''}`} onClick={onOpen} {...lp}>
      <div className="avatar" style={{ width: 46, height: 46, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
        <Sparkles size={20} />
      </div>
      <div className="body">
        <div className="line1">
          <span className="name">{c.title}</span>
          <span className="time">{listTime(c.updatedAt)}</span>
        </div>
      </div>
    </button>
  );
}
