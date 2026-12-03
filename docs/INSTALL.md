# Verda – Installation und Betrieb

Diese Anleitung beschreibt:

- die lokale Entwicklungsumgebung,
- den Betrieb eines eigenen Servers mit Docker,
- die Konfiguration aller externen Dienste,
- das Bauen der Apps für Windows, macOS, Linux, Android und iOS.

Was ohne Schlüssel funktioniert und was nicht, steht in [FEATURES.md](FEATURES.md).

## Inhalt

1. [Überblick](#1-überblick)
2. [Lokale Entwicklung](#2-lokale-entwicklung)
3. [Eigener Server mit Docker Compose](#3-eigener-server-mit-docker-compose)
4. [Konfiguration der externen Dienste](#4-konfiguration-der-externen-dienste)
5. [Web-App und PWA](#5-web-app-und-pwa)
6. [Desktop-App (Windows, macOS, Linux)](#6-desktop-app-windows-macos-linux)
7. [Android-App](#7-android-app)
8. [iOS-App](#8-ios-app)
9. [Automatische Builds mit GitHub Actions](#9-automatische-builds-mit-github-actions)
10. [Tests](#10-tests)
11. [Updates, Datensicherung, Fehlersuche](#11-updates-datensicherung-fehlersuche)

---

## 1. Überblick

| Teil | Ordner | Technik |
|---|---|---|
| API-Server | `apps/server` | Node.js 22, Fastify, Socket.IO, PostgreSQL 16, Redis 7 |
| Web-App / PWA | `apps/web` | React, Vite, Service Worker, Web Push, WebRTC |
| Verschlüsselung | `packages/crypto` | X3DH, Double Ratchet, Sender Keys (Signal-Spezifikationen) |
| Desktop | `apps/desktop` | Electron (die Web-App ist fest eingebaut) |
| Android / iOS | `apps/mobile` | Capacitor (die Web-App ist fest eingebaut, native Push-Dienste) |
| Betrieb | `infra` | Docker Compose, nginx, Caddy (HTTPS), coturn (TURN) |

Alle Apps sprechen mit **einem** Verda-Server. Wer ihn betreibt, ist der Betreiber im Sinne des Datenschutzes; siehe [PRIVACY.md](PRIVACY.md).

## 2. Lokale Entwicklung

**Voraussetzungen**

- Node.js 22 oder neuer
- pnpm 10 (`npm install -g pnpm@10`)
- Docker (für PostgreSQL und Redis) oder eine eigene Installation beider Dienste

```bash
# Datenbank und Cache
docker run -d --name verda-pg -e POSTGRES_USER=verda -e POSTGRES_PASSWORD=verda -e POSTGRES_DB=verda -p 5432:5432 postgres:16-alpine
docker run -d --name verda-redis -p 6379:6379 redis:7-alpine

# Abhängigkeiten (das Electron-Programm wird nur für die Desktop-App gebraucht)
ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install

# Server-Konfiguration (die Vorgaben passen für die lokale Entwicklung)
cp apps/server/.env.example apps/server/.env

# Server (http://localhost:4000) und Web-App (http://localhost:5173) starten
pnpm dev
```

Die Datenbanktabellen werden beim Serverstart automatisch angelegt (`AUTO_MIGRATE=true`).

**Anmelden ohne SMS-Anbieter**

Mit `SMS_PROVIDER=console` wird kein SMS versendet. Der Code steht im Server-Log, und im Entwicklungsmodus zeigt die App ihn zusätzlich an.

Zum Testen eignen sich Nummern der Form `+99900` plus mindestens sechs Ziffern, z. B. `+99900123456`. Sie werden nur akzeptiert, wenn `NODE_ENV` nicht `production` ist.

Um sich selbst zum Administrator zu machen, die eigene Nummer in `ADMIN_PHONES` eintragen und neu anmelden.

**Zwei Nutzer gleichzeitig**

Zwei verschiedene Browser oder zwei Browserprofile verwenden, z. B. ein normales und ein privates Fenster. Pro Browserprofil ist nur ein Konto gleichzeitig aktiv, weil die Schlüssel im Browser gespeichert sind.

**API-Dokumentation**

Die interaktive Beschreibung aller Endpunkte liegt unter http://localhost:4000/docs. Eine Übersicht steht in [API.md](API.md).

## 3. Eigener Server mit Docker Compose

Der Ordner `infra` enthält eine vollständige Installation. Sie besteht aus API-Server, Web-App hinter nginx, PostgreSQL und Redis. Optional kommen HTTPS mit automatischen Zertifikaten und ein eigener TURN-Server für Anrufe dazu.

### 3.1 Ausprobieren auf dem eigenen Rechner

```bash
cd infra
./setup.sh                      # legt infra/.env mit zufälligen Geheimnissen an
docker compose up -d --build    # → http://localhost:8080
docker compose logs server | grep SMS    # Anmeldecodes (ohne SMS-Anbieter)
```

Die Seite ist absichtlich nur unter `localhost` erreichbar. Kamera, Mikrofon und die Verschlüsselung im Browser setzen HTTPS voraus. Für andere Geräte im Netz ist deshalb das HTTPS-Profil nötig.

### 3.2 Öffentlicher Server mit HTTPS

**Voraussetzungen**

- ein Linux-Server mit Docker (2 CPU, 4 GB RAM reichen für einige tausend Nutzer)
- ein DNS-Eintrag (A/AAAA), z. B. `chat.example.com`, der auf den Server zeigt
- offene Ports: 80/tcp und 443/tcp+udp, für TURN zusätzlich 3478/tcp+udp und 49160–49260/udp

```bash
git clone <repository> verda && cd verda/infra
./setup.sh chat.example.com
nano .env        # ADMIN_PHONES, SMS-Anbieter, optional KI-Schlüssel usw. eintragen (Abschnitt 4)
docker compose --profile tls up -d --build
```

Caddy holt das Zertifikat automatisch bei Let's Encrypt und leitet HTTP auf HTTPS um. Die Web-App ist danach unter `https://chat.example.com` erreichbar, die API unter `https://chat.example.com/api`.

**Eigener TURN-Server**

Ohne TURN scheitern manche Anrufe hinter strengen Firewalls oder Mobilfunk-NAT. Die Option „IP-Adresse in Anrufen schützen“ funktioniert nur mit TURN.

1. In `infra/.env` setzen:
   - `TURN_URLS=turn:chat.example.com:3478?transport=udp,turn:chat.example.com:3478?transport=tcp`
   - bei Cloud-Servern hinter NAT zusätzlich `TURN_EXTERNAL_IP` mit der öffentlichen IP
2. Starten:

   ```bash
   docker compose --profile tls --profile turn up -d --build
   ```

Der API-Server erzeugt pro Nutzer kurzlebige TURN-Zugangsdaten aus `TURN_SECRET`. Es gibt keine festen TURN-Passwörter.

Ein vorhandener TURN-Server, etwa ein eigener coturn oder ein Anbieter mit REST-API-Zugangsdaten, funktioniert genauso über `TURN_URLS` und `TURN_SECRET`.

**Hinter einem vorhandenen Reverse-Proxy**

Ohne Caddy den Container `web` (Port 8080) per Proxy veröffentlichen. Der Proxy muss WebSockets durchlassen und `X-Forwarded-For` und `X-Forwarded-Proto` setzen. Wenn der Proxy auf demselben Rechner läuft, `WEB_BIND=127.0.0.1` lassen.

### 3.3 Was die Container tun

| Dienst | Aufgabe | Daten |
|---|---|---|
| `postgres` | Konten, Chats, verschlüsselte Nachrichten bis zur Zustellung, Kanäle | Volume `pgdata` |
| `redis` | Echtzeit-Verteilung zwischen Server-Instanzen, Rate-Limits, Präsenz | Volume `redisdata` |
| `server` | REST-API, Socket.IO, Push, Hintergrundaufgaben | Medien im Volume `storage` |
| `web` | Web-App/PWA. Leitet `/api` und WebSockets an `server` weiter und setzt die Sicherheits-Header (u. a. Content-Security-Policy) | – |
| `caddy` (Profil `tls`) | HTTPS, HTTP/2 und HTTP/3, HSTS | Volumes `caddydata`, `caddyconfig` |
| `coturn` (Profil `turn`) | TURN-Relay für Anrufe, sperrt interne Netze als Ziel | – |

## 4. Konfiguration der externen Dienste

Alle Einstellungen stehen in `infra/.env` (Docker) bzw. `apps/server/.env` (ohne Docker). Eine kommentierte Liste aller Variablen enthält `apps/server/.env.example`.

Fehlt der Schlüssel eines Dienstes, startet Verda trotzdem. Die betroffene Funktion wird in der App als „nicht eingerichtet“ angezeigt, und die Admin-Übersicht listet den Status aller Integrationen.

| Funktion | Variablen | Ohne Konfiguration | Woher |
|---|---|---|---|
| **SMS-Codes** (Pflicht für den öffentlichen Betrieb) | `SMS_PROVIDER=twilio`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID` oder `TWILIO_FROM` | Codes stehen nur im Server-Log | Twilio-Konto, Messaging Service |
| **Geheimnisse** (Pflicht) | `JWT_SECRET`, `OTP_PEPPER` (je ≥ 32 Zeichen) | Server startet in Produktion nicht | `./setup.sh` oder `openssl rand -hex 32` |
| **Administratoren** | `ADMIN_PHONES` (E.164, kommagetrennt) | kein Admin-Zugang | eigene Nummer |
| **Anrufe über Firewalls** | `TURN_URLS`, `TURN_SECRET`, (`STUN_URLS`) | nur direkte Verbindungen und STUN | Profil `turn` (Abschnitt 3.2) |
| **Web Push** | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Schlüssel werden automatisch erzeugt und gespeichert | bei mehreren Server-Instanzen fest setzen |
| **Push Android** | `FCM_SERVICE_ACCOUNT_JSON` (Server) und `google-services.json` (App) | Android-App ohne Push | Firebase-Projekt (Abschnitt 7) |
| **Push iOS** | `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRODUCTION` | iOS-App ohne Push | Apple Developer → Keys (Abschnitt 8) |
| **KI-Assistent** | `ANTHROPIC_API_KEY`, optional `AI_MODEL`, `AI_EFFORT`, `AI_DAILY_LIMIT`, `AI_WEB_SEARCH`, `AI_MIN_AGE` | KI-Tab zeigt „nicht eingerichtet“ | console.anthropic.com. Der Schlüssel bleibt auf dem Server, siehe [PRIVACY-AI.md](PRIVACY-AI.md) |
| **GIF-Suche** | `GIPHY_API_KEY` | GIF-Suche ausgeblendet | developers.giphy.com |
| **E-Mail** (Zurücksetzen der Zwei-Schritt-PIN) | `SMTP_URL`, `MAIL_FROM` | PIN-Zurücksetzen per E-Mail nicht möglich | beliebiger SMTP-Anbieter |
| **Passkeys** | `WEBAUTHN_RP_ID` (Domain), `WEBAUTHN_ORIGINS` | in Docker automatisch aus `DOMAIN`/`PUBLIC_URL` | – |
| **Medienspeicher S3** | `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Docker-Volume `storage` | AWS S3, Cloudflare R2, Backblaze B2, MinIO mit öffentlicher Adresse |
| **Online-Zahlung im Business-Modus** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Händler hinterlegen einen eigenen Zahlungslink (PayPal.me, Stripe Payment Link …) | Roadmap, siehe [FEATURES.md](FEATURES.md) |

**Sicherheitshinweise**

- `infra/.env` und `apps/server/.env` nie einchecken. Beide sind in `.gitignore` eingetragen, `setup.sh` setzt die Rechte auf `600`.
- In Produktion verweigert der Server Testnummern und gibt SMS-Codes nie in der API aus.
- `TRUST_PROXY` bestimmt, welche Client-IP die Rate-Limits sehen. In Docker ist der Wert passend vorbelegt. Mit `true` könnten Clients ihre IP fälschen.

## 5. Web-App und PWA

Die Web-App ist die Adresse des Servers, z. B. `https://chat.example.com`. Sie lässt sich als App installieren:

- **Chrome/Edge (Windows, macOS, Linux, Android):** Menü → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“
- **Safari (iOS/iPadOS ab 16.4):** Teilen → „Zum Home-Bildschirm“. Push-Benachrichtigungen funktionieren auf iOS nur in der installierten Web-App.

Andere Server: In der Anmeldemaske unter **Server** lässt sich die Adresse eines anderen Verda-Servers eintragen.

## 6. Desktop-App (Windows, macOS, Linux)

Die Desktop-App enthält die Web-App fest und verbindet sich mit dem konfigurierten Server. Sie bietet:

- Infobereich/Menüleiste mit Ungelesen-Zähler
- Autostart und Deep-Links `verda://`
- Bildschirmfreigabe mit Auswahl von Fenster oder Bildschirm
- Rechtschreibprüfung
- dieselbe Content-Security-Policy wie der Webserver

**Bauen**, je auf dem passenden Betriebssystem (oder per GitHub Actions, Abschnitt 9):

```bash
pnpm install
pnpm --filter @verda/web build
VERDA_API_URL=https://chat.example.com/api pnpm --filter @verda/desktop dist:win     # oder dist:mac / dist:linux
# Ergebnis: apps/desktop/release/ (Windows: .exe, macOS: .dmg/.zip, Linux: .AppImage/.deb)
```

**Entwicklung:** `pnpm dev` laufen lassen und in einem zweiten Terminal `pnpm --filter @verda/desktop dev` starten.

**Serveradresse ändern, ohne neu zu bauen**

In der Datei `config.json` im App-Datenordner eintragen: `{ "apiUrl": "https://chat.example.com/api" }`.

| System | App-Datenordner |
|---|---|
| Windows | `%APPDATA%\Verda` |
| macOS | `~/Library/Application Support/Verda` |
| Linux | `~/.config/Verda` |

**Signieren**

Ohne Zertifikat sind die Installer unsigniert:

- Windows zeigt eine SmartScreen-Warnung.
- macOS blockiert die App, bis man sie über Rechtsklick → „Öffnen“ startet.

Für die Verteilung braucht es ein Code-Signing-Zertifikat. Unter macOS kommt eine Notarisierung über einen Apple-Developer-Account dazu. Die Geheimnisse dafür stehen in Abschnitt 9.

## 7. Android-App

**Voraussetzungen**

- Node.js 24 (für die Capacitor-CLI)
- JDK 21
- Android Studio mit Android SDK

```bash
pnpm install
pnpm --filter @verda/web build
cd apps/mobile
VERDA_API_URL=https://chat.example.com/api pnpm add:android   # erzeugt apps/mobile/android mit allen Berechtigungen
pnpm open:android                                              # in Android Studio öffnen → Run / Build → Generate Signed Bundle
```

Nach Änderungen an der Web-App: `pnpm --filter @verda/web build && pnpm --filter @verda/mobile sync`.

**Push-Benachrichtigungen (FCM)**

1. Im [Firebase-Konsole](https://console.firebase.google.com) ein Projekt anlegen und eine Android-App mit der Paket-ID `app.verda.messenger` hinzufügen.
2. `google-services.json` nach `apps/mobile/android/app/` kopieren.
3. Unter Projekteinstellungen → Dienstkonten einen privaten Schlüssel erzeugen. Den JSON-Inhalt einzeilig als `FCM_SERVICE_ACCOUNT_JSON` beim Server eintragen.

Die App legt eigene Benachrichtigungskanäle für Nachrichten und Anrufe an.

**Veröffentlichen**

Für den Play Store einen Upload-Schlüssel erzeugen und das signierte App-Bundle (`.aab`) hochladen. Für die Datenschutzangaben im Store dient [PRIVACY.md](PRIVACY.md) als Grundlage.

## 8. iOS-App

**Voraussetzungen**

- macOS mit Xcode 16 oder neuer
- Node.js 24
- für Geräte und den App Store ein Apple-Developer-Account

```bash
pnpm install
pnpm --filter @verda/web build
cd apps/mobile
VERDA_API_URL=https://chat.example.com/api pnpm add:ios
pnpm open:ios
```

**In Xcode**

1. Team und Bundle-ID (`app.verda.messenger`) wählen.
2. Unter „Signing & Capabilities“ hinzufügen:
   - **Push Notifications**
   - **Background Modes** mit „Audio“ und „Remote notifications“. Die `Info.plist`-Einträge setzt `pnpm add:ios` bereits.
3. Product → Archive → an TestFlight/App Store hochladen.

**Push (APNs)**

1. Unter developer.apple.com → Keys einen Schlüssel mit „Apple Push Notifications service“ anlegen.
2. Beim Server eintragen:
   - den Inhalt der `.p8`-Datei als `APNS_KEY_P8` (Zeilenumbrüche als `\n`)
   - `APNS_KEY_ID` und `APNS_TEAM_ID`
   - `APNS_PRODUCTION=true` für TestFlight- und App-Store-Builds

## 9. Automatische Builds mit GitHub Actions

| Workflow | Auslöser | Inhalt |
|---|---|---|
| `.github/workflows/ci.yml` | jeder Push und Pull Request | Typprüfung, Krypto-, Server-, Desktop- und Mobile-Tests, Web-Build, Browser-Tests mit zwei Nutzern, Docker-Stack mit Browser-Tests über nginx |
| `.github/workflows/release.yml` | manuell oder Tag `v*` | Installer für Windows, macOS und Linux, Android-APK (signiert, wenn Schlüssel vorhanden), iOS-Simulator-Build |

Die Ergebnisse stehen beim jeweiligen Workflow-Lauf unter „Artifacts“.

**Einstellungen im Repository (Settings → Secrets and variables → Actions)**

| Name | Art | Zweck |
|---|---|---|
| `VERDA_API_URL` | Variable | Standard-Server der Apps, z. B. `https://chat.example.com/api` |
| `GOOGLE_SERVICES_JSON` | Secret | Inhalt von `google-services.json` (Android-Push) |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | Secrets | signierte Android-Builds (APK und AAB) |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | Secrets | Code-Signing-Zertifikat (.p12, base64) für Windows/macOS |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Secrets | Notarisierung der macOS-App |

Signierte iOS-Builds für den App Store entstehen in Xcode (Abschnitt 8). Dafür sind Zertifikate und Provisioning-Profile des Apple-Accounts nötig.

## 10. Tests

| Befehl | Prüft |
|---|---|
| `pnpm typecheck` | TypeScript aller Pakete |
| `pnpm --filter @verda/crypto test` | Signal-Protokoll: Schlüsselaustausch, Ratchet, Gruppen, Manipulationserkennung |
| `pnpm --filter @verda/server test` | echter Server gegen PostgreSQL/Redis: Registrierung, verschlüsselte 1:1- und Gruppennachrichten über WebSockets, Zustell- und Lesebestätigungen, Anruf-Signalisierung, Status, Kanäle, Communities, Backups, Admin, Business-Modus, CORS, Proxy-IP |
| `pnpm --filter @verda/web e2e` | zwei Browser registrieren sich, schreiben sich verschlüsselt und telefonieren per WebRTC. Dazu kommen eine Business-Bestellung und ein Rundgang durch alle Bereiche |
| `pnpm --filter @verda/desktop test`, `pnpm --filter @verda/mobile test` | Datei-Auslieferung, Deep-Links, CSP der Desktop-App; Berechtigungen der nativen Projekte |

**Voraussetzungen**

- Die Server-Tests nutzen die Datenbank `verda_test` und leeren sie bei jedem Lauf. Anlegen mit `docker exec verda-pg createdb -U verda verda_test`.
- Die Browser-Tests nutzen `verda_e2e` (ebenso anlegen) und einmalig `pnpm --filter @verda/web exec playwright install chromium`.
- Mit `E2E_BASE_URL=http://localhost:8080` laufen die Browser-Tests gegen eine laufende Installation, z. B. `docker compose -f docker-compose.yml -f docker-compose.test.yml up -d`.

## 11. Updates, Datensicherung, Fehlersuche

**Update**

```bash
cd verda && git pull
cd infra && docker compose --profile tls up -d --build    # Datenbank-Migrationen laufen beim Start automatisch
```

Mit Ankündigungen im Admin-Bereich (Typ „Update“) lassen sich Nutzer auf neue App-Versionen hinweisen.

**Datensicherung des Servers**

```bash
docker compose exec -T postgres pg_dump -U verda verda | gzip > verda-$(date +%F).sql.gz
docker run --rm -v verda_storage:/data -v "$PWD":/backup alpine tar czf /backup/verda-media-$(date +%F).tgz -C /data .
```

Private Nachrichten liegen nur verschlüsselt und nur bis zur Zustellung auf dem Server. Die Chatverläufe der Nutzer sichern die Nutzer selbst (Einstellungen → Chat-Backup), verschlüsselt mit Passwort oder Wiederherstellungsschlüssel.

**Fehlersuche**

| Problem | Lösung |
|---|---|
| `docker compose logs -f server` | Server-Log, einschließlich SMS-Codes ohne SMS-Anbieter |
| Anmeldung „Ungültige Telefonnummer“ mit `+99900…` | Testnummern funktionieren nur außerhalb von `NODE_ENV=production` |
| Anrufe verbinden nicht | TURN einrichten (Abschnitt 3.2); Ports 3478 und 49160–49260/udp freigeben |
| Kamera/Mikrofon/Schlüssel fehlen auf anderen Geräten | Seite muss per HTTPS geöffnet werden (Profil `tls`) |
| „Verda ist in einem anderen Fenster geöffnet“ | Pro Konto und Browser läuft Verda in einem Tab, weil die Schlüssel nicht geteilt werden können. Das andere Fenster schließen oder dort „Hier verwenden“ wählen |
| Build bricht mit „429 Too Many Requests“ ab | Docker Hub begrenzt anonyme Abrufe: `docker login` oder in `infra/.env` einen Spiegel setzen, z. B. `NODE_IMAGE=mirror.gcr.io/library/node:22-bookworm-slim` und `NGINX_IMAGE=mirror.gcr.io/library/nginx:stable-alpine` |
| Push kommt nicht an | Admin → Übersicht zeigt den Push-Status. Benachrichtigungen im Betriebssystem erlauben; unter iOS die Web-App zum Home-Bildschirm hinzufügen |
