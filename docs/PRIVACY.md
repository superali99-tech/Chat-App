# Datenschutzhinweise für Verda (Vorlage)

> **Hinweis für Betreiber:** Diese Vorlage beschreibt, welche Daten die Verda-Software technisch verarbeitet. Sie ist keine Rechtsberatung.
>
> - Platzhalter in `[eckigen Klammern]` ersetzen.
> - Nicht genutzte Dienste streichen.
> - Den Text vor der Veröffentlichung rechtlich prüfen lassen.
>
> Für öffentliche Kanäle und den KI-Assistenten gelten **eigene, getrennte** Hinweise:
>
> - [PRIVACY-CHANNELS.md](PRIVACY-CHANNELS.md)
> - [PRIVACY-AI.md](PRIVACY-AI.md)
>
> Die App zeigt die Kernaussagen aller drei Dokumente unter Einstellungen → Hilfe und Feedback → Datenschutz und Sicherheit, außerdem in der Kanalinfo jedes Kanals und vor der ersten Nutzung des KI-Assistenten.

## 1. Verantwortlicher

[Name/Firma, Anschrift, E-Mail, ggf. Datenschutzbeauftragter]

Verda ist eine selbst betriebene Software. Verantwortlich ist, wer den Server betreibt, mit dem sich die App verbindet. Das ist nicht der Hersteller der Software.

## 2. Grundprinzip: Ende-zu-Ende-Verschlüsselung

Private Nachrichten werden auf deinem Gerät verschlüsselt und erst auf dem Gerät der Empfänger entschlüsselt. Das gilt für 1:1-Chats, Gruppen, Fotos, Videos, Dokumente, Sprach- und Videonachrichten.

Wir als Betreiber können diese Inhalte nicht lesen, auch unsere Administratoren nicht. Anrufe werden direkt zwischen den Geräten verschlüsselt (DTLS-SRTP). Technische Einzelheiten stehen in [SECURITY.md](SECURITY.md).

## 3. Welche Daten wir verarbeiten

| Daten | Zweck | Rechtsgrundlage (DSGVO) | Speicherdauer |
|---|---|---|---|
| Telefonnummer | Konto, Anmeldung per SMS-Code, Finden durch Kontakte | Art. 6 Abs. 1 lit. b (Vertrag) | bis zur Kontolöschung |
| Profil: Name, Bild, Info, Benutzername, optional Geburtsjahr | Anzeige für andere nach deinen Privatsphäre-Einstellungen; Geburtsjahr für Altersgrenzen (z. B. KI) | Art. 6 Abs. 1 lit. b | bis zur Änderung bzw. Kontolöschung |
| Kontaktliste (Telefonnummern) | Anzeige, wer Verda nutzt | Art. 6 Abs. 1 lit. b; nur nach deiner Freigabe | bis zur Änderung bzw. Kontolöschung |
| Verschlüsselte Nachrichten und Medien | Zustellung | Art. 6 Abs. 1 lit. b | Nachrichten bis zur Zustellung (höchstens 30 Tage); Medien höchstens [30] Tage |
| Zustell-Metadaten (wer, an wen, wann, Größe) | Zustellung, Lesebestätigungen, Missbrauchsabwehr | Art. 6 Abs. 1 lit. b und f | 180 Tage |
| Gruppen, Communities, Mitgliedschaften | Funktion der Gruppen | Art. 6 Abs. 1 lit. b | bis zum Verlassen bzw. Löschen |
| Geräte, Sitzungen, IP-Adresse beim Anmelden | Sicherheit, Geräteverwaltung, Rate-Limits | Art. 6 Abs. 1 lit. f (Sicherheit) | Sitzungen bis 30 Tage nach Ablauf; Sicherheitsereignisse 365 Tage |
| Status-Updates | Anzeige für die gewählte Zielgruppe | Art. 6 Abs. 1 lit. b | 24 Stunden |
| Verschlüsseltes Chat-Backup | Wiederherstellung durch dich | Art. 6 Abs. 1 lit. b | bis du es ersetzt oder löschst |
| Meldungen und die dabei von dir ausgewählten Nachrichten | Moderation, Schutz vor Missbrauch | Art. 6 Abs. 1 lit. f | [bis zum Abschluss der Prüfung + 1 Jahr] |
| Support-Anfragen | Bearbeitung deiner Anfrage | Art. 6 Abs. 1 lit. b | [bis zur Erledigung + 1 Jahr] |
| Push-Token des Geräts | Benachrichtigungen | Art. 6 Abs. 1 lit. b | bis zum Abmelden des Geräts |
| Business-Modus: Unternehmensprofil, Katalog, Bestellungen | Bestellabwicklung zwischen Kunde und Unternehmen | Art. 6 Abs. 1 lit. b | [nach handels- und steuerrechtlichen Fristen] |

Server-Protokolle enthalten technische Angaben (Zeit, Pfad, Status, IP-Adresse). Sie enthalten keine Nachrichteninhalte, SMS-Codes oder Tokens. Wir speichern sie [7 Tage].

## 4. Empfänger und Dienstleister

Je nach Konfiguration setzen wir folgende Dienstleister ein. Nicht genutzte Dienste streichen.

| Dienst | Zweck | Daten | Sitz |
|---|---|---|---|
| [Hosting-Anbieter] | Betrieb des Servers | alle oben genannten (Nachrichten nur verschlüsselt) | [Land] |
| Twilio Inc. | Versand der SMS-Codes | Telefonnummer, Code | USA |
| Google Firebase Cloud Messaging | Push-Benachrichtigungen unter Android | Push-Token, verschlüsselte bzw. inhaltsarme Benachrichtigung | USA |
| Apple Push Notification service | Push-Benachrichtigungen unter iOS | Push-Token, inhaltsarme Benachrichtigung | USA |
| Web-Push-Dienst deines Browsers (Google, Mozilla, Apple, Microsoft) | Push im Browser | Push-Endpunkt, verschlüsselte Benachrichtigung | je nach Browser |
| Giphy (über unseren Proxy) | GIF-Suche | Suchbegriff, ohne deine IP-Adresse | USA |
| [TURN-Anbieter], falls nicht selbst betrieben | Weiterleitung verschlüsselter Anrufdaten | IP-Adressen, verschlüsselte Medienpakete | [Land] |
| [E-Mail-Anbieter] | E-Mail zum Zurücksetzen der Zwei-Schritt-PIN | E-Mail-Adresse | [Land] |
| Anthropic PBC | KI-Assistent, **nur bei Nutzung** | siehe [PRIVACY-AI.md](PRIVACY-AI.md) | USA |

Übermittlungen in Drittländer erfolgen auf Grundlage von [EU-US Data Privacy Framework / Standardvertragsklauseln]. Mit allen Dienstleistern bestehen Verträge zur Auftragsverarbeitung, soweit erforderlich.

**Link-Vorschauen:** Fügst du einen Link ein, ruft unser Server die Seite für dich ab, um eine Vorschau zu erzeugen. Die Webseite sieht dann die IP-Adresse unseres Servers, nicht deine. Die Vorschau geht verschlüsselt an die Empfänger. Die Funktion lässt sich in den Einstellungen abschalten.

## 5. Was andere Nutzer sehen

Du bestimmst in Einstellungen → Datenschutz:

- wer deinen Online-Status und „zuletzt online“ sieht
- wer dein Profilbild und deine Info sieht
- ob andere Lesebestätigungen von dir bekommen
- wer dich zu Gruppen hinzufügen darf
- wer deine Status-Updates sieht

Blockierte Kontakte sehen nichts davon.

## 6. Administratoren

Unsere Administratoren sehen:

- Konto- und Moderationsdaten
- zusammengefasste Statistiken
- Meldungen mit den Nachrichten, die die meldende Person ausdrücklich mitgeschickt hat

Private Nachrichten können sie nicht lesen. Jede Admin-Aktion wird protokolliert.

## 7. Deine Rechte

Du hast das Recht auf:

- Auskunft
- Berichtigung
- Löschung
- Einschränkung der Verarbeitung
- Datenübertragbarkeit
- Widerspruch (Art. 15–21 DSGVO)
- Widerruf erteilter Einwilligungen mit Wirkung für die Zukunft, z. B. für den KI-Assistenten

In der App findest du dafür:

- **Kontodaten anfordern** (Einstellungen → Konto): Download aller über dich auf dem Server gespeicherten Daten als Datei
- **Konto löschen** (Einstellungen → Konto): Das Konto wird sofort deaktiviert und nach 30 Tagen endgültig gelöscht, samt Profil, Medien und Mitgliedschaften. Bis dahin kannst du die Löschung durch Anmelden abbrechen.
- Chatverläufe liegen nur auf deinen Geräten bzw. in deinem verschlüsselten Backup. Du löschst sie, indem du die App-Daten bzw. das Backup löschst.

Du kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren, z. B. bei der Behörde deines Wohnorts.

## 8. Kinder und Jugendliche

Die Nutzung ist ab [16] Jahren erlaubt, jüngere Personen brauchen die Zustimmung der Eltern. Den KI-Assistenten können Eltern über die Elternkontrolle sperren. Unter der eingestellten Altersgrenze ist er ohne Elternkontrolle nicht verfügbar.

## 9. Änderungen

Wir passen diese Hinweise an, wenn sich Funktionen oder Rechtslage ändern. Über wesentliche Änderungen informieren wir in der App.

Stand: [Datum]
