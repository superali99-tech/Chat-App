<p align="center"><img src="apps/web/public/logo.svg" width="96" alt="Verda"></p>

<h1 align="center">Verda</h1>

<p align="center">Ende-zu-Ende-verschlüsselter Messenger für Web, Android, iOS, Windows, macOS und Linux – selbst betrieben, mit eigenem Server.</p>

---

## Was Verda kann

| Bereich | Funktionen |
|---|---|
| **Chats** | 1:1 und Gruppen bis 1024 Mitglieder, Ende-zu-Ende-verschlüsselt nach dem Signal-Protokoll (X3DH, Double Ratchet, Sender Keys) |
| **Nachrichten** | Fotos, Videos, Dokumente, Sprach- und Videonachrichten, Umfragen, Standort, Reaktionen, Antworten, Bearbeiten, Löschen, selbstlöschende Nachrichten |
| **Anrufe** | Sprache und Video, 1:1 und in Gruppen bis 32 Personen (WebRTC, DTLS-SRTP), Anruflinks für Gäste, Bildschirmfreigabe, eigener TURN-Server |
| **Weitere Bereiche** | Status (24 h), öffentliche Kanäle, Communities |
| **Konto und Sicherheit** | SMS-Anmeldung, Zwei-Schritt-PIN, Passkeys, mehrere Geräte per QR-Code, verschlüsselte Backups, App-Sperre, Sicherheitsnummern |
| **KI-Assistent** | Claude API, Schlüssel nur auf dem Server, private Inhalte nur nach ausdrücklicher Freigabe, eigene Datenschutzhinweise |
| **Business-Modus** | Katalog, Bestellungen im Chat, Zahlungslink, automatische Nachrichten, Team, Statistik |
| **Administration** | Admin-Dashboard mit Moderation, Verifizierung, Support, Ankündigungen, Feature-Flags, Wartungsmodus und Audit-Protokoll. Private Nachrichten sind für Admins technisch nicht lesbar |
| **Bedienung** | Hell/Dunkel, Schriftgröße, hoher Kontrast, reduzierte Bewegung, Tastatur- und Screenreader-Bedienung |

Was sofort funktioniert, was API-Schlüssel braucht und was noch geplant ist, steht in **[docs/FEATURES.md](docs/FEATURES.md)**.

## Schnellstart

**Ausprobieren mit Docker** (läuft dann unter http://localhost:8080):

```bash
cd infra
./setup.sh
docker compose up -d --build
docker compose logs server | grep SMS    # Anmeldecode ohne SMS-Anbieter
```

**Entwickeln** (Web-App unter http://localhost:5173):

```bash
docker run -d --name verda-pg -e POSTGRES_USER=verda -e POSTGRES_PASSWORD=verda -e POSTGRES_DB=verda -p 5432:5432 postgres:16-alpine
docker run -d --name verda-redis -p 6379:6379 redis:7-alpine
ELECTRON_SKIP_BINARY_DOWNLOAD=1 pnpm install
cp apps/server/.env.example apps/server/.env
pnpm dev
```

Zum Testen eignen sich Nummern wie `+99900123456`; der Code wird angezeigt.

Öffentlicher Server mit HTTPS, TURN, SMS, Push, KI und den App-Builds: **[docs/INSTALL.md](docs/INSTALL.md)**.

## Projektstruktur

```
apps/server     API-Server (Fastify, Socket.IO, PostgreSQL, Redis)
apps/web        Web-App/PWA (React) – auch Grundlage der Desktop- und Mobil-Apps
apps/desktop    Windows, macOS, Linux (Electron)
apps/mobile     Android, iOS (Capacitor)
packages/crypto Signal-Protokoll (X3DH, Double Ratchet, Sender Keys)
infra           Docker Compose, nginx, Caddy (HTTPS), coturn (TURN)
docs            Installation, Funktionen, Sicherheit, Datenschutz, API, Architektur
```

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [INSTALL.md](docs/INSTALL.md) | Entwicklung, Server-Betrieb, externe Dienste, App-Builds, Tests |
| [FEATURES.md](docs/FEATURES.md) | Funktionsumfang mit Stand (fertig / braucht Schlüssel / Roadmap) |
| [SECURITY.md](docs/SECURITY.md) | Verschlüsselung, Metadaten, Admin-Rechte, bekannte Grenzen |
| [PRIVACY.md](docs/PRIVACY.md) | Datenschutzhinweise (Vorlage) |
| [PRIVACY-CHANNELS.md](docs/PRIVACY-CHANNELS.md) | eigene Hinweise für öffentliche Kanäle |
| [PRIVACY-AI.md](docs/PRIVACY-AI.md) | eigene Hinweise für den KI-Assistenten |
| [API.md](docs/API.md) | REST und Echtzeit-Ereignisse. Die interaktive OpenAPI-Doku liegt unter `/docs` am Server |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Aufbau und Erweiterung um neue Module |

## Tests

```bash
pnpm typecheck
pnpm test                          # Krypto, Server (echte DB), Desktop, Mobile
pnpm --filter @verda/web build && pnpm e2e   # zwei echte Browser: Chat, Anruf, Business, alle Bereiche
```

Die GitHub-Actions-Workflows führen alle Tests bei jedem Push aus, testen zusätzlich den Docker-Stack und bauen auf Wunsch die Installer und Apps (`.github/workflows`).
