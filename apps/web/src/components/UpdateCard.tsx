import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownToLine, Bell, Briefcase, CalendarClock, Contact, Crown, Download, Layers, LayoutGrid, PartyPopper, RefreshCw, ShieldCheck, Sparkles, Wifi, Wrench, X, Zap } from 'lucide-react';
import { Modal } from './ui';
import { toast } from '../lib/store';
import { dismissUpdate, reloadForUpdate, splitNote, updateDismissed, useUpdate, type UpdateInfo } from '../lib/update';
import { usePlus } from '../lib/plus';

function noteIcon(s: string): ReactNode {
  const t = s.toLowerCase();
  if (t.includes('effekt')) return <PartyPopper size={19} />;
  if (t.includes('später')) return <CalendarClock size={19} />;
  if (t.includes('ki ') || t.includes('ki-')) return <Sparkles size={19} />;
  if (t.includes('weich')) return <Layers size={19} />;
  if (t.includes('plus') || t.includes('premium')) return <Crown size={19} />;
  if (t.includes('widget')) return <LayoutGrid size={19} />;
  if (t.includes('business')) return <Briefcase size={19} />;
  if (t.includes('verbindung')) return <Wifi size={19} />;
  if (t.includes('stabil')) return <ShieldCheck size={19} />;
  if (t.includes('fehler')) return <Wrench size={19} />;
  if (t.includes('benachrichtig') || t.includes('anruf')) return <Bell size={19} />;
  if (t.includes('kontakt')) return <Contact size={19} />;
  if (t.includes('sofort') || t.includes('schnell') || t.includes('lade')) return <Zap size={19} />;
  if (t.includes('update') || t.includes('version')) return <Download size={19} />;
  return <Sparkles size={19} />;
}

/** The download of the new APK (apps), or reloading the page (web). The apps open the link in the browser. */
function UpdateButton({ u, className, label }: { u: UpdateInfo; className: string; label?: string }) {
  if (u.url)
    return (
      <a className={className} href={u.url} target="_blank" rel="noreferrer" onClick={() => toast('Der Download startet im Browser. Öffne danach die Datei und tippe auf „Installieren“.')}>
        <Download size={17} /> {label ?? 'Herunterladen'}
      </a>
    );
  return (
    <button className={className} onClick={() => void reloadForUpdate()}>
      <RefreshCw size={17} /> {label ? label.replace('herunterladen', 'laden') : 'Aktualisieren'}
    </button>
  );
}

/** "Neue Version herunterladen" on Home (can be put off for a few days) and in the settings. */
export function UpdateCard({ place }: { place: 'home' | 'settings' }) {
  const u = useUpdate();
  const [later, setLater] = useState(false);
  const [sheet, setSheet] = useState(false);
  if (!u || (place === 'home' && (later || updateDismissed(u.version)))) return null;
  const titles = u.notes.map((n) => splitNote(n).title ?? splitNote(n).text);
  return (
    <>
      <div className={`update-card${place === 'home' ? ' compact' : ''}`} role="region" aria-label={`Neues Update ${u.version}`}>
        <div className="head">
          <span className="orb">
            <ArrowDownToLine size={22} />
          </span>
          <div className="titles">
            <div className="t">
              Neues Update <span className="new">{u.version}</span>
            </div>
            <div className="s">{place === 'home' && titles.length ? titles.join(' · ') : u.url ? 'Deine Chats bleiben beim Update erhalten' : 'Tippe auf Aktualisieren, um sie zu laden'}</div>
          </div>
          {place === 'home' && (
            <button className="x" aria-label="Später erinnern" title="Später" onClick={() => (dismissUpdate(u.version), setLater(true))}>
              <X size={18} />
            </button>
          )}
        </div>
        {titles.length > 0 && (
          <ul className="notes">
            {titles.slice(0, 3).map((t) => (
              <li key={t}>
                <Sparkles size={14} /> <span>{t}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <UpdateButton u={u} className="btn primary" />
          {u.notes.length > 0 && (
            <button className="btn glass" onClick={() => setSheet(true)}>
              Neuerungen
            </button>
          )}
        </div>
      </div>
      {sheet && <WhatsNewSheet version={u.version} notes={u.notes} update={u} onClose={() => setSheet(false)} />}
    </>
  );
}

/** The news of a version, each with its symbol. */
export function NoteList({ notes }: { notes: string[] }) {
  return (
    <ul className="note-list">
      {notes.map((n, i) => {
        const { title, text } = splitNote(n);
        return (
          <li key={i}>
            <span className="ic">{noteIcon(title ?? n)}</span>
            <span>
              {title && <b>{title}</b>}
              <span>{text}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** What is new: before updating (with the download) or once after it ("Neu in Verda"). */
export function WhatsNewSheet({ version, notes, update, onClose }: { version: string; notes: string[]; update?: UpdateInfo; onClose: () => void }) {
  const nav = useNavigate();
  const plus = usePlus();
  const installed = !update;
  return (
    <Modal onClose={onClose}>
      <div className="whatsnew">
        <div className="hero">
          <span className="ver">Version {version}</span>
          <h3>{installed ? `Neu in Verda ${version}` : 'Das ist neu'}</h3>
          <p>{installed ? 'Schön, dass du wieder da bist! Das hat sich geändert:' : 'Das bringt dir die neue Version:'}</p>
        </div>
        <NoteList notes={notes} />
        <div className="actions">
          {update ? (
            <UpdateButton u={update} className="btn large block" label={`Version ${update.version} herunterladen`} />
          ) : (
            <>
              {plus.offered && !plus.active && (
                <button className="btn gold large block" onClick={() => (onClose(), nav('/settings/plus'))}>
                  <Crown size={19} strokeWidth={2.4} /> Verda Plus entdecken
                </button>
              )}
              <button className={`btn block ${plus.offered && !plus.active ? 'secondary' : 'large'}`} onClick={onClose}>
                Weiter
              </button>
            </>
          )}
        </div>
        {update?.url && <p className="fine">Die Datei wird im Browser heruntergeladen. Öffne sie und tippe auf „Installieren“ – deine Chats und Einstellungen bleiben erhalten.</p>}
      </div>
    </Modal>
  );
}
