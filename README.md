# Einkauf

Gemeinsame Einkaufsliste zum Abhaken.

- Häkchen und Artikel werden zwischen allen Geräten live synchronisiert
- Eigene Artikel hinzufügen; im Modus „Bearbeiten“ einzelne Artikel löschen
- Rezept-Import per Link oder Screenshot: Zutaten werden als Vorschau angezeigt, Vorräte (Salz, Öl …) sind abgewählt

## Betrieb

```sh
cp .env.example .env   # optional ANTHROPIC_API_KEY eintragen
docker compose up -d   # läuft auf Port 8090
```

Die Liste liegt in `./data/list.json`. Beim ersten Start wird sie aus `seed.json` befüllt.

### Rezept-Import

- **Link:** Seiten mit Rezept-Daten (Chefkoch, Lecker, …) funktionieren auch ohne API-Key.
- **Screenshot und sonstige Seiten:** brauchen `ANTHROPIC_API_KEY`. Die Zutaten werden dann von Claude ausgelesen und den Abteilungen zugeordnet.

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
