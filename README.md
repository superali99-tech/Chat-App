# Verda Community

Verda verbindet Community-Server mit Ende-zu-Ende-verschlüsselten Direktchats. Die Web-App öffnet auf `/` einen Beispielserver. Nach der Anmeldung kannst du eigene Server erstellen und Einladungen verschicken.

- Text-, Ankündigungs-, Forum- und Sprachkanäle mit Kategorien
- Nachrichtenverlauf mit Suche, Antworten, Threads, Pins, Emojis, Umfragen und Datei-Downloads
- Rollen für Eigentümer, Admins, Moderation und Mitglieder, dazu geschützte Kanäle, Wortfilter und Sperrlisten
- Live-Posteingang, ungelesene Kanäle, Benachrichtigungseinstellungen pro Server und Web-Push
- Sprachräume mit Video und Bildschirmfreigabe über WebRTC

## Lokal starten

Du brauchst Node.js ab 22.12, pnpm 10.28, PostgreSQL und Redis. Lege in `apps/server/.env` die Verbindungsdaten fest. Die Standardwerte stehen in `apps/server/.env.example`. Der API-Server wendet die Migrationen beim Start an.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Die Web-App läuft auf `http://localhost:5173` und die API auf Port 4000. Im Entwicklungsmodus zeigt Verda den Test-Anmeldecode im Browser. Für einen öffentlich erreichbaren Betrieb konfiguriere einen SMS-Anbieter, einen dauerhaften Datenspeicher und HTTPS. Für Sprachräume über restriktive Netzwerke unterstützt die API einen TURN-Dienst.

Den Browser-Push aktivierst du im Posteingang unter **Gerätebenachrichtigungen**. Der Server verwaltet die VAPID-Schlüssel. Der Browser muss Web-Push unterstützen und Benachrichtigungen erlauben.

## Prüfen

```sh
pnpm typecheck
pnpm build
pnpm test
```

Die Server-Integrationstests verwenden standardmäßig die PostgreSQL-Datenbank `verda_test` und Redis-Datenbank 5. Alternative Testverbindungen kannst du über `TEST_DATABASE_URL` und `TEST_REDIS_URL` angeben.

Die Profilfotos im Beispielserver stammen von Unsplash. [Unsplash](https://unsplash.com/)
