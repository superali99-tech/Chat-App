# Verda – Funktionsumfang und Stand

Diese Übersicht zeigt ehrlich, was fertig ist, was erst mit Schlüsseln oder externen Diensten funktioniert und was noch geplant ist.

| Zeichen | Bedeutung |
|---|---|
| ✅ | funktioniert sofort, mit eigenem Server ohne externe Konten |
| 🔑 | funktioniert, braucht aber einen API-Schlüssel, ein externes Konto oder eine Freigabe. Welcher Schlüssel genau, steht in [INSTALL.md](INSTALL.md#4-konfiguration-der-externen-dienste) |
| 🧭 | Roadmap – noch nicht umgesetzt |

„Automatisch getestet“ heißt, dass die Funktion bei jedem Build echt geprüft wird: echter Server, echte Datenbank, echte Browser, nichts simuliert. Siehe [INSTALL.md → Tests](INSTALL.md#10-tests).

## Konto und Anmeldung

| Funktion | Stand | Hinweise |
|---|---|---|
| Registrierung mit Telefonnummer und SMS-Code | 🔑 | SMS-Versand über Twilio. Ohne Anbieter steht der Code im Server-Log (Test-/Entwicklungsbetrieb) |
| Profil: Name, Bild, Info, Benutzername | ✅ | automatisch getestet |
| Bestätigung in zwei Schritten (6-stellige PIN) | ✅ | PIN-Zurücksetzen per E-Mail 🔑 (SMTP) |
| Passkeys (Anmelden ohne SMS) | ✅ | Web/PWA. In den Desktop- und Mobil-Hüllen noch nicht, siehe Roadmap |
| Mehrere Geräte: Verknüpfen per QR-Code inkl. Übertragung des Verlaufs | ✅ | Verlauf Ende-zu-Ende-verschlüsselt übertragen |
| Geräte- und Sitzungsverwaltung, Abmelden aus der Ferne | ✅ | |
| Mehrere Konten auf einem Gerät, Kontowechsel | ✅ | |
| Nummer ändern, Kontodaten exportieren, Konto löschen (30 Tage Frist) | ✅ | Export nach DSGVO Art. 15/20 |

## Chats

| Funktion | Stand | Hinweise |
|---|---|---|
| 1:1-Chats, Ende-zu-Ende-verschlüsselt (Signal-Protokoll) | ✅ | automatisch getestet (Server und zwei Browser) |
| Gruppen bis 1024 Mitglieder, Admins, Berechtigungen, Einladungslinks | ✅ | Sender Keys, automatisch getestet |
| Zustell-, Lese- und Abspielbestätigungen, „schreibt …“, Online/zuletzt online | ✅ | jeweils abschaltbar |
| Antworten, Weiterleiten, Bearbeiten, Für alle löschen, Reaktionen | ✅ | |
| Anheften, Markieren (Stern), Archivieren, Stummschalten, Chat-Listen | ✅ | |
| Selbstlöschende Nachrichten, Einmal-ansehen-Medien | ✅ | |
| Gesperrte Chats (PIN/biometrisch), App-Sperre | ✅ | |
| Fotos, Videos, Dokumente (bis 256 MB), Bildbearbeitung | ✅ | Ende-zu-Ende-verschlüsselt |
| Sprachnachrichten, Videonachrichten | ✅ | |
| Umfragen, Standort und Live-Standort, Kontakte teilen | ✅ | |
| Sticker | ✅ | |
| GIF-Suche | 🔑 | Giphy-Schlüssel; Abruf über den Server, die IP des Nutzers bleibt verborgen |
| Link-Vorschau | ✅ | wird beim Absender erzeugt und verschlüsselt mitgeschickt |
| Broadcast-Listen | ✅ | |
| Offline schreiben (Warteschlange), Wiederholen bei Entschlüsselungsfehlern | ✅ | |
| Sicherheitsnummer, Hinweis bei geändertem Sicherheitscode | ✅ | |
| Blockieren, Melden (mit freiwillig mitgeschickten Beweisnachrichten) | ✅ | |
| Verschlüsselte Chat-Backups (Passwort oder 64-stelliger Schlüssel) | ✅ | automatisch getestet |

## Anrufe

| Funktion | Stand | Hinweise |
|---|---|---|
| Sprach- und Videoanrufe 1:1 (WebRTC, DTLS-SRTP) | ✅ | automatisch getestet: zwei Browser mit echtem Audiostrom |
| Gruppenanrufe bis 32 Teilnehmende | ✅ | Mesh-Topologie, d. h. jedes Gerät sendet an jedes. Für große Video-Runden mit vielen Teilnehmenden ist eine Bandbreite von mehreren Mbit/s nötig |
| Anruflinks, Teilnahme als Gast über den Browser | ✅ | |
| Bildschirmfreigabe | ✅ | Desktop-Browser und Desktop-App |
| Anrufliste, Anrufe ablehnen, Klingelton, Benachrichtigung | ✅ | |
| Verbindungen über strenge Firewalls/NAT, „IP-Adresse in Anrufen schützen“ | 🔑 | eigener TURN-Server (Profil `turn` in Docker) oder TURN-Anbieter |
| Eingehende Anrufe bei geschlossener App (Push mit Klingeln) | 🔑 | Web Push sofort, Android per FCM-Schlüssel, iOS per APNs-Schlüssel |
| Native Anruf-Oberfläche (CallKit/ConnectionService) | 🧭 | Roadmap |

## Status, Kanäle, Communities

| Funktion | Stand | Hinweise |
|---|---|---|
| Status (24 h): Text, Bild, Video, Sprache; Zielgruppe wählbar; Antworten und Likes | ✅ | Status ist **nicht** Ende-zu-Ende-verschlüsselt (siehe [SECURITY.md](SECURITY.md)) |
| Kanäle: erstellen, folgen, Beiträge, Reaktionen, Statistiken, Verifizierung | ✅ | öffentlich und nicht Ende-zu-Ende-verschlüsselt, eigene Datenschutzregeln: [PRIVACY-CHANNELS.md](PRIVACY-CHANNELS.md) |
| Communities: mehrere Gruppen, Ankündigungsgruppe, Einladungslinks | ✅ | Gruppen bleiben Ende-zu-Ende-verschlüsselt |

## KI-Assistent

| Funktion | Stand | Hinweise |
|---|---|---|
| Assistent im eigenen Tab (Claude API), mit Websuche | 🔑 | `ANTHROPIC_API_KEY` auf dem Server; der Schlüssel erreicht nie eine App |
| Zusammenfassen/Übersetzen ausgewählter Nachrichten | 🔑 | nur nach ausdrücklicher Freigabe mit Vorschau des Inhalts; eigene Datenschutzregeln: [PRIVACY-AI.md](PRIVACY-AI.md) |
| Einwilligung, Widerruf, Verlauf löschen, Tageslimit, Altersgrenze | ✅ | |

## Business-Modus

| Funktion | Stand | Hinweise |
|---|---|---|
| Unternehmensprofil, Öffnungszeiten, Kategorie, Verifizierungsantrag | ✅ | automatisch getestet |
| Katalog mit Varianten, verborgenen Produkten, Bildern | ✅ | |
| Bestellungen im Chat, Preis serverseitig berechnet, Bestellstatus | ✅ | automatisch getestet (zwei Browser) |
| Zahlung über einen hinterlegten Zahlungslink (PayPal.me, Stripe Payment Link, Bank …), „bezahlt“ markieren | ✅ | Verda wickelt dabei selbst kein Geld ab |
| Begrüßungs- und Abwesenheitsnachrichten, Schnellantworten, Labels, Kundenliste | ✅ | automatische Nachrichten sind als solche gekennzeichnet |
| Team mit Rollen (Inhaber, Manager, Agent), Statistik | ✅ | |
| Integrierte Online-Zahlung (Stripe Connect) | 🧭 | Roadmap. Vorbereitet über `STRIPE_*`, aber noch nicht angebunden |

## Administration und Support

| Funktion | Stand | Hinweise |
|---|---|---|
| Admin-Dashboard: Übersicht und Diagramme, Nutzer, Meldungen, Kanäle, Verifizierung, Support, Ankündigungen, Funktionen und Wartungsmodus, Sicherheit, Protokoll | ✅ | Rollen: Support < Moderator < Admin < Superadmin. Jede Aktion landet im Audit-Protokoll |
| Admins können keine privaten Nachrichten lesen | ✅ | technisch ausgeschlossen: Der Server hat nur Chiffretext |
| Funktionen ein-/ausschalten, Wartungsmodus, Update-Hinweise | ✅ | Feature-Flags ohne neues App-Release |
| Hilfe-Center, Support-Tickets, Fehlerberichte, Feedback | ✅ | |
| Missbrauchsschutz: Rate-Limits, Limits für neue Konten, automatische Einschränkung nach Meldungen | ✅ | |

## Plattformen

| Plattform | Stand | Hinweise |
|---|---|---|
| Web und PWA (Offline-Start, Web Push) | ✅ | Chrome, Edge, Firefox, Safari; als App installierbar in Chrome, Edge und Safari |
| Tablets, große Bildschirme (Zwei-Spalten-Layout) | ✅ | |
| Windows, macOS, Linux (Electron) | ✅ | Installer per GitHub Actions. Signatur/Notarisierung 🔑 (Zertifikat, Apple-Developer-Account) |
| Android (Capacitor) | ✅ | APK per GitHub Actions. Push 🔑 (Firebase), Play-Store-Veröffentlichung 🔑 |
| iOS/iPadOS (Capacitor) | ✅ | Build per Xcode/GitHub Actions. Gerät/App Store 🔑 (Apple-Developer-Account), Push 🔑 (APNs) |
| Smartwatch (Wear OS, watchOS) | 🧭 | Roadmap. Benachrichtigungen erscheinen über das gekoppelte Telefon |
| Auto (Android Auto, CarPlay) | 🧭 | Roadmap. Braucht native Messaging-Integration und eine Freigabe von Google/Apple |

## Bedienung und Barrierefreiheit

| Funktion | Stand | Hinweise |
|---|---|---|
| Helles/dunkles Design, Chat-Hintergründe, Schriftgröße | ✅ | |
| Hoher Kontrast, reduzierte Bewegung, Tastaturbedienung, Bildschirmleser-Beschriftungen | ✅ | |
| Sprachen | ✅ | Deutsch vollständig. Englisch teilweise: Fehlende Texte erscheinen auf Deutsch. Weitere Sprachen über `apps/web/src/i18n` |

## Roadmap (nächste Ausbaustufen)

1. Native Anrufintegration: CallKit unter iOS, ConnectionService unter Android, damit Anrufe auch bei vollständig beendeter App wie Telefonanrufe klingeln.
2. Passkeys in den Desktop- und Mobil-Apps; dort heute Anmeldung per SMS-Code.
3. Automatische Updates der Desktop-App (electron-updater) und In-App-Update-Hinweise im Store.
4. Integrierte Zahlungen im Business-Modus (Stripe Connect).
5. Smartwatch-Apps und Auto-Integration.
6. Ende-zu-Ende-Verschlüsselung für Status-Updates.
7. Server für große Gruppenanrufe (SFU), um die Bandbreite bei vielen Videoteilnehmenden zu senken.
8. Unabhängiges Sicherheitsaudit der Kryptografie und der Clients.

Weitere Funktionen lassen sich modular ergänzen:

- als neues Server-Modul in `apps/server/src/modules`
- als neuer Bereich in `apps/web/src/features`
- schaltbar über Feature-Flags im Admin-Bereich

Siehe [ARCHITECTURE.md](ARCHITECTURE.md).
