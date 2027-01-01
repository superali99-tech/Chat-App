/** Settings → App-Updates: whether there is a new version, and what each version brought. */
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, RefreshCw } from 'lucide-react';
import { Spinner } from '../../../components/ui';
import { NoteList, UpdateCard } from '../../../components/UpdateCard';
import { RELEASE_NOTES, markNewsRead, updateFrom, useUpdate } from '../../../lib/update';
import { APP_VERSION } from '../../../lib/config';
import { loadConfig } from '../../../lib/session';
import { toast } from '../../../lib/store';

export function UpdatesSection() {
  const update = useUpdate();
  const [busy, setBusy] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const versions = Object.keys(RELEASE_NOTES);
  const [open, setOpen] = useState<string | null>(versions[0] ?? null);
  useEffect(markNewsRead, []);

  const search = async () => {
    setBusy(true);
    const cfg = await loadConfig().catch(() => null);
    setBusy(false);
    if (!cfg) return toast('Der Server ist gerade nicht erreichbar. Versuche es gleich noch einmal.', 'error');
    const u = updateFrom(cfg);
    // the card with the update appears at the top
    if (u) requestAnimationFrame(() => page.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    toast(u ? `Neues Update gefunden: Version ${u.version}` : 'Du hast schon die neueste Version.', 'success');
  };

  return (
    <div className="settings-page updates-page" ref={page}>
      {update ? (
        <UpdateCard place="settings" />
      ) : (
        <div className="up-to-date">
          <span className="orb">
            <CheckCircle2 size={26} />
          </span>
          <div>
            <b>Verda ist aktuell</b>
            <span>Version {APP_VERSION} ist installiert</span>
          </div>
        </div>
      )}
      <div style={{ padding: '0 14px 6px' }}>
        <button className="btn secondary block" disabled={busy} onClick={() => void search()}>
          {busy ? <Spinner size={16} /> : <RefreshCw size={17} />} Nach Updates suchen
        </button>
      </div>
      <div className="section-title">Neuerungen</div>
      {versions.map((v) => (
        <div key={v} className={`news-version${open === v ? ' open' : ''}`}>
          <button onClick={() => setOpen(open === v ? null : v)} aria-expanded={open === v}>
            <span>Version {v}</span>
            {v === APP_VERSION && <span className="tag">Installiert</span>}
            <ChevronDown size={20} />
          </button>
          {open === v && <NoteList notes={RELEASE_NOTES[v]} />}
        </div>
      ))}
    </div>
  );
}
