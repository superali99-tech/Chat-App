# Verda – Schnittstellen

Verda hat zwei Schnittstellen:

- eine **REST-API** für Konten, Chats, Medien und Verwaltung
- eine **Socket.IO-Verbindung** für alles in Echtzeit: Nachrichten, Bestätigungen, Präsenz, Anrufe

Alle Inhalte privater Nachrichten sind auf beiden Wegen nur Chiffretext (siehe [SECURITY.md](SECURITY.md)).

## Adressen

| Betrieb | REST | Socket.IO |
|---|---|---|
| Entwicklung | `http://localhost:4000` | `http://localhost:4000`, Pfad `/socket.io` |
| Docker / Produktion | `https://<domain>/api` | `https://<domain>`, Pfad `/api/socket.io` |

Die vollständige, interaktive Beschreibung aller rund 240 REST-Endpunkte erzeugt der Server selbst:

- OpenAPI-Oberfläche: **`/docs`**, z. B. `https://chat.example.com/api/docs`
- maschinenlesbar: `/docs/json`

## Authentifizierung

1. `POST /auth/otp/request` mit `{ phone }` sendet einen 6-stelligen SMS-Code (10 Minuten gültig).
2. `POST /auth/otp/verify` mit `{ phone, code, device: { name, platform, … } }` liefert eines von beiden:
   - `accessToken` (JWT, 15 Minuten) und `refreshToken`
   - bei aktivierter Zwei-Schritt-PIN ein `stepToken` für `POST /auth/pin/verify`
3. Jede weitere Anfrage sendet den Header `Authorization: Bearer <accessToken>`.
4. `POST /auth/refresh` mit `{ refreshToken }` liefert ein neues Tokenpaar. Das alte Refresh-Token wird dabei ungültig (Rotation).

Passkeys:

- `POST /auth/passkey/register/options|verify` registriert einen Passkey (angemeldet).
- `POST /auth/passkey/login/options|verify` meldet mit Passkey an.

Ein neues Gerät verknüpft man per QR-Code mit `POST /link/start` und `GET /link/status/:token`.

Fehler haben immer die Form `{ "error": "<code>", "message": "<Text für Menschen>" }` mit passendem HTTP-Status. Beispiele: `400 validation_error`, `401 unauthorized`, `403 account_banned`, `429 otp_rate_limited`, `503 ai_not_configured`.

## REST-Bereiche (Auswahl)

| Pfad | Zweck |
|---|---|
| `GET /health`, `GET /config` | Zustand; öffentliche Client-Konfiguration: Feature-Flags, Wartung, Ankündigungen, eingerichtete Integrationen, Limits, VAPID-Schlüssel |
| `/me/*` | Profil, Einstellungen, Privatsphäre, Zwei-Schritt-PIN, Datenexport (`GET /me/export`), Konto löschen |
| `/keys/*` | öffentliche Geräteschlüssel: Geräteschlüssel, signierter Prekey, Einmal-Prekeys, Prekey-Bundles anderer Geräte |
| `/users/*`, `/contacts/*`, `/blocks` | Nutzersuche (Nummer, Benutzername), Kontaktabgleich, Blockieren |
| `/chats/*`, `/invite/*`, `/chat-lists`, `/broadcast-lists` | Chats und Gruppen anlegen, Mitglieder, Rollen, Einladungslinks, Einstellungen pro Chat, Listen |
| `/media/*` | `POST /media/e2ee` (verschlüsselter Blob), `POST /media/public` (Profil-/Kanalbilder), `GET /media/:id` (mit Range-Unterstützung) |
| `/calls/*` | Anruf starten, beitreten, Anrufliste, `GET /calls/ice` (STUN/TURN mit kurzlebigen Zugangsdaten), Anruflinks und Gäste |
| `/status/*` | Status-Updates, Ansichten, Antworten |
| `/channels/*` | Kanäle, Beiträge, Reaktionen, Statistiken, Verifizierungsantrag |
| `/communities/*`, `/community-invite/*` | Communities, Gruppen, Ankündigungsgruppe |
| `/business/*`, `/orders` | Unternehmensprofil, Katalog, Bestellungen, Kunden, automatische Nachrichten, Team, Statistik |
| `/ai/*` | KI-Status, Einwilligung, Unterhaltungen (Antwort als Server-Sent-Events-Stream), `POST /ai/assist` für ausdrücklich freigegebene Inhalte |
| `/backups` | verschlüsseltes Chat-Backup hoch- und herunterladen |
| `/push/*` | Web-Push-Abonnement bzw. FCM-/APNs-Token registrieren, Testbenachrichtigung |
| `/reports`, `/support/*`, `/notifications` | Meldungen, Support-Tickets, In-App-Benachrichtigungen |
| `/admin/*` | Admin-Dashboard; Rechte je nach Rolle, jede Aktion im Audit-Protokoll |
| `/util/*` | Link-Vorschau (SSRF-geschützt), GIF-Suche und -Proxy |

## Echtzeit (Socket.IO)

Verbinden mit `auth: { token: <accessToken> }`. Der Server ordnet jede Verbindung einem Nutzer und einem Gerät zu.

Anfragen mit Antwort nutzen Socket.IO-Acknowledgements:

```js
socket.emit('msg:send', data, (ack) => …)
```

Die Antwort ist `{ ok: true, … }` oder `{ ok: false, error }`.

### Client → Server

| Ereignis | Daten | Zweck |
|---|---|---|
| `msg:send` | `{ id, chatId, kind: 'pairwise'\|'group', payload?, envelopes: [{ deviceId, type, body }], devices?, mentions?, notify }` | Nachricht senden: paarweise ein Umschlag pro Zielgerät, in Gruppen ein Sender-Key-Chiffretext. `notify` ist nur ein Hinweis für die Push-Benachrichtigung, nie Text |
| `sync:pull` | `{ limit? }` | noch nicht zugestellte Nachrichten dieses Geräts abholen |
| `msg:ack` | `{ ids }` | Empfang bestätigen. Der Server löscht dann den Chiffretext und meldet „zugestellt“ |
| `msg:read`, `msg:played` | `{ chatId, seq }` bzw. Nachricht | Lese- bzw. Abspielbestätigung, sofern eingeschaltet |
| `typing` | `{ chatId, state: 'typing'\|'recording'\|'stopped' }` | Tipp-Anzeige |
| `presence:sub`, `presence:unsub` | `{ userIds }` | Online-Status abonnieren, gemäß Privatsphäre-Einstellungen |
| `call:join`, `call:leave`, `call:decline` | `{ callId }` | Anruf beitreten, verlassen, ablehnen |
| `call:signal` | `{ callId, to, data }` | WebRTC-Signalisierung: Offer, Answer, ICE |

### Server → Client

| Ereignis | Bedeutung |
|---|---|
| `msg:new` | neue Nachricht für dieses Gerät (Chiffretext) |
| `receipt` | `{ chatId, messageIds, userId, type: 'delivered'\|'read'\|'played', at }`: Zustell-, Lese- bzw. Abspielbestätigung für eigene Nachrichten |
| `typing`, `presence` | Tipp-Anzeige, Online-Status |
| `chat:update`, `chat:state`, `chat:read`, `chat:cleared`, `chat:deleted` | Änderungen an Chats und an den eigenen Chat-Einstellungen (Stummschalten, Archivieren, Anheften), auch von eigenen anderen Geräten |
| `call:incoming`, `call:state`, `call:participant-joined`, `call:participant-left`, `call:signal`, `call:handled`, `call:ended` | Anrufablauf |
| `keys:low` | Einmal-Prekeys gehen zur Neige; der Client lädt neue hoch |
| `devices:changed`, `profile:update`, `contacts:update`, `contact:phone_changed`, `blocks:update` | Änderungen an Geräten, Profilen und Kontakten |
| `status:new`, `status:viewed`, `status:liked`, `status:answer` | Status-Updates |
| `channel:post`, `community:update`, `order:update`, `support:reply` | Kanäle, Communities, Bestellungen, Support |
| `config:update`, `session:revoked` | Feature-Flags/Wartung geändert; Sitzung wurde widerrufen, Client meldet sich ab |

### Nachrichtenfluss

```
Absender-Gerät                         Server                          Empfänger-Gerät
encrypt (Double Ratchet / Sender Key)
msg:send ───────────────────────────▶  speichert Chiffretext pro Gerät
                                       msg:new ──────────────────────▶  decrypt, lokal speichern
                                                                        msg:ack
                                       löscht Chiffretext  ◀───────────
receipt („zugestellt“) ◀─────────────
```

Offline-Geräte holen ausstehende Nachrichten nach dem Verbinden mit `sync:pull` ab. Wer keine aktive Verbindung hat, bekommt eine Push-Benachrichtigung: Web Push, FCM oder APNs. Sie enthält keinen Nachrichtentext.

## Eigene Clients und Erweiterungen

**Verschlüsselung**

`@verda/crypto` (`packages/crypto`) ist ohne Abhängigkeit zum Server nutzbar. Es enthält:

- X3DH, Double Ratchet, Sender Keys
- Sicherheitsnummern
- Datei- und Backup-Verschlüsselung

**Integrationstest als Beispiel**

`apps/server/test/flow.test.ts` zeigt den vollständigen Ablauf mit zwei echten Clients: Registrierung, Schlüssel, verschlüsselte Nachrichten, Anrufe. Der Test eignet sich als Vorlage für eigene Clients.
