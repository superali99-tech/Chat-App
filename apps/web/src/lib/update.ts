/** "Neue Version herunterladen": what this installation can update to, and what is new. */
import { useMemo } from 'react';
import { APP_VERSION, isNativeApp } from './config';
import { useApp, type ServerConfig } from './store';

export function newerVersion(a: string, b: string) {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

export interface UpdateInfo {
  version: string;
  notes: string[];
  /** the app to download (Android); without it, reloading updates the web app */
  url?: string;
}

export function updateFrom(config: ServerConfig | null): UpdateInfo | null {
  if (!config) return null;
  if (isNativeApp()) {
    // the newest release of the app (release.json on GitHub), else an update announcement with a download link
    const r = config.appRelease;
    if (r && newerVersion(r.version, APP_VERSION)) return { version: r.version, notes: r.notes, url: r.url };
    const a = config.announcements?.find((x) => x.kind === 'update' && x.url && x.version && newerVersion(x.version, APP_VERSION));
    return a ? { version: a.version!, notes: a.body ? [a.body] : [], url: a.url } : null;
  }
  if (config.latestVersion && newerVersion(config.latestVersion, APP_VERSION)) {
    const a = config.announcements?.find((x) => x.kind === 'update' && x.version === config.latestVersion);
    return { version: config.latestVersion, notes: a?.body ? [a.body] : [] };
  }
  return null;
}

export function useUpdate(): UpdateInfo | null {
  const config = useApp((s) => s.config);
  return useMemo(() => updateFrom(config), [config]);
}

/** Web: fetch the new files and reload. (The apps download the new APK through a link instead.) */
export async function reloadForUpdate() {
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  await reg?.update().catch(() => {});
  if (reg?.waiting) reg.waiting.postMessage('skip-waiting');
  setTimeout(() => location.reload(), 300);
}

const DISMISS_KEY = 'verda.update.later';

/** "Später" on Home hides the card for that version for three days; the settings keep showing it. */
export function updateDismissed(version: string) {
  try {
    const d = JSON.parse(localStorage.getItem(DISMISS_KEY) || 'null') as { v: string; until: number } | null;
    return !!d && d.v === version && d.until > Date.now();
  } catch {
    return false;
  }
}

export function dismissUpdate(version: string) {
  localStorage.setItem(DISMISS_KEY, JSON.stringify({ v: version, until: Date.now() + 3 * 86_400_000 }));
}

/** A note "Titel: Text" is shown with its title in bold. */
export function splitNote(note: string): { title: string | null; text: string } {
  const i = note.indexOf(': ');
  return i > 0 && i < 40 ? { title: note.slice(0, i), text: note.slice(i + 2) } : { title: null, text: note };
}

/** What is new in the versions of this app, shown once after updating (and in release.json). */
export const RELEASE_NOTES: Record<string, string[]> = {
  '1.8.3': [
    'Verda Plus kaufen ohne Bankkarte: Monat oder Jahr auswählen, kaufen – und alles ist sofort freigeschaltet.',
    'Business-Konto: Auch hier brauchst du keine Karte mehr. Nach dem Kauf ist dein Unternehmen sofort aktiv.',
  ],
  '1.8.2': [
    'Kontakte: Erlaubst du den Zugriff, erkennt Verda das jetzt richtig und zeigt dir, wer schon dabei ist.',
    'Besser auf Tablets: Die Leiste am unteren Rand verdeckt keine Knöpfe mehr.',
  ],
  '1.8.1': [
    'Plus abonnieren: Name, Adresse und Bankkarte in drei einfachen Schritten. Im ersten Monat wird nichts abgebucht.',
    'Neue Preise für Plus: 20,99 € im Monat oder 69,99 € im Jahr – jetzt überall in der App.',
    'Mehr Sicherheit: Deine Kartennummer gibst du nur bei Stripe ein. Verda sieht und speichert sie nicht.',
  ],
  '1.8.0': [
    'Alles kommt weich: Seiten, Fenster und Menüs gleiten jetzt sanft herein, statt plötzlich da zu sein.',
    'Verda Plus im neuen Design: Mit vielen neuen Vorteilen, als Monats- oder günstiges Jahresabo.',
    'KI ohne API-Schlüssel: Mit Verda Plus ist der KI-Assistent inklusive. Ohne Plus kannst du einen eigenen Schlüssel eintragen.',
    'Nachrichten-Effekte: Verschicke Nachrichten mit Konfetti, Feuerwerk, Herzen oder Goldregen – halte dafür den Senden-Knopf gedrückt.',
    'Später senden: Schreibe jetzt und lass die Nachricht zur passenden Zeit ankommen, auch wenn dein Handy aus ist.',
    'Mehr Auswahl mit Plus: 12 App-Farben, Hintergründe, Sprechblasen, Profil-Symbole, Töne und zwei neue Sticker-Pakete.',
    'Unsichtbar-Modus und Chat-Statistik: Tippen verbergen, Status unerkannt ansehen und sehen, wann in einem Chat am meisten los ist.',
    'App-Updates: Unter „Du“ siehst du neue Updates und alle Neuerungen auf einen Blick.',
    'Fehler behoben: Abgeschnittene und verrutschte Schrift in Knöpfen und Kästchen ist korrigiert.',
  ],
  '1.7.1': [
    'Neues App-Symbol: Verda trägt zum neuen Jahr ein Feuerwerk und eine goldene 2027.',
  ],
  '1.7.0': [
    'Frohes neues Jahr 2027: Verda startet mit einem Feuerwerk. Abschalten kannst du es unter Du → Design → Start-Animation.',
    'Neue Tastenleiste: Chats, Aktuelles, Communitys, Anrufe und „Du“ – mit deinem Profilbild und einem Punkt, wenn es Neues gibt.',
    'Alles unter „Du“: Profil, Konten und alle Einstellungen stehen jetzt in einer übersichtlichen Liste.',
    'Aufgeräumt: Design, App-Sprache und Chats haben eigene Seiten, und die Listen sind klarer und ruhiger.',
    'KI und Server: Den KI-Assistenten öffnest du über „KI fragen“ bei den Chats, die Server über Communitys oder das Menü oben rechts.',
  ],
  '1.5.0': [
    'Anruf-Bildschirm: Ruft dich jemand an, erscheint „Anruf von Alex“ mit Annehmen und Ablehnen – wie bei einem normalen Anruf, auch auf dem Sperrbildschirm und mit deinem Klingelton.',
    'Benachrichtigungen bei geschlossener App: Neue Nachrichten und Anrufe kommen auch an, wenn Verda geschlossen ist (sobald dein Server Firebase eingerichtet hat).',
    'Name aus deinen Kontakten: Anrufe zeigen den Namen, unter dem du die Person gespeichert hast.',
    'Für Admins: Firebase unter Du → Administration → „Push & Anrufe“ einrichten – zwei Dateien hochladen, mit Schritt-für-Schritt-Anleitung.',
  ],
  '1.4.1': [
    'Start-Animation: Sie kommt jetzt auch, wenn du Verda nach mindestens 30 Sekunden wieder öffnest – nicht nur beim allerersten Start.',
    'Kommt nicht in die Quere: Öffnest du Verda über eine Benachrichtigung, für einen Anruf oder nach dem Auswählen eines Fotos, bleibt sie weg. Antippen oder „Zurück“ überspringt sie.',
  ],
  '1.4.0': [
    'Testzeitraum beenden: Verda Plus testen und jederzeit selbst beenden – unter Du → Abos → Verda Plus.',
  ],
  '1.3.0': [
    'Anmelden: Verschickt dein Server keine SMS, zeigt die App den Code direkt an – auch für bestehende Konten.',
  ],
  '1.2.2': [
    'Verda Plus abonnieren: Direkt in der App bezahlen – Plus ist sofort nach der Zahlung aktiv.',
    'Business-Konto: Die einmalige Gebühr per Karte bezahlen, danach ist alles sofort freigeschaltet.',
    'Klarer: Braucht dein Verda-Server ein Update, sagt die App das jetzt deutlich.',
  ],
  '1.2.1': [
    'Verda Plus: Jetzt immer in den Einstellungen – mit allen Vorteilen und deinen Abos auf einen Blick.',
    'Stabiler: Hakt ein Bildschirm, lädt er auf Tippen neu, statt die ganze App anzuhalten.',
    'Fehlerkorrekturen: Feinschliff bei Business-Konto, Widget und Stickern.',
  ],
  '1.2.0': [
    'Verda Plus: Premium-Sticker, App-Farben, eigene Schnellreaktionen und mehr – 1 Monat kostenlos testen.',
    'Widget: Neue Nachrichten und deine letzten Anrufe direkt auf dem Startbildschirm.',
    'Business-Konto: Mit Steuerdaten einrichten und Profil, Katalog, Bestellungen und Team freischalten.',
    'Alles öffnet sofort: Seiten erscheinen ohne Ladekreis, Neues lädt im Hintergrund.',
    'Benachrichtigungen: Verda meldet neue Nachrichten und Anrufe, auch wenn die App im Hintergrund ist.',
    'Kontakte finden: Sieh auf einen Blick, wer aus deinem Adressbuch Verda nutzt.',
    'Bessere Verbindung: Verda verbindet sich sofort neu, und Menüs öffnen immer gut erreichbar.',
    'Updates in der App: Neue Versionen erscheinen auf dem Startbildschirm – mit allen Neuerungen.',
  ],
};

const NEWS_KEY = 'verda.newsRead';

/** The news of this version have not been opened in the settings yet. */
export const newsUnread = () => !!RELEASE_NOTES[APP_VERSION] && localStorage.getItem(NEWS_KEY) !== APP_VERSION;
export const markNewsRead = () => localStorage.setItem(NEWS_KEY, APP_VERSION);

const SEEN_KEY = 'verda.seenVersion';

/** The version whose "Neu in Verda" this installation has shown (or skipped, on a fresh login). */
export function seenVersion() {
  return localStorage.getItem(SEEN_KEY);
}

export function markVersionSeen() {
  localStorage.setItem(SEEN_KEY, APP_VERSION);
}
