# Datenschutzhinweise für den KI-Assistenten (Vorlage)

> **Hinweis für Betreiber:** Diese Hinweise gelten **zusätzlich** zu den allgemeinen Datenschutzhinweisen ([PRIVACY.md](PRIVACY.md)) und nur für den KI-Assistenten. Platzhalter ersetzen und vor der Veröffentlichung rechtlich prüfen lassen. Die Nutzungsbedingungen des KI-Anbieters gelten zusätzlich.
>
> Die App zeigt die Kurzfassung vor der ersten Nutzung und verlangt eine Einwilligung. Text: `AI_NOTICE` in `apps/web/src/lib/ai.ts`. Ändert sich der Inhalt wesentlich, `AI_PRIVACY_VERSION` in `apps/server/src/modules/ai.ts` erhöhen. Alle Nutzer werden dann erneut gefragt.

## Kurz gesagt

- Der KI-Assistent ist **freiwillig** und standardmäßig nicht aktiv. Er funktioniert erst, nachdem du diesen Hinweisen zugestimmt hast.
- Die KI sieht **nur**:
  - was du im KI-Assistenten eingibst
  - was du **ausdrücklich freigibst**
- Deine Ende-zu-Ende-verschlüsselten Chats, Kontakte und anderen Kontodaten sieht sie **nicht**.
- Der API-Schlüssel des KI-Anbieters liegt nur auf unserem Server. Deine App spricht nie direkt mit dem KI-Anbieter.

## Anbieter

Die Antworten erzeugt das Sprachmodell **Claude** der Anthropic PBC, San Francisco, USA (Anschrift laut Datenschutzerklärung von Anthropic). Unser Server leitet deine Anfragen über die Programmierschnittstelle (API) an Anthropic weiter.

Nach den kommerziellen Bedingungen von Anthropic werden über die API übermittelte Inhalte nicht zum Training der Modelle verwendet. Anthropic speichert sie nur für begrenzte Zeit, etwa zur Missbrauchserkennung. Einzelheiten stehen in den Bedingungen und der Datenschutzerklärung von Anthropic.

Die Übermittlung in die USA erfolgt auf Grundlage von [EU-US Data Privacy Framework / Standardvertragsklauseln und Auftragsverarbeitungsvertrag (DPA) mit Anthropic].

## Was an den KI-Anbieter übermittelt wird

| Situation | Übermittelt wird | Nicht übermittelt wird |
|---|---|---|
| Du schreibst im KI-Tab | dein Text, ggf. ein von dir angehängtes Bild, der bisherige Verlauf dieser KI-Unterhaltung, deine App-Sprache | deine Telefonnummer, dein Name, deine Kontakte, deine Chats |
| Du lässt Nachrichten aus einem Chat zusammenfassen, übersetzen oder Antwortvorschläge erstellen | **nur die Nachrichten, die du ausgewählt hast**. Vorher zeigt dir die App genau diese Inhalte und fragt nach deiner Bestätigung, bei jeder einzelnen Freigabe | alle nicht ausgewählten Nachrichten, Namen und Nummern der Chat-Teilnehmer |
| Du lässt einen Text verbessern oder korrigieren, bevor du ihn sendest | der Entwurf | der Chat, in den du schreibst |
| Du erstellst einen KI-Sticker | deine Beschreibung | – |
| Die KI nutzt die Websuche (falls vom Betreiber aktiviert) | Suchanfragen, die die KI aus deiner Frage ableitet, gehen über Anthropic an eine Suchmaschine | deine IP-Adresse (die Anfrage stellt der Server) |

**Freigaben aus Chats**

Für Chats mit anderen Personen gilt: Gibst du Nachrichten anderer frei, verarbeitet der KI-Anbieter auch deren Inhalte. Gib nur frei, was du auch sonst weitergeben dürftest. Sensible Daten wie Gesundheitsdaten, Passwörter oder Daten Dritter teilst du am besten gar nicht.

## Was wir speichern

| Daten | Warum | Speicherdauer |
|---|---|---|
| Deine KI-Unterhaltungen (Fragen und Antworten) | damit du sie auf allen Geräten siehst | bis du sie löschst (einzeln oder alle) oder dein Konto löschst |
| Freigegebene Chat-Nachrichten | **werden nicht gespeichert**, nur für die jeweilige Anfrage verwendet | – |
| Einwilligung (Version, Zeitpunkt) | Nachweis der Einwilligung | bis zum Widerruf |
| Nutzungszähler (Anzahl Anfragen und Textmenge pro Tag) | Tageslimit, Kostenkontrolle | 90 Tage |

## Grenzen und Schutzmaßnahmen

- **Altersgrenze:** Unter [16] Jahren ist der Assistent nur mit Zustimmung eines Elternteils (Elternkontrolle) verfügbar. Eltern können ihn über die Elternkontrolle sperren.
- **Limits:** Es gibt ein Tageslimit pro Nutzer und eine Begrenzung zu schneller Anfragen.
- **Abschalten:** Der Betreiber kann den Assistenten jederzeit abschalten (Admin → Funktionen & Wartung).
- **Fehlerhafte Antworten:** KI-Antworten können falsch sein. Prüfe wichtige Informationen und nutze die KI nicht für medizinische, rechtliche oder finanzielle Entscheidungen ohne fachlichen Rat.

## Rechtsgrundlage, Widerruf

Rechtsgrundlage ist deine **Einwilligung** (Art. 6 Abs. 1 lit. a DSGVO). Bei freigegebenen Inhalten mit besonderen Kategorien personenbezogener Daten ist es Art. 9 Abs. 2 lit. a DSGVO.

Du kannst die Einwilligung jederzeit widerrufen: Einstellungen → Datenschutz → KI-Assistent. Danach werden keine Anfragen mehr an den KI-Anbieter geschickt. Gespeicherte KI-Unterhaltungen kannst du dort löschen.

Deine weiteren Rechte stehen in [PRIVACY.md](PRIVACY.md#7-deine-rechte).

Stand: [Datum] · Version der Hinweise in der App: 2026-12
