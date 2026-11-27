# Einkauf

Gemeinsame Einkaufsliste zum Abhaken.

- Häkchen und Artikel werden zwischen allen Geräten live synchronisiert
- Eigene Artikel hinzufügen; im Modus „Bearbeiten“ einzelne Artikel löschen
- Rezept-Import per Link oder Screenshot: Zutaten werden als Vorschau angezeigt, Vorräte (Salz, Öl …) sind abgewählt

## Betrieb

```sh
cp .env.example .env   # optional: Modell oder KI-Anbieter ändern
docker compose up -d   # läuft auf Port 8090, braucht das Docker-Netz "ai" mit dem Ollama-Container
```

Die Liste liegt in `./data/list.json`. Beim ersten Start wird sie aus `seed.json` befüllt.

### Rezept-Import

Läuft über den lokalen Ollama-Container (`http://ollama:11434` im Docker-Netz `ai`) mit `qwen3.5:4b`.
Das Modell muss Bilder verstehen; ändern über `OLLAMA_MODEL` in `.env`.
Die Abteilungen werden per Stichwortliste zugeordnet (`GROUP_WORDS` in `server.js`).

- **Link:** Seiten mit Rezept-Daten (Chefkoch, Lecker, …) funktionieren auch ganz ohne KI.
- **Screenshot und sonstige Seiten:** brauchen die KI. Der erste Import nach einer Pause dauert länger, weil Ollama das Modell erst lädt.
- Alternativ Claude: `OLLAMA_URL=` leer setzen und `ANTHROPIC_API_KEY` eintragen.

## Image bauen

```sh
docker build -t registry.example.com/you/einkauf:latest .
docker push registry.example.com/you/einkauf:latest
```

## Lokal entwickeln

```sh
npm install
node server.js   # http://localhost:8080
```

## Als App installieren (PWA)

Über HTTPS (z. B. `https://shop.example.com`) lässt sich die Liste als App installieren:
Android/Chrome „Zum Startbildschirm hinzufügen“ bzw. „App installieren“, iOS/Safari „Teilen → Zum Home-Bildschirm“.
Der Service Worker (`public/sw.js`) lädt immer zuerst vom Server und zeigt offline die zuletzt geladene Liste.

## Bekannte Rezepte & Mealie

Im Import-Dialog gibt es oben ein Dropdown „Bekanntes Rezept“. Es zeigt:
- **Gemerkt** – importierte Rezepte, bei denen „Als bekanntes Rezept merken“ angehakt war (gespeichert in `data/recipes.json`, inkl. gewählter Abteilungen; abgewählte Zutaten gelten beim nächsten Mal als Vorrat).
- **Mealie** – alle Rezepte aus Mealie (`MEALIE_URL`, Standard `http://mealie.local:9925`). Dafür in Mealie unter *Profil → API-Tokens* einen Token erzeugen und als `MEALIE_TOKEN=…` in die `.env` neben der `docker-compose.yml` schreiben, dann `docker compose up -d`.

## Push-Benachrichtigungen

Unten auf der Seite „🔕 Benachrichtigungen an“ tippen (auf dem iPhone nur in der installierten App).
Änderungen anderer Geräte (hinzugefügt, abgehakt, wieder offen, entfernt) werden gesammelt: Jede Änderung startet
einen 30-Sekunden-Timer neu (`PUSH_DELAY_SECONDS`), erst wenn er abläuft, geht eine einzige Nachricht raus.
Wer selbst geändert hat, bekommt keine Nachricht; was sich innerhalb des Fensters aufhebt (hinzugefügt und wieder gelöscht), wird nicht gemeldet.
Die VAPID-Schlüssel und Anmeldungen liegen in `data/push.json`.

## Spracheingabe

🎤 neben dem Eingabefeld: sprechen („zwei Liter Milch, 500 Gramm Hack und Spülmittel“), nochmal tippen zum Beenden (max. 60 s).
Die Aufnahme geht an den eigenen Server und wird dort vom Container `einkauf-whisper`
([whisper-asr-webservice](https://github.com/ahmetoner/whisper-asr-webservice), faster-whisper, CPU) verschriftet –
nichts geht an Google o. ä. Modell über `WHISPER_MODEL` in `.env` (Standard `small`; `base` schneller, `medium` genauer
und ca. 3× langsamer). Die häufigsten Artikel aus dem Verlauf werden Whisper als Vokabel-Hinweis mitgegeben.

Danach zerlegt der Server den Text in Artikel (Mengen, Zahlwörter, Korrekturen wie „drei, nein vier Zwiebeln“,
Lebensmittel/Haushalt, Abteilung) – mit Regeln, oder per Claude, wenn `ANTHROPIC_API_KEY` gesetzt ist (`VOICE_AI=off`
schaltet das ab). Nichts landet ungefragt auf der Liste: erst nach Prüfen, Korrigieren und Abwählen in der Vorschau.
Ohne `WHISPER_URL` gibt es nur das Textfeld.

## Essensplan

Tab „Essensplan“: pro Tag eine Hauptmahlzeit – bekanntes Rezept (gemerkt/Mealie) oder freier Eintrag, mit Portionen.
„Auf die Liste“ sammelt die Zutaten aller noch offenen Tage der Woche, rechnet sie auf die Portionen um
(Rezept-Portionen aus Mealie bzw. der Rezeptseite), addiert gleiche Zutaten über Rezepte hinweg und markiert,
was schon auf der Liste steht. „Vorschlagen“ füllt freie Tage aus den bekannten Rezepten (mit KI, sonst zufällig).

## Märkte, Einkaufsmodus & Co.

- **Märkte** (Aldi, Lidl, Rewe, Edeka, eigene): Auswahl oben in der Liste, Abteilungen in Laufweg-Reihenfolge.
  Reihenfolge unter ⚙️ änderbar; nach ≥ 2 Einkäufen mit gewähltem Markt wird eine gelernte Reihenfolge angeboten.
- **Einkaufsmodus**: Offenes zuerst, fertige Abteilungen nach unten, Bildschirm bleibt an, „Einkauf abschließen“.
- **Offline**: Änderungen werden auf dem Gerät gespeichert und nachgesendet (Punkt oben orange = wartet).
- **Ändern**: Artikel antippen → Name, Menge, Abteilung, Liste. Gelernte Abteilungen gelten künftig für den Artikel.
- **Doppelte**: Steht ein Artikel offen auf der Liste, wird nur die Menge ergänzt (gleiche Einheiten werden addiert).
- **Vorschläge**: häufig gekaufte Artikel als Chips unter dem Eingabefeld.
- **Rückgängig** nach Löschen/Abschließen/Zurücksetzen, **Gerätenamen** in Push-Nachrichten, **📤 Teilen** als Text.

Gemeinsame Logik (Abteilungen, Mengen, Änderungen) liegt in `public/shared/` und läuft auf Server und Gerät.
