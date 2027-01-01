/**
 * After the start: "Neu in Verda" once after an update, and in the Android app the request to allow access to
 * the contacts and notifications (after logging in, and once for people who updated from an older version).
 */
import { useEffect, useState } from 'react';
import { Bell, Check, Contact } from 'lucide-react';
import { Modal, Spinner } from './ui';
import { WhatsNewSheet } from './UpdateCard';
import { APP_VERSION, isNativeApp } from '../lib/config';
import { RELEASE_NOTES, markVersionSeen, newerVersion, seenVersion, splitNote } from '../lib/update';
import { toast, useApp } from '../lib/store';
import { syncDeviceContacts } from '../lib/contacts';
import type { Permission } from '../lib/native';

const ASKED_KEY = 'verda.permissions.asked';

/** Asked at most twice, a week apart, unless both are allowed or blocked for good. */
async function permissionsToAsk(): Promise<boolean> {
  if (!isNativeApp()) return false;
  let asked: { at: number; count: number } | null = null;
  try {
    asked = JSON.parse(localStorage.getItem(ASKED_KEY) || 'null');
  } catch {
    /* ignore */
  }
  if (asked && (asked.count >= 2 || Date.now() - asked.at < 7 * 86_400_000)) return false;
  const native = await import('../lib/native');
  const [c, n] = await Promise.all([native.contactsPermission(), native.notificationPermission()]);
  return c === 'prompt' || n === 'prompt';
}

/** The notes of every version after `seen` up to this one (an update can skip versions; no `seen`: an installation
 * from before "Neu in Verda" existed, so everything is new to it). Oldest first, so the big features come before
 * the fixes, and a topic ("Verda Plus: …") only once. */
function notesSince(seen: string | null): string[] {
  const titles = new Set<string>();
  return Object.entries(RELEASE_NOTES)
    .filter(([v]) => !newerVersion(v, APP_VERSION) && (seen === null || newerVersion(v, seen)))
    .sort(([a], [b]) => (newerVersion(a, b) ? 1 : -1))
    .flatMap(([, notes]) => notes)
    .filter((n) => {
      const title = splitNote(n).title;
      if (!title) return true;
      if (titles.has(title)) return false;
      titles.add(title);
      return true;
    });
}

function rememberAsked() {
  let count = 0;
  try {
    count = JSON.parse(localStorage.getItem(ASKED_KEY) || 'null')?.count ?? 0;
  } catch {
    /* ignore */
  }
  localStorage.setItem(ASKED_KEY, JSON.stringify({ at: Date.now(), count: count + 1 }));
}

export function StartSheets() {
  const phase = useApp((s) => s.phase);
  const [step, setStep] = useState<null | 'whatsnew' | 'permissions'>(null);
  // the version whose news this installation showed last, before this start marks the current one as seen
  const [seenAtStart] = useState(seenVersion);

  useEffect(() => {
    if (phase !== 'ready') return;
    let cancelled = false;
    const t = setTimeout(async () => {
      const seen = seenVersion();
      if (RELEASE_NOTES[APP_VERSION] && seen !== APP_VERSION && (seen === null || newerVersion(APP_VERSION, seen))) {
        if (!cancelled) setStep('whatsnew');
        return;
      }
      if (seen !== APP_VERSION) markVersionSeen();
      if ((await permissionsToAsk()) && !cancelled) setStep('permissions');
      else void syncDeviceContacts().catch(() => {});
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [phase]);

  const afterWhatsNew = async () => {
    markVersionSeen();
    const ask = await permissionsToAsk();
    setStep(ask ? 'permissions' : null);
    if (!ask) void syncDeviceContacts().catch(() => {});
  };

  if (step === 'whatsnew') return <WhatsNewSheet version={APP_VERSION} notes={notesSince(seenAtStart)} onClose={() => void afterWhatsNew()} />;
  if (step === 'permissions') return <PermissionSheet onClose={() => (rememberAsked(), setStep(null))} />;
  return null;
}

/** "Verda einrichten": access to the contacts and notifications, each with what it is for. */
function PermissionSheet({ onClose }: { onClose: () => void }) {
  const [contacts, setContacts] = useState<Permission | null>(null);
  const [notes, setNotes] = useState<Permission | null>(null);
  const [busy, setBusy] = useState<null | 'contacts' | 'notifications' | 'all'>(null);
  const [found, setFound] = useState<number | null>(null);

  const readContacts = () =>
    void syncDeviceContacts(true)
      .then((r) => r && setFound(r.registered))
      .catch(() => {});

  // also when coming back from the Android settings, where a blocked permission can be allowed
  useEffect(() => {
    let stop: (() => void) | null = null;
    let gone = false;
    void import('../lib/native').then(async (n) => {
      let before: Permission | null = null;
      const look = async () => {
        const [c, p] = await Promise.all([n.contactsPermission(), n.notificationPermission()]);
        if (gone) return;
        if (before === 'denied' && c === 'granted') readContacts();
        before = c;
        setContacts(c);
        setNotes(p);
      };
      if (!gone) stop = n.onAppReturn(() => void look());
      await look();
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  const allowContacts = async () => {
    const p = await (await import('../lib/native')).requestContactsPermission();
    setContacts(p);
    if (p === 'granted') readContacts();
  };
  const allowNotifications = async () => {
    const p = await (await import('../lib/native')).requestNotificationPermission();
    setNotes(p);
  };
  const run = async (what: 'contacts' | 'notifications' | 'all') => {
    setBusy(what);
    try {
      if ((what === 'contacts' || what === 'all') && contacts === 'prompt') await allowContacts();
      if ((what === 'notifications' || what === 'all') && notes === 'prompt') await allowNotifications();
    } catch {
      toast('Das hat nicht geklappt. Du kannst es in den Einstellungen erneut versuchen.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const loading = contacts === null || notes === null;
  const open = (contacts === 'prompt' ? 1 : 0) + (notes === 'prompt' ? 1 : 0);

  const status = (p: Permission | null, what: 'contacts' | 'notifications') =>
    p === 'granted' ? (
      <span className="done">
        <Check size={16} strokeWidth={3} /> Erlaubt
      </span>
    ) : p === 'denied' ? (
      <button className="btn small secondary" onClick={() => void import('../lib/native').then((n) => n.openAppSettings())}>
        Öffnen
      </button>
    ) : (
      <button className="btn small" disabled={!!busy || loading} onClick={() => void run(what)}>
        {busy === what ? <Spinner size={14} /> : 'Erlauben'}
      </button>
    );

  return (
    <Modal onClose={onClose}>
      <div className="perm-sheet">
        <div className="hero">
          <div className="icons" aria-hidden="true">
            <span>
              <Contact size={30} />
            </span>
            <span>
              <Bell size={30} />
            </span>
          </div>
          <h3>Verda einrichten</h3>
          <p>Zwei Erlaubnisse, damit Verda wie ein richtiger Messenger funktioniert. Du kannst sie jederzeit in den Android-Einstellungen ändern.</p>
        </div>

        <div className="perm-card">
          <span className="ic" style={{ background: 'linear-gradient(135deg, #22d3ee, #0891b2)' }}>
            <Contact size={22} />
          </span>
          <div className="txt">
            <b>Zugriff auf Kontakte</b>
            <span>
              {found !== null
                ? found === 0
                  ? 'Gelesen. Bisher nutzt noch keiner deiner Kontakte Verda.'
                  : found === 1
                    ? '1 deiner Kontakte nutzt Verda'
                    : `${found} deiner Kontakte nutzen Verda`
                : contacts === 'denied'
                  ? 'Noch nicht erlaubt. Tippe auf „Öffnen“, dann auf „Berechtigungen“ und „Kontakte“.'
                  : 'Sieh, wer aus deinem Adressbuch Verda nutzt, und schreib ihnen direkt.'}
            </span>
          </div>
          {status(contacts, 'contacts')}
        </div>

        <div className="perm-card">
          <span className="ic" style={{ background: 'linear-gradient(135deg, #fb7185, #e11d48)' }}>
            <Bell size={22} />
          </span>
          <div className="txt">
            <b>Benachrichtigungen</b>
            <span>{notes === 'denied' ? 'Noch nicht erlaubt. Tippe auf „Öffnen“ und dann auf „Benachrichtigungen“.' : 'Für neue Nachrichten und Anrufe – damit du nichts verpasst.'}</span>
          </div>
          {status(notes, 'notifications')}
        </div>

        <div className="actions">
          {open > 0 ? (
            <>
              <button className="btn large block" disabled={!!busy || loading} onClick={() => void run('all')}>
                {busy === 'all' ? <Spinner size={18} /> : open === 2 ? 'Beides erlauben' : 'Erlauben'}
              </button>
              <button className="btn ghost block" onClick={onClose}>
                Später
              </button>
            </>
          ) : (
            <button className="btn large block" onClick={onClose}>
              Fertig
            </button>
          )}
        </div>
        <p className="fine">Namen und Nummern deiner Kontakte werden an deinen Verda-Server übertragen, damit er erkennt, wer Verda nutzt. Sie werden nicht weitergegeben und nicht für Werbung genutzt.</p>
      </div>
    </Modal>
  );
}
