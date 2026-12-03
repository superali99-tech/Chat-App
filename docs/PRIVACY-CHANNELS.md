# Datenschutzhinweise für öffentliche Kanäle (Vorlage)

> **Hinweis für Betreiber:** Diese Hinweise gelten **zusätzlich** zu den allgemeinen Datenschutzhinweisen ([PRIVACY.md](PRIVACY.md)) und nur für Kanäle. Platzhalter ersetzen und vor der Veröffentlichung rechtlich prüfen lassen.
>
> Die App zeigt die Kurzfassung in der Kanalinfo jedes Kanals und unter Einstellungen → Hilfe und Feedback → Datenschutz und Sicherheit. Der Text steht in `apps/web/src/features/status/StatusTab.tsx` (`CHANNEL_PRIVACY`).

## Was Kanäle sind

Kanäle sind öffentliche Einweg-Übertragungen: Admins eines Kanals veröffentlichen Beiträge, Follower lesen sie.

**Anders als private Chats und Anrufe sind Kanäle nicht Ende-zu-Ende-verschlüsselt.** Beiträge sind für alle bestimmt und werden deshalb auf unserem Server gespeichert.

## Wenn du einem Kanal folgst

| Was | Wer sieht es |
|---|---|
| Dass du einem Kanal folgst | nur du und unser Server. **Andere Follower sehen dich nicht, und auch Kanal-Admins sehen weder deine Telefonnummer noch deinen Namen oder dein Profilbild.** |
| Deine Reaktion auf einen Beitrag | Kanal-Admins sehen nur die Anzahl je Reaktion, nicht wer reagiert hat |
| Deine Antwort auf eine Frage bzw. Umfrage im Kanal | nur die Kanal-Admins, ohne deine Profildaten |
| Aufrufe | fließen nur als Zahl in die Statistik ein |

Welchen Kanälen du folgst, wird zwischen deinen eigenen Geräten synchronisiert. Du kannst einem Kanal jederzeit entfolgen, dann wird die Zuordnung gelöscht. Abgegebene Reaktionen bleiben bestehen, bis du sie zurücknimmst oder dein Konto löschst; Admins sehen sie weiterhin nur als Zahl.

## Wenn du einen Kanal betreibst

**Was mit deinen Beiträgen passiert**

- Beiträge (Text, Bilder, Videos, Links) sind öffentlich. Jeder Verda-Nutzer auf diesem Server kann sie über den Kanallink oder die Kanalsuche lesen.
- Bilder werden neu kodiert, Standort- und Kameradaten (EXIF/GPS) werden dabei entfernt.

**Was du als Kanal-Admin siehst**

- zusammengefasste Statistiken: Follower-Zahl, neue Follower, Aufrufe, Reaktionen
- keine Follower-Liste

**Was die Betreiber-Moderation darf**

- Gemeldete Kanäle prüft unsere Moderation und kann sie einschränken oder sperren (siehe Nutzungsbedingungen).
- Verifizierte Kanäle tragen ein Abzeichen. Die Verifizierung prüfen unsere Administratoren auf Antrag.

## Speicherdauer

| Daten | Speicherdauer |
|---|---|
| Beiträge | bis der Kanal-Admin sie löscht oder der Kanal gelöscht wird |
| Follower-Zuordnung | bis zum Entfolgen bzw. bis zur Löschung des Kontos |
| Reaktionen | bis du sie zurücknimmst bzw. bis zur Löschung des Kontos |
| Statistiken | nur als zusammengefasste Zählwerte |

## Rechtsgrundlage

| Verarbeitung | Rechtsgrundlage |
|---|---|
| Bereitstellen der Kanalfunktion | Art. 6 Abs. 1 lit. b DSGVO (Vertrag) |
| Moderation und Schutz vor Missbrauch | Art. 6 Abs. 1 lit. f DSGVO (berechtigtes Interesse an einem sicheren Dienst) |

Deine Rechte (Auskunft, Löschung usw.) stehen in [PRIVACY.md](PRIVACY.md#7-deine-rechte).

Stand: [Datum]
