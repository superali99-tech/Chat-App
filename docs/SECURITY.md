# Verda – Sicherheitskonzept

Dieses Dokument beschreibt:

- was Verda verschlüsselt,
- was der Server sieht,
- welche Rechte Administratoren haben,
- welche Grenzen das heutige Design hat.

Es richtet sich an Betreiber, Prüfer und interessierte Nutzer.

## Grundsätze

1. **Private Inhalte verlassen ein Gerät nur verschlüsselt.** Der Server speichert und verteilt Chiffretext. Die Schlüssel entstehen und bleiben auf den Geräten.
2. **Administratoren können private Nachrichten nicht lesen.** Das ist technisch so gebaut, nicht nur eine Regel. Es gibt keinen Generalschlüssel und keine Hintertür.
3. **Was nicht Ende-zu-Ende-verschlüsselt ist, wird als solches gekennzeichnet.** Das gilt für Kanäle, Status und den KI-Assistenten, jeweils mit eigenen Datenschutzregeln.
4. **Externe Dienste bekommen nur, was sie brauchen.** API-Schlüssel bleiben auf dem Server. Inhalte gehen nur nach ausdrücklicher Freigabe an den KI-Dienst.

## Ende-zu-Ende-Verschlüsselung

Die Implementierung liegt in `packages/crypto` und folgt den öffentlichen Signal-Spezifikationen:

- [X3DH](https://signal.org/docs/specifications/x3dh/)
- [Double Ratchet](https://signal.org/docs/specifications/doubleratchet/)
- Sender Keys

Die Primitive stammen aus den auditierten `@noble`-Bibliotheken: X25519, Ed25519, HKDF-SHA256, HMAC-SHA256, AES-256-GCM.

| Bereich | Verfahren |
|---|---|
| Geräteschlüssel | Jedes Gerät erzeugt ein eigenes Identitätsschlüsselpaar, einen signierten Prekey (wird rotiert) und Einmal-Prekeys. Der Server bekommt nur die öffentlichen Teile |
| 1:1-Chats | X3DH-Schlüsselvereinbarung, danach Double Ratchet pro Gegengerät. Das gibt Forward Secrecy und Wiederherstellung nach einer Kompromittierung |
| Eigene weitere Geräte | werden wie Gegengeräte behandelt, jede Nachricht geht verschlüsselt an jedes eigene Gerät |
| Gruppen (bis 1024) | Sender Keys: Jedes sendende Gerät verteilt seinen Ketten- und Signaturschlüssel paarweise verschlüsselt. Gruppennachrichten werden einmal verschlüsselt und signiert. Verlässt jemand die Gruppe, werden die Sender Keys erneuert |
| Medien, Sprachnachrichten, Dokumente | Verschlüsselung auf dem Gerät mit zufälligem AES-256-GCM-Schlüssel und SHA-256-Prüfsumme. Schlüssel und Prüfsumme reisen in der verschlüsselten Nachricht, der Server speichert einen undurchsichtigen Blob |
| Link-Vorschauen | Der Absender erzeugt die Vorschau und schickt sie verschlüsselt mit. Empfänger kontaktieren die Webseite nie |
| Gerät verknüpfen | Der Verlauf wird mit einem Zufallsschlüssel verschlüsselt. Dieser wird an den Einmal-Verknüpfungsschlüssel des neuen Geräts versiegelt (X25519). Der Blob wird nach einem Tag gelöscht |
| Backups | Verschlüsselung auf dem Gerät mit Passwort oder 64-stelligem Wiederherstellungsschlüssel (PBKDF2 + AES-256-GCM). Ohne Passwort kann niemand das Backup öffnen, auch der Betreiber nicht |
| Schlüsselwechsel | Trust on first use: Ändert sich der Sicherheitscode eines Kontakts, erscheint ein Hinweis im Chat. Über die 60-stellige Sicherheitsnummer (auch als QR-Code) lassen sich Kontakte verifizieren |

### Anrufe

Audio und Video laufen per WebRTC direkt zwischen den Geräten und sind mit DTLS-SRTP Ende-zu-Ende verschlüsselt. Gruppenanrufe bis 32 Teilnehmende nutzen ein Mesh, es gibt also keinen Medienserver, der entschlüsselt. Ein TURN-Relay leitet nur bereits verschlüsselte Pakete weiter.

> **Bekannte Grenze:** Die Signalisierung (SDP mit den DTLS-Fingerprints, ICE-Kandidaten) vermittelt heute der Server, ohne sie zusätzlich in die Signal-Sitzungen einzupacken.
>
> - Gegen einen **passiven** oder neugierigen Betreiber sind Anrufe geschützt: Er sieht nur verschlüsselte Medienpakete.
> - Ein **aktiv manipulierter** Server könnte Fingerprints austauschen und sich in einen Anruf einklinken (Man-in-the-Middle).
>
> Geplante Abhilfe (Roadmap): Signalisierungsdaten über die Double-Ratchet-Sitzungen authentifizieren.

Die Option „IP-Adresse in Anrufen schützen“ zwingt die Verbindung über das TURN-Relay. Gesprächspartner sehen dann die IP-Adresse nicht. Die Option braucht einen konfigurierten TURN-Server.

### Was nicht Ende-zu-Ende-verschlüsselt ist

| Bereich | Warum | Schutz |
|---|---|---|
| **Kanäle** | öffentliche Einweg-Übertragungen | Follower sind untereinander und für Kanal-Admins unsichtbar, Admins sehen nur Statistiken. Siehe [PRIVACY-CHANNELS.md](PRIVACY-CHANNELS.md) |
| **Status** (24 h) | in dieser Version serverseitig gespeichert | Zugriff nur für die gewählte Zielgruppe, Löschung nach 24 h. E2EE ist auf der Roadmap |
| **KI-Assistent** | der KI-Anbieter muss den Text verarbeiten | nur eingegebene oder ausdrücklich freigegebene Inhalte. Siehe [PRIVACY-AI.md](PRIVACY-AI.md) |
| **Automatische Business-Nachrichten** | vom Server im Namen des Unternehmens erzeugt | enthalten nur Text, den das Unternehmen selbst eingestellt hat, und sind gekennzeichnet |
| **Profilbilder, Kanal- und Status-Medien** | öffentlich bzw. für die Zielgruppe | werden neu kodiert, EXIF- und GPS-Daten entfernt |

## Was der Server sieht (Metadaten)

Der Server muss Nachrichten zustellen und sieht deshalb:

- Absender, Empfänger-Gerät, Chat, Zeitpunkt und Größe einer Nachricht
- Telefonnummer, Profil, Kontaktliste (für das Finden von Kontakten)
- Gruppenmitgliedschaften, Geräte, Zeitpunkt der letzten Aktivität

Wie lange der Server was aufbewahrt:

| Daten | Aufbewahrung |
|---|---|
| Chiffretext einer Nachricht | gelöscht, sobald das Zielgerät den Empfang bestätigt |
| Chiffretext für nie verbundene Geräte | höchstens 30 Tage |
| Zustell-Metadaten | nach 180 Tagen gelöscht |
| Selbstlöschende Nachrichten | samt Metadaten sofort nach Ablauf entfernt |
| Verschlüsselte Medien | nach `MEDIA_RETENTION_DAYS` (Standard 30 Tage) gelöscht |

Link-Vorschauen holt der Server im Auftrag des Absenders ab, weil Browser das nicht direkt dürfen (CORS). Die URL wird dabei nicht protokolliert, der Abruf ist gegen SSRF geschützt (keine internen Adressen). GIFs laufen über einen Proxy, damit Giphy die IP-Adressen der Nutzer nicht sieht.

## Konten und Anmeldung

**SMS-Codes**

- sechsstellig, 10 Minuten gültig
- gespeichert nur als SHA-256 mit geheimem Pepper (`OTP_PEPPER`)
- Rate-Limits pro Nummer und pro IP

**Sitzungen**

- kurzlebige Zugriffstoken (JWT, 15 Minuten)
- Refresh-Tokens mit Rotation, gespeichert nur als Hash
- Sitzungen sind einzeln widerrufbar (Geräteverwaltung)

**Zwei-Schritt-PIN**

- Argon2-Hash
- Zurücksetzen nur über einen Link an die hinterlegte E-Mail-Adresse

**Passkeys**

- WebAuthn, gebunden an die Domain des Servers (`WEBAUTHN_RP_ID`)

**App-Sperre und gesperrte Chats**

- schützen die Oberfläche auf einem geteilten Gerät (PIN oder Biometrie des Geräts)

## Administration

Es gibt vier Rollen, jede mit festen Rechten (`apps/server/src/lib/auth.ts`):

1. Support
2. Moderator
3. Admin
4. Superadmin

Jede Admin-Aktion wird mit Zeit, Person und Ziel im Audit-Protokoll gespeichert.

- **Kein Zugriff auf Inhalte:** Das Admin-Dashboard zeigt nur zusammengefasste Zahlen sowie Konto- und Moderationsdaten. Es gibt weder eine Funktion noch einen Datenbankinhalt, mit dem sich private Nachrichten lesen ließen.
- **Meldungen:** Wer einen Chat meldet, entscheidet selbst, welche Nachrichten als Beweis mitgeschickt werden. Nur diese, vom meldenden Gerät entschlüsselten Nachrichten sehen Moderatoren.
- **Maßnahmen:** Einschränken, Sperren, Kanäle moderieren, Verifizierungen. Neue Konten haben Limits, und nach mehreren Meldungen werden Konten automatisch vorübergehend eingeschränkt (`AUTO_RESTRICT_REPORTS`).

## Transport und Betrieb

| Ebene | Schutz |
|---|---|
| Transport | HTTPS mit HSTS über Caddy und Let's Encrypt (Profil `tls`), WebSockets über TLS |
| Content-Security-Policy | erlaubt nur Skripte vom eigenen Server (`script-src 'self'`). Eingeschleustes JavaScript könnte sonst die Schlüssel im Browser lesen. Dieselbe Policy setzt die Desktop-App |
| Weitere Header | `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` |
| CORS | nur für die konfigurierten App-Ursprünge |
| Client-IP | `TRUST_PROXY` vertraut nur den eigenen Proxys, damit Clients ihre IP für Rate-Limits nicht fälschen können |
| Geheimnisse | nur in `.env`-Dateien des Servers, die nie eingecheckt werden. Ohne gesetzte Geheimnisse startet der Server in Produktion nicht |
| TURN | Kurzlebige Zugangsdaten (HMAC). Das Relay verweigert Verbindungen in private und interne Netze |
| Desktop-App | Kontextisolierung, Sandbox, keine Node.js-Integration im Fenster, geprüfte IPC-Absender, externe Links im Standardbrowser |

## Bekannte Grenzen und Empfehlungen

1. **Vertrauen in die ausgelieferte Web-App.** Im Browser lädt der Server den Programmcode. Ein kompromittierter Server könnte veränderten Code ausliefern. Die Desktop- und Mobil-Apps enthalten den Code fest und sind davon nicht betroffen. Für höchsten Schutz die Apps verwenden.
2. **Schlüssel im Gerätespeicher.** Private Schlüssel und Verlauf liegen in IndexedDB bzw. im App-Speicher. Sie sind so geschützt wie das Gerät selbst: Gerätesperre, Festplattenverschlüsselung, keine Schadsoftware.
3. **Anruf-Signalisierung** ist noch nicht zusätzlich Ende-zu-Ende-authentifiziert (siehe oben).
4. **Metadaten** sind für den Betreiber sichtbar: wer mit wem wann kommuniziert. „Sealed Sender“ ist nicht umgesetzt.
5. **Kein externes Audit bisher.** Die Kryptografie folgt veröffentlichten Spezifikationen und ist automatisch getestet (Schlüsselaustausch, Reihenfolgen, Manipulationserkennung). Vor einem großen öffentlichen Start ist ein unabhängiges Audit empfohlen.

## Sicherheitslücken melden

Bitte Schwachstellen nicht öffentlich als Issue melden. Stattdessen direkt an den Betreiber bzw. die Maintainer des Repositorys wenden: GitHub → Security → „Report a vulnerability“. Bitte mit Beschreibung, betroffener Version und Schritten zum Nachvollziehen.
