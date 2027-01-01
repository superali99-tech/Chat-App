import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import QRCode from 'qrcode';
import { create } from 'zustand';
import { colorFor, initials } from '../lib/format';
import { useUi } from '../lib/store';
import { absMedia } from '../lib/api';
import { useSoftExit } from '../lib/motion';
import { t } from '../i18n';

export function Avatar({ name, url, id, size = 46, online, ring, onClick }: { name: string; url?: string | null; id?: string; size?: number; online?: boolean; ring?: 'new' | 'seen'; onClick?: () => void }) {
  const [broken, setBroken] = useState(false);
  const src = absMedia(url);
  useEffect(() => setBroken(false), [src]);
  return (
    <div className="avatar-wrap" onClick={onClick} style={{ cursor: onClick ? 'pointer' : undefined }}>
      <div className={`avatar${ring ? ` ring${ring === 'seen' ? ' seen' : ''}` : ''}`} style={{ width: size, height: size, backgroundColor: colorFor(id ?? name), fontSize: size * 0.38 }} aria-hidden>
        {src && !broken ? <img src={src} alt="" onError={() => setBroken(true)} loading="lazy" /> : initials(name)}
      </div>
      {online && <span className="online-dot" />}
    </div>
  );
}

/** `late`: appears only if the wait takes longer than half a second (most loads from the device are quicker). */
export function Spinner({ size = 22, late }: { size?: number; late?: boolean }) {
  return <div className={`spinner${late ? ' late' : ''}`} style={{ width: size, height: size }} role="status" aria-label="Lädt" />;
}

/** Placeholder rows while a list loads for the first time; fades in only if loading takes a moment. */
export function SkeletonList({ rows = 3, avatar = true }: { rows?: number; avatar?: boolean }) {
  return (
    <div className="skeleton-list" role="status" aria-label="Lädt">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton-row">
          {avatar && <span className="sk sk-avatar" />}
          <span className="sk-lines">
            <span className="sk" style={{ width: `${62 - ((i * 13) % 30)}%` }} />
            <span className="sk" style={{ width: `${88 - ((i * 17) % 35)}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`toggle${on ? ' on' : ''}`} onClick={() => onChange(!on)} />;
}

export function Modal({ title, onClose, children, footer, wide, full, headerExtra }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; full?: boolean; headerExtra?: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const ref = useRef<HTMLDivElement>(null);
  useSoftExit(ref, 240);
  return createPortal(
    <div className="overlay" ref={ref} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}${full ? ' full' : ''}`} role="dialog" aria-modal="true">
        {title !== undefined && (
          <div className="modal-head">
            <h3>{title}</h3>
            {headerExtra}
            <button className="icon-btn" onClick={onClose} aria-label={t('Schließen')}>
              <X size={20} />
            </button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
}

/** Height of the system bars the app is drawn behind (status bar, Android navigation bar), in CSS pixels. */
export function safeInsets() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;visibility:hidden;pointer-events:none;padding-top:var(--safe-top);padding-bottom:var(--safe-bottom)';
  document.body.appendChild(probe);
  const s = getComputedStyle(probe);
  const insets = { top: parseFloat(s.paddingTop) || 0, bottom: parseFloat(s.paddingBottom) || 0 };
  probe.remove();
  return insets;
}

/**
 * A popup menu at (x, y). It stays clear of the status and navigation bars; when it does not fit below, it opens
 * above `flip` (the top of the button or the point that opened it) instead of covering it.
 */
export function Menu({ x, y, flip, items, onClose, header }: { x: number; y: number; flip?: number; items: (MenuItem | 'sep')[]; onClose: () => void; header?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({ left: x, top: y });
  useSoftExit(ref, 140);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // the real size: while it opens, the menu is drawn a little smaller
    const r = { width: el.offsetWidth, height: el.offsetHeight };
    const safe = safeInsets();
    const minTop = safe.top + 8;
    const maxBottom = window.innerHeight - safe.bottom - 8;
    let top = y;
    if (top + r.height > maxBottom) {
      const above = (flip ?? y) - 6 - r.height;
      top = above >= minTop ? above : maxBottom - r.height;
    }
    top = Math.max(minTop, top);
    const left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
    // it grows out of the corner next to the finger
    const from = x - left > r.width / 2 || left + r.width > window.innerWidth - 40 ? '100%' : '0%';
    setPos({ left, top, transformOrigin: `${from} ${top < y - 1 ? '100%' : '0%'}` });
  }, [x, y, flip]);
  useEffect(() => {
    const close = (e: Event) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => {
      window.addEventListener('mousedown', close);
      window.addEventListener('touchstart', close);
    });
    window.addEventListener('keydown', esc);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('touchstart', close);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div className="menu" ref={ref} style={pos} role="menu">
      {header}
      {items
        .filter((i) => i === 'sep' || !i.hidden)
        .map((i, idx) =>
          i === 'sep' ? (
            <div className="sep" key={`s${idx}`} />
          ) : (
            <button
              key={i.label}
              role="menuitem"
              className={i.danger ? 'danger' : ''}
              onClick={() => {
                onClose();
                i.onClick();
              }}
            >
              {i.icon}
              {i.label}
            </button>
          ),
        )}
    </div>,
    document.body,
  );
}

/** state helper for context menus */
export function useMenu<T = void>() {
  const [menu, setMenu] = useState<{ x: number; y: number; flip: number; data: T } | null>(null);
  return {
    menu,
    open: (e: { clientX: number; clientY: number; preventDefault?: () => void }, data: T) => {
      e.preventDefault?.();
      setMenu({ x: e.clientX, y: e.clientY, flip: e.clientY, data });
    },
    openAt: (el: HTMLElement, data: T) => {
      const r = el.getBoundingClientRect();
      setMenu({ x: r.right - 220, y: r.bottom + 6, flip: r.top, data });
    },
    close: () => setMenu(null),
  };
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <div style={{ fontWeight: 600, color: 'var(--text)' }}>{title}</div>
      {text && <div className="small">{text}</div>}
      {action}
    </div>
  );
}

export function QR({ value, size = 240 }: { value: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M', color: { dark: '#0b1411', light: '#ffffff' } }).then(setSrc);
  }, [value, size]);
  return <div className="qr-box">{src ? <img src={src} alt="QR-Code" style={{ width: size, height: size }} /> : <Spinner late />}</div>;
}

export function Toast() {
  const toast = useUi((s) => s.toast);
  const [visible, setVisible] = useState<typeof toast>(null);
  useEffect(() => {
    if (!toast) return;
    setVisible(toast);
    const tm = setTimeout(() => setVisible(null), toast.kind === 'error' ? 5000 : 3000);
    return () => clearTimeout(tm);
  }, [toast]);
  if (!visible) return null;
  return <ToastBubble kind={visible.kind} text={visible.text} onClose={() => setVisible(null)} />;
}

function ToastBubble({ kind, text, onClose }: { kind?: string; text: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useSoftExit(ref, 200);
  return (
    <div className={`toast ${kind ?? ''}`} ref={ref} role="status" aria-live="polite" onClick={onClose}>
      {text}
    </div>
  );
}

/* ───────────── promise based dialogs ───────────── */

interface DialogState {
  dialog:
    | null
    | {
        kind: 'confirm' | 'prompt' | 'choice';
        title: string;
        text?: string;
        confirmLabel?: string;
        danger?: boolean;
        placeholder?: string;
        initial?: string;
        inputType?: string;
        choices?: { value: string; label: string }[];
        checkbox?: string;
        resolve: (v: any) => void;
      };
  set: (d: DialogState['dialog']) => void;
}
const useDialog = create<DialogState>((set) => ({ dialog: null, set: (dialog) => set({ dialog }) }));

export function confirmDialog(title: string, text?: string, opts: { confirmLabel?: string; danger?: boolean; checkbox?: string } = {}): Promise<false | { checked: boolean }> {
  return new Promise((resolve) => useDialog.getState().set({ kind: 'confirm', title, text, ...opts, resolve }));
}

export function promptDialog(title: string, opts: { text?: string; placeholder?: string; initial?: string; confirmLabel?: string; inputType?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => useDialog.getState().set({ kind: 'prompt', title, ...opts, resolve }));
}

export function choiceDialog(title: string, choices: { value: string; label: string }[], text?: string): Promise<string | null> {
  return new Promise((resolve) => useDialog.getState().set({ kind: 'choice', title, text, choices, resolve }));
}

export function DialogHost() {
  const d = useDialog((s) => s.dialog);
  const set = useDialog((s) => s.set);
  const [value, setValue] = useState('');
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    setValue(d?.initial ?? '');
    setChecked(false);
  }, [d]);
  if (!d) return null;
  const close = (v: any) => {
    set(null);
    d.resolve(v);
  };
  const cancelValue = d.kind === 'confirm' ? false : null;
  return (
    <Modal
      title={d.title}
      onClose={() => close(cancelValue)}
      footer={
        d.kind === 'choice' ? (
          <button className="btn secondary" onClick={() => close(null)}>
            {t('Abbrechen')}
          </button>
        ) : (
          <>
            <button className="btn secondary" onClick={() => close(cancelValue)}>
              {t('Abbrechen')}
            </button>
            <button className={`btn${d.danger ? ' danger' : ''}`} onClick={() => close(d.kind === 'confirm' ? { checked } : value)} disabled={d.kind === 'prompt' && !value.trim()}>
              {d.confirmLabel ?? t('OK')}
            </button>
          </>
        )
      }
    >
      {d.text && <p className="muted" style={{ marginTop: 0, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{d.text}</p>}
      {d.kind === 'prompt' && (
        <input
          className="input"
          autoFocus
          type={d.inputType ?? 'text'}
          placeholder={d.placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && value.trim() && close(value)}
        />
      )}
      {d.kind === 'confirm' && d.checkbox && (
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {d.checkbox}
        </label>
      )}
      {d.kind === 'choice' && (
        <div className="col" style={{ gap: 4 }}>
          {d.choices!.map((c) => (
            <button key={c.value} className="setting" onClick={() => close(c.value)} style={{ borderRadius: 10 }}>
              {c.label}
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/** Long-press (touch) + right click → context menu */
export function useLongPress(cb: (e: { clientX: number; clientY: number }) => void, ms = 450) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      cb(e);
    },
    onTouchStart: (e: React.TouchEvent) => {
      const tch = e.touches[0];
      start.current = { x: tch.clientX, y: tch.clientY };
      timer.current = setTimeout(() => {
        navigator.vibrate?.(15);
        cb({ clientX: tch.clientX, clientY: tch.clientY });
      }, ms);
    },
    onTouchMove: (e: React.TouchEvent) => {
      const tch = e.touches[0];
      if (start.current && (Math.abs(tch.clientX - start.current.x) > 10 || Math.abs(tch.clientY - start.current.y) > 10) && timer.current) clearTimeout(timer.current);
    },
    onTouchEnd: () => timer.current && clearTimeout(timer.current),
  };
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="settings-group">
      {title && <div className="section-title">{title}</div>}
      {children}
    </div>
  );
}

export function SettingRow({ icon, title, sub, onClick, right, danger }: { icon?: ReactNode; title: ReactNode; sub?: ReactNode; onClick?: () => void; right?: ReactNode; danger?: boolean }) {
  const Comp: any = onClick ? 'button' : 'div';
  return (
    <Comp className={`setting${danger ? ' danger' : ''}`} onClick={onClick}>
      {icon && <span className="ic">{icon}</span>}
      <span className="txt">
        <div>{title}</div>
        {sub && <div className="sub">{sub}</div>}
      </span>
      {right}
    </Comp>
  );
}
