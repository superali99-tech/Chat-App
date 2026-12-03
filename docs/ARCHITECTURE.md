# Verda – Architektur

## Überblick

```
 ┌───────────── Clients (gleicher Code: apps/web) ─────────────┐
 │  Browser/PWA   Desktop (Electron)   Android/iOS (Capacitor)  │
 │  React · IndexedDB (Schlüssel, Verlauf) · @verda/crypto      │
 │  WebRTC (Anrufe, Peer-to-Peer)                               │
 └───────┬──────────────────────────────────────┬───────────────┘
         │ HTTPS (REST) + WSS (Socket.IO)       │ SRTP (direkt oder über TURN)
 ┌───────▼────────────┐                  ┌──────▼──────┐
 │ nginx / Caddy      │                  │ coturn      │
 │ TLS, CSP, Proxy    │                  │ (optional)  │
 └───────┬────────────┘                  └─────────────┘
 ┌───────▼─────────────────────────────────────────────────────┐
 │ API-Server (apps/server, Node.js, Fastify, Socket.IO)       │
 │ Module: auth · account · keys · chats · messages · media    │
 │ calls · status · channels · communities · business · ai     │
 │ admin · support · backups · push · util                     │
 └───┬───────────────┬──────────────┬──────────────────────────┘
     │               │              │ ausgehend (nur wenn konfiguriert)
 ┌───▼────────┐ ┌────▼─────┐   Twilio (SMS) · FCM · APNs · Web Push
 │ PostgreSQL │ │  Redis   │   Anthropic (KI) · Giphy · SMTP · S3
 └────────────┘ └──────────┘
```

## Grundentscheidungen

1. **Ein Client-Code für alle Plattformen.** Die React-App läuft unverändert im Browser, als PWA, in Electron und in Capacitor. Plattformspezifisches steckt in kleinen Brücken:
   - `apps/web/src/lib/native.ts`: Push-Registrierung, Zurück-Taste, Deep-Links
   - `apps/desktop/src/preload.cjs`: Badge, Fokus, Navigation

   Die nativen Hüllen enthalten den Web-Build fest. So startet die App offline, und der Server kann den Code nicht austauschen.
2. **Der Server ist ein Briefträger.** Private Inhalte sind auf dem Gerät verschlüsselt. Der Server verteilt Chiffretext pro Zielgerät, löscht ihn nach der Zustellbestätigung und kennt nur die nötigen Metadaten. Die Wahrheit über den Verlauf liegt auf den Geräten (`apps/web/src/lib/db.ts`).
3. **Signal-Protokoll als eigenständiges Paket.** `packages/crypto` hängt weder vom Server noch vom Browser ab. Es ist rein funktional (jede Operation liefert einen neuen Zustand) und einzeln getestet.
4. **Horizontal skalierbar.** Der Server ist zustandslos. Echtzeit-Ereignisse laufen über den Socket.IO-Redis-Adapter, Rate-Limits und Präsenz über Redis, Medien optional über S3. Mehrere Server-Instanzen hinter einem Load Balancer funktionieren ohne Sticky Sessions, wenn die Clients WebSockets nutzen. Für Long-Polling-Fallback Sticky Sessions aktivieren.
5. **Externe Dienste sind optional und austauschbar.** Jede Integration liegt in einem eigenen Modul:
   - `lib/sms.ts`
   - `lib/mail.ts`
   - `lib/storage.ts`
   - `modules/push.ts`
   - `modules/ai.ts`

   Ohne Konfiguration meldet sie sich als „nicht eingerichtet“ (`GET /config` → `integrations`), statt still zu scheitern.

## Server (`apps/server`)

| Ordner | Inhalt |
|---|---|
| `src/modules/*` | je Fachbereich ein Fastify-Plugin mit REST-Routen, zod-Validierung, ggf. Socket-Handlern |
| `src/realtime/gateway.ts` | Socket.IO: Anmeldung per Token, Räume pro Nutzer, Gerät und Präsenz, Nachrichten-Handler. Module registrieren eigene Handler (z. B. Anrufe) |
| `src/lib/*` | Querschnitt: Auth/Rollen, Privatsphäre-Filter, Audit-Log, SMS, Mail, Speicher, Redis |
| `src/migrations/*.sql` | Datenbankschema, beim Start automatisch angewendet (`schema_migrations`) |
| `src/jobs.ts` | Hintergrundaufgaben: selbstlöschende Nachrichten, abgelaufene Medien/Status/Anrufe, Aufbewahrungsfristen, Kontolöschung nach 30 Tagen |
| `test/` | Integrationstests mit echtem Server, PostgreSQL, Redis und zwei Socket-Clients |

**Rollen und Rechte**

- Admin-Rollen (`support < moderator < admin < superadmin`) mit Rechte-Liste in `lib/auth.ts`
- Business-Rollen (`owner`, `manager`, `agent`) pro Unternehmen

## Web-Client (`apps/web`)

| Ordner | Inhalt |
|---|---|
| `src/lib/session.ts` | Sitzungs-Lebenszyklus: lokale DB, Schlüssel, Socket, Abmelden, Kontowechsel, ein aktiver Tab pro Konto (Web Locks) |
| `src/lib/e2ee.ts` | Schlüsselspeicher, Sitzungen, Sender Keys, Schlüsselwechsel-Erkennung, Sicherheitsnummer |
| `src/lib/messaging.ts` | Nachrichten-Pipeline: verschlüsseln → Warteschlange → Socket; empfangen → entschlüsseln → speichern; Wiederholung bei Fehlern |
| `src/lib/call.ts` | WebRTC-Engine (Mesh bis 32), Kamera-/Mikrofonwahl, Bildschirmfreigabe, ICE-Neustart bei Verbindungsabbruch |
| `src/lib/media.ts`, `history.ts` | Medien verschlüsseln/komprimieren, Verlauf übertragen, Backups |
| `src/features/*` | Bereiche der Oberfläche: Chats, Anrufe, Status, Kanäle, Communities, KI, Business, Admin, Einstellungen |
| `src/i18n` | Übersetzungen (Deutsch ist die Ausgangssprache) |
| `public/sw.js` | Service Worker: App-Shell offline, Web-Push-Benachrichtigungen, Klick-Navigation |
| `e2e/` | Playwright-Tests mit echten Browsern |

## Erweitern

Ein neuer Funktionsbereich entsteht in vier Schritten:

1. **Server-Modul** `apps/server/src/modules/<name>.ts` als Fastify-Plugin anlegen und in `src/app.ts` registrieren. Neue Tabellen als nächste Migration `src/migrations/00X_<name>.sql` anlegen.
2. **Feature-Flag** in `feature_flags` eintragen. Der Admin-Bereich schaltet die Funktion dann ohne neues Release ein und aus, und Clients erfahren das über `GET /config` bzw. das Ereignis `config:update`.
3. **Oberfläche** in `apps/web/src/features/<name>/` anlegen und lazy laden (eigener Chunk, lädt erst beim Öffnen).
4. **Tests:** Integrationstest in `apps/server/test`, bei Bedarf ein Playwright-Test in `apps/web/e2e`.

**Veröffentlichung**

- Web-Clients bekommen Updates beim nächsten Laden. Ist im Admin-Bereich eine Update-Ankündigung mit neuer Versionsnummer aktiv, zeigt die App „Neue Version … verfügbar – tippen zum Aktualisieren“.
- Desktop- und Mobil-Apps bekommen Updates über neue Builds (GitHub Actions → Release builds).
- Mit Ankündigungen vom Typ „Update“ im Admin-Bereich lassen sich Nutzer auf neue Versionen hinweisen.
