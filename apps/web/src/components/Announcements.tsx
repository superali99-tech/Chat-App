import { useState } from 'react';
import { AlertTriangle, ExternalLink, Info, Sparkles, Wrench, X } from 'lucide-react';
import { useApp } from '../lib/store';

const KEY = 'verda:dismissed-announcements';

function readDismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const ICON = { info: Info, warning: AlertTriangle, maintenance: Wrench, feature: Sparkles, update: Sparkles } as const;

/**
 * Newest active announcement from the Verda team (admin console → Ankündigungen) that this device has
 * not dismissed yet. App updates are announced by the update banner when a newer version exists.
 */
export function AnnouncementBanner({ skipUpdates }: { skipUpdates: boolean }) {
  const list = useApp((s) => s.config?.announcements);
  const [dismissed, setDismissed] = useState(readDismissed);
  const [expanded, setExpanded] = useState(false);
  const a = (list ?? []).find((x) => !dismissed.includes(x.id) && !(skipUpdates && x.kind === 'update'));
  if (!a) return null;
  const Icon = ICON[a.kind as keyof typeof ICON] ?? Info;
  const tone = a.kind === 'warning' || a.kind === 'maintenance' ? '' : ' info';
  const dismiss = () => {
    const next = [...dismissed, a.id].slice(-50);
    localStorage.setItem(KEY, JSON.stringify(next));
    setDismissed(next);
    setExpanded(false);
  };
  const long = a.body.length > 140;
  return (
    <div className={`banner announcement${tone}`} role="status">
      <Icon size={16} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
      <div className="grow" style={{ minWidth: 0 }}>
        <b>
          {a.title}
          {a.kind === 'update' && a.version ? ` (Version ${a.version})` : ''}
        </b>
        {a.body && (
          <div className={`announcement-body${expanded || !long ? ' open' : ''}`}>
            {a.body}
          </div>
        )}
        {(long || a.url) && (
          <div className="row" style={{ gap: 12, marginTop: 2 }}>
            {long && (
              <button className="link-btn" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
                {expanded ? 'Weniger' : 'Mehr anzeigen'}
              </button>
            )}
            {a.url && (
              <a className="link-btn" href={a.url} target="_blank" rel="noopener noreferrer">
                Mehr erfahren <ExternalLink size={12} style={{ verticalAlign: -1 }} />
              </a>
            )}
          </div>
        )}
      </div>
      <button className="icon-btn small" onClick={dismiss} aria-label="Hinweis ausblenden" title="Ausblenden">
        <X size={16} />
      </button>
    </div>
  );
}
