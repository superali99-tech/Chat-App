/** Small windows to choose what Verda Plus unlocks: bubble look, profile symbol, invisible mode. */
import { useState, type ReactNode } from 'react';
import { Check, Eye, EyeOff, Keyboard } from 'lucide-react';
import { Modal, Toggle } from '../../components/ui';
import { BUBBLES, PLUS_BADGES, applyBubbles, requirePlus, useBubbles, usePlus } from '../../lib/plus';
import { useApp } from '../../lib/store';
import { saveSettings } from '../settings/sections/common';
import { PlusCrown } from './Plus';

const Hint = ({ children }: { children: ReactNode }) => (
  <p className="muted small" style={{ margin: '14px 0 0', lineHeight: 1.5 }}>
    {children}
  </p>
);

/** Settings → Design → Sprechblasen */
export function BubblesModal({ onClose }: { onClose: () => void }) {
  const current = useBubbles();
  const plus = usePlus();
  const choose = (id: string) => {
    if (id !== 'verda' && !requirePlus('bubbles')) return onClose();
    applyBubbles(id);
    void saveSettings({ bubbles: id });
  };
  return (
    <Modal title="Sprechblasen" onClose={onClose}>
      <div className="bubble-grid">
        {BUBBLES.map((b) => (
          <button key={b.id} className={current === b.id ? 'on' : ''} aria-pressed={current === b.id} onClick={() => choose(b.id)}>
            {/* the same classes as in a chat, so the sample is the real look */}
            <span className="sample" data-bubbles-sample={b.id} aria-hidden="true">
              <span className="msg-row in first">
                <span className="bubble">Wie geht’s?</span>
              </span>
              <span className="msg-row out first">
                <span className="bubble">Super!</span>
              </span>
            </span>
            <span className="n">
              {current === b.id && <Check size={14} strokeWidth={3} />} {b.name} {b.id !== 'verda' && !plus.active && <PlusCrown size={12} />}
            </span>
          </button>
        ))}
      </div>
      <Hint>Nur du siehst deine Auswahl. Sie gilt für alle Chats auf deinen Geräten.</Hint>
    </Modal>
  );
}

/** Settings → Profil → Profil-Symbol */
export function BadgeModal({ onClose }: { onClose: () => void }) {
  const current = useApp((s) => (s.me?.settings?.plusBadge as string | undefined) ?? 'crown');
  const choose = (id: string) => {
    if (!requirePlus('badge')) return onClose();
    void saveSettings({ plusBadge: id });
  };
  return (
    <Modal title="Profil-Symbol" onClose={onClose}>
      <div className="badge-grid">
        {PLUS_BADGES.map((b) => (
          <button key={b.id} className={current === b.id ? 'on' : ''} aria-pressed={current === b.id} onClick={() => choose(b.id)}>
            <PlusCrown size={30} badge={b.id} title={b.name} />
            <span>{b.name}</span>
          </button>
        ))}
      </div>
      <Hint>Das Symbol steht neben deinem Namen und ist für andere sichtbar.</Hint>
    </Modal>
  );
}

/** Settings → Datenschutz → Unsichtbar-Modus */
export function GhostModal({ onClose }: { onClose: () => void }) {
  const settings = useApp((s) => s.me?.settings);
  const { active } = usePlus();
  const [asked, setAsked] = useState(false);
  const set = (patch: Record<string, boolean>) => {
    if (!requirePlus('ghost')) return setAsked(true), onClose();
    void saveSettings(patch);
  };
  return (
    <Modal title="Unsichtbar-Modus" onClose={onClose}>
      <div className="setting" style={{ padding: '10px 0' }}>
        <span className="ic">
          <Keyboard size={20} />
        </span>
        <span className="txt">
          <div>Tippen verbergen</div>
          <div className="sub">Niemand sieht „schreibt …“ oder „nimmt auf …“ von dir.</div>
        </span>
        <Toggle on={active && !asked && !!settings?.ghostTyping} onChange={(v) => set({ ghostTyping: v })} label="Tippen verbergen" />
      </div>
      <div className="setting" style={{ padding: '10px 0' }}>
        <span className="ic">{settings?.ghostStatus && active ? <EyeOff size={20} /> : <Eye size={20} />}</span>
        <span className="txt">
          <div>Status unerkannt ansehen</div>
          <div className="sub">Du erscheinst nicht in der Liste der Betrachter – außer du reagierst auf den Status.</div>
        </span>
        <Toggle on={active && !asked && !!settings?.ghostStatus} onChange={(v) => set({ ghostStatus: v })} label="Status unerkannt ansehen" />
      </div>
    </Modal>
  );
}
