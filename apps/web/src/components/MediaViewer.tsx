import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Forward, MessageSquare, X } from 'lucide-react';
import type { LocalMessage } from '../lib/types';
import { useMediaUrl } from './useMedia';
import { Avatar, Spinner } from './ui';
import { senderName, timeShort, dayLabel, mentionText } from '../lib/format';
import { saveBlob, downloadMedia, extFor } from '../lib/media';
import { toast } from '../lib/store';
import { useSoftExit } from '../lib/motion';

function Item({ m, viewOnce }: { m: LocalMessage; viewOnce?: boolean }) {
  const { url, progress, error } = useMediaUrl(m.media, m.chatId, true);
  if (m.gif && !m.media) return <video src={m.gif.mp4} autoPlay loop muted playsInline />;
  if (!url)
    return (
      <div className="center col" style={{ gap: 10 }}>
        {error ? <span>⚠ {error}</span> : <Spinner />}
        {progress !== null && <span>{Math.round(progress * 100)} %</span>}
      </div>
    );
  if (m.type === 'video' || m.media?.mime.startsWith('video/'))
    return <video src={url} controls autoPlay playsInline controlsList={viewOnce ? 'nodownload' : undefined} onContextMenu={(e) => viewOnce && e.preventDefault()} />;
  return <img src={url} alt={m.caption ?? ''} draggable={!viewOnce} onContextMenu={(e) => viewOnce && e.preventDefault()} />;
}

/** Full-screen gallery for images/videos of a chat. */
export function MediaViewer({
  list,
  startId,
  onClose,
  onForward,
  onGoto,
  viewOnce,
}: {
  list: LocalMessage[];
  startId: string;
  onClose: () => void;
  onForward?: (m: LocalMessage) => void;
  onGoto?: (m: LocalMessage) => void;
  viewOnce?: boolean;
}) {
  const [idx, setIdx] = useState(Math.max(0, list.findIndex((m) => m.id === startId)));
  const m = list[idx];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && !viewOnce) setIdx((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight' && !viewOnce) setIdx((i) => Math.min(list.length - 1, i + 1));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [list.length, onClose, viewOnce]);
  const ref = useRef<HTMLDivElement>(null);
  useSoftExit(ref, 200);
  if (!m) return null;
  return createPortal(
    <div className="viewer" ref={ref} role="dialog" aria-label="Medienansicht">
      <div className="vbar">
        <Avatar name={senderName(m.senderId)} id={m.senderId} size={36} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{senderName(m.senderId)}</div>
          <div className="tiny" style={{ opacity: 0.7 }}>
            {dayLabel(m.ts)}, {timeShort(m.ts)}
            {viewOnce ? ' · Einmalansicht' : ''}
          </div>
        </div>
        {!viewOnce && onGoto && (
          <button className="icon-btn" title="Im Chat anzeigen" onClick={() => onGoto(m)}>
            <MessageSquare size={20} />
          </button>
        )}
        {!viewOnce && onForward && (
          <button className="icon-btn" title="Weiterleiten" onClick={() => onForward(m)}>
            <Forward size={20} />
          </button>
        )}
        {!viewOnce && m.media && (
          <button
            className="icon-btn"
            title="Speichern"
            onClick={async () => {
              try {
                saveBlob(await downloadMedia(m.media!, m.chatId), m.media!.name ?? `verda-${m.id.slice(0, 8)}.${extFor(m.media!.mime)}`);
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          >
            <Download size={20} />
          </button>
        )}
        <button className="icon-btn" onClick={onClose} aria-label="Schließen">
          <X size={22} />
        </button>
      </div>
      <div className="vbody" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <Item key={m.id} m={m} viewOnce={viewOnce} />
      </div>
      {m.caption && <div style={{ textAlign: 'center', padding: '8px 16px 18px' }}>{mentionText(m.caption)}</div>}
      {!viewOnce && list.length > 1 && (
        <>
          {idx > 0 && (
            <button className="icon-btn viewer-nav left" onClick={() => setIdx(idx - 1)} aria-label="Vorheriges">
              <ChevronLeft size={30} />
            </button>
          )}
          {idx < list.length - 1 && (
            <button className="icon-btn viewer-nav right" onClick={() => setIdx(idx + 1)} aria-label="Nächstes">
              <ChevronRight size={30} />
            </button>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
