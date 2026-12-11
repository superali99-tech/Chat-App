import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Hash, LockKeyhole, Megaphone, MessagesSquare, Volume2, X } from 'lucide-react';
import { absMedia } from '../../lib/api';
import type { Channel, Color, Member, SpaceSummary } from './model';

export function IconButton({ label, className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={`space-icon ${className}`} title={label} aria-label={label} {...rest}>{children}</button>;
}

export function PersonAvatar({ person, status = false, size = 34 }: {
  person: Pick<Member, 'name' | 'avatar'> & { online?: boolean }; status?: boolean; size?: number;
}) {
  const initials = person.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const color = (person.name.codePointAt(0) ?? 0) % 5;
  return <span className={`space-person-avatar shade-${color}`} style={{ width: size, height: size }} aria-hidden="true">
    {person.avatar ? <img src={absMedia(person.avatar)} alt="" /> : initials || 'V'}
    {status && <i className={person.online ? 'online' : ''} />}
  </span>;
}

export function SpaceMark({ space, size = 'normal' }: { space: Pick<SpaceSummary, 'color' | 'name'>; size?: 'normal' | 'small' | 'large' }) {
  const initials = space.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return <span className={`space-mark space-mark-${space.color as Color} ${size}`} aria-hidden="true">{initials}</span>;
}

export function ChannelIcon({ channel, size = 18 }: { channel: Pick<Channel, 'kind' | 'staffOnly'>; size?: number }) {
  const Icon = channel.staffOnly ? LockKeyhole : { text: Hash, announcement: Megaphone, forum: MessagesSquare, voice: Volume2 }[channel.kind];
  return <Icon size={size} strokeWidth={1.85} aria-hidden="true" />;
}

export function SpaceDialog({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className={`space-dialog${wide ? ' wide' : ''}`} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="space-dialog-inner">
      <header><h2 id={titleId}>{title}</h2><IconButton label="Schließen" onClick={onClose}><X size={20} /></IconButton></header>
      {children}
    </div>
  </dialog>;
}

export function SpaceEmpty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="space-empty">
    <span className="space-empty-icon">{icon}</span>
    <h2>{title}</h2>
    {children}
  </div>;
}
