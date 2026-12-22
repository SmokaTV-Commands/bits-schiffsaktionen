# Bits-Schiffsaktionen

Zuschauer cheeren Bits auf Twitch – dein Schiff in **Star Citizen** reagiert. Kostenlos, läuft komplett auf deinem PC, ohne Installation und ohne Adminrechte.

> **Fan-Projekt, nicht von CIG.** Nicht von Cloud Imperium Games (CIG) oder Roberts Space Industries (RSI) unterstützt oder empfohlen. Star Citizen ist eine Marke von CIG. Es sind keine CIG-Icons, -Bilder oder Key-Art enthalten.

## Was ist das?

Ein Zuschauer cheert einen **genauen Betrag** (z. B. 69 Bits) → dein Schiff schaltet zum Beispiel das Fahrwerk, und in OBS erscheint kurz sein Name mit der Aktion. Standard-Preise (frei änderbar):

| Bits | Aktion |
|---|---|
| 33 | Licht an/aus |
| 69 | Fahrwerk ein/aus |
| 111 | Decoupled umschalten |
| 169 | Quantum-Drive spoolen |
| 222 | Schilde aus |
| 269 | Triebwerke aus |
| 333 | Power aus |

Anonyme Cheers erscheinen als „Anonym“. Power-up-Bits lösen nie etwas aus. Geht eine Aktion gerade nicht (z. B. zu Fuß), passiert nichts. Ein großer Schalter in der App ist dein **Not-Aus**.

## Download

Unter **[Releases](../../releases/latest)** die Datei `Bits-Schiffsaktionen.zip` laden. Die SHA-256-Prüfsumme steht im Release-Text. Das ZIP enthält auch `node.exe` (nur dort, nicht im Repository).

## Einrichtung

1. **Entpacken** in einen eigenen Ordner (z. B. `C:\Bits-Schiffsaktionen`), nicht direkt aus dem ZIP starten. Falls Windows die Datei gesperrt hat: Rechtsklick auf die ZIP → Eigenschaften → „Zulassen“.
2. **Starten** mit `Bits-Schiffsaktionen-starten.cmd`. Das schwarze Fenster offen lassen. Die Einstellungsseite öffnet sich im Browser (`http://127.0.0.1:47321/`).
3. **Eigene Twitch-App anlegen** (einmalig, kostenlos, nur ein Schlüssel, kein Geheimnis):
   - <https://dev.twitch.tv/console> → „Anwendung registrieren“ (Twitch verlangt Zwei-Faktor-Anmeldung).
   - OAuth-Weiterleitungs-URL: `http://localhost`, Kategorie: Application Integration, **Client-Typ: „Öffentlich“ (Public)**.
   - Unter „Verwalten“ die **Client-ID** kopieren.
4. **Twitch verbinden:** In der App die Client-ID einfügen (das Feld ist verdeckt, mit 👁 kurz einblendbar) → Speichern → „Mit Twitch verbinden“ → Link öffnen, Code bestätigen (Zugriff nur `bits:read` auf deinen Kanal).
5. **Telemetrie im Spiel** (Star Citizen 5.0 oder neuer): *Optionen → Comms, FOIP, VR & Head Tracking* → „Game Telemetry“ = Yes, „Game Telemetry Actions“ = Yes, „Local Services Access“ = Local Only. Die darunter angezeigte **Passphrase** in der App einfügen. Danach steht dort „Spiel: bereit“.
6. **OBS-Browserquelle:** URL `http://127.0.0.1:47321/overlay`, Breite 1920, Höhe 1080. Die Einblendung sitzt unten links. Ohne Spiel/AUS zeigt sie dezent „Bordsysteme offline“.
7. **Einstellungen:** Aktionen einzeln an/aus, Preise frei (jeder Betrag nur einmal), Abklingzeit (mindestens 2 s), Warteschlange. Ein fertiger Panel-Text für deine Twitch-Seite steht unten in der App.
8. **Testen** ohne echte Bits: unten „Test-Cheer senden“. Mit Haken „nur Einblendung“ passiert nichts im Spiel.

Ausführlich: [`paket/LIESMICH.txt`](paket/LIESMICH.txt).

## Daten und Sicherheit

Alles bleibt auf deinem PC (nur `127.0.0.1`). Verbindungen gehen nur zu Twitch (Anmeldung und Cheer-Ereignisse deines Kanals) und zum lokalen Spiel. Twitch-Zugang und Passphrase liegen verschlüsselt (Windows-DPAPI) in `%APPDATA%\Bits-Schiffsaktionen\`. Client-ID und Passphrase werden nie im Protokoll ausgegeben.

Pro Cheer wird genau eine Aktion ausgelöst, keine Schleifen, keine Kampfaktionen (Selbstzerstörung und Schleudersitz sind fest gesperrt). Die Telemetrie-Schnittstelle kann sich mit Spiel-Updates ändern, dann kann es haken.

## Was ist in diesem Repository?

| Pfad | Inhalt |
|---|---|
| `src/` | Quellcode (Node.js): Motor, Twitch (Device-Code-Flow, EventSub), Spiel-Anbindung, Webseiten |
| `paket/` | Starter, LIESMICH, Lizenzhinweise |
| `test/` | Automatische Tests (mit lokalen Attrappen, ohne echtes Twitch/Spiel) |

Selbst bauen: `npm install`, dann z. B. mit esbuild `src/main.js` zu `app/app.js` bündeln (`--bundle --platform=node --target=node24`) und mit `node app/app.js` starten. `node.exe` und fertige Pakete liegen nur im Release.

## Lizenz und Quellen

- Das Programm nutzt die von CIG für Zusatzprogramme bereitgestellte lokale „Game Telemetry“-Schnittstelle. Bitte halte dich an die **„Star Citizen Developer Terms and Licence“** von CIG: nur für Star Citizen, kostenlos, nicht kommerziell. Gib das Paket nur kostenlos weiter.
- Protokolldefinitionen aus [zolij/verse-data-gateway](https://github.com/zolij/verse-data-gateway) (Apache-2.0). Drittsoftware und Lizenzen: `paket/lizenz/`.
- Bereitgestellt „wie es ist“ ohne Gewähr. Bitte vor dem Stream einmal ausprobieren.

## Support

Fragen und Probleme bitte im **SMOKA_TV / Sancho's Panchos Discord**: <https://discord.com/invite/6tvAMNedAe> – von CIG gibt es dafür **keinen** Support. Poste nie deine Passphrase oder Client-ID.
