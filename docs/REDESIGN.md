# Redesign – Bestandsliste und Plan

Stand vor dem Redesign (November 2026).

## 1. Bestandsliste: welche Funktion wird wie aufgerufen

| Bereich | Funktion | Aufruf heute | Server / Daten |
|---|---|---|---|
| Kopf | Fortschritt „25/42“, Sync-Punkt | immer sichtbar | SSE `/api/events` |
| Kopf | Liste teilen | 📤 oben rechts | – (Web Share / Zwischenablage) |
| Kopf | Einstellungen | ⚙️ oben rechts → Bottom-Sheet | – |
| Tabs | Lebensmittel / Haushalt / Essensplan | 3 gleichrangige Tabs oben | – |
| Liste | Markt-Sortierung | Chip-Leiste (Aldi … Standard), immer sichtbar | `state.markets` |
| Liste | Rezept importieren | Toolbar „📖 Rezept“ → Dialog | `/api/import`, `/api/import/job/:id` |
| Liste | Bekanntes Rezept auf die Liste | im Import-Dialog, Dropdown oben | `/api/recipes`, `/api/recipes/:kind/:id` |
| Liste | Rezept merken / vergessen | Häkchen bzw. Link im Import-Dialog | `POST /api/recipes`, `DELETE …/saved/:id` |
| Liste | Bearbeiten / Löschen | Toolbar „✏️ Ändern“ schaltet Modus um → Antippen öffnet Dialog, ✕ löscht | Op `edit`, `delete` |
| Liste | Einkaufsmodus | Toolbar „🛒 Einkaufen“ → Sortierung, Wake-Lock, Leiste unten | Op `toggle` (+ Markt lernen) |
| Liste | Abhaken | Zeile antippen | Op `toggle` |
| Liste | Hinzufügen (Name, Menge, Abteilung) | Formular **unter** der Liste | Op `add` |
| Liste | Spracheingabe | 🎤 im Formular → Dialog | `/api/transcribe`, `/api/voice` |
| Liste | Häufig gekauft | Chips unter dem Formular | `state.history` |
| Liste | Erledigte löschen / Häkchen zurücksetzen | Knöpfe ganz unten | Op `removeChecked`, `uncheckAll` |
| Plan | Woche blättern, Tag planen | Tab „Essensplan“ → Tag → Dialog (Dropdown Rezept oder Freitext, Portionen) | Op `planSet`, `planDel` |
| Plan | Zutaten der Woche/des Tages → Liste | Knopf unten bzw. im Tages-Dialog → Import-Dialog im Modus „Woche“ | `/api/plan/ingredients`, Op `planMark` |
| Plan | Woche vorschlagen | „✨ Vorschlagen“ → Dialog | `/api/plan/suggest` |
| Einstellungen | Gerätename, Push | Sheet → Abschnitt „Dieses Gerät“ | Op `device`, `/api/push/*` |
| Einstellungen | Standard-Portionen | Sheet → „Essensplan“ | Op `settings` |
| Einstellungen | KI-Anbieter + Key | Sheet → „KI-Anbindung“ | `/api/ai`, `/api/ai/test` |
| Einstellungen | Märkte + Laufweg | Sheet → „Märkte“ (↑/↓, gelernte Reihenfolge) | Op `markets` |
| System | Teilen aus Instagram/YouTube | Android-Teilen-Menü → `/?url=…` → Import-Dialog | `share_target` |
| System | Offline-Warteschlange, Rückgängig | automatisch, Toast | `localStorage`, Ops |

## 2. Was nicht gut zusammenspielt

1. **Hinzufügen liegt am Ende der Liste.** Die häufigste Aktion braucht bei 40 Artikeln über 2 000 px Scrollen.
2. **Erledigtes verstopft die Liste.** Abgehakte Artikel bleiben an Ort und Stelle; in der Praxis sind 60 % der Zeilen durchgestrichen.
3. **Drei Modi überlagern sich** („Ändern“, „Einkaufen“, normal). Um einen Artikel zu korrigieren, muss man erst einen Modus einschalten, dann zurückschalten.
4. **Rezepte haben kein Zuhause.** Sie tauchen in drei Dialogen auf (Import-Dropdown, Tages-Dialog, Wochen-Vorschau). Man kann sie nicht durchsehen, keine Zubereitung lesen, nicht planen – und löschen nur über einen versteckten Link im Import-Dialog.
5. **Recipe → Plan fehlt.** Ein frisch importiertes Rezept lässt sich nicht direkt auf einen Tag legen; man muss es merken, den Dialog schließen, in den Plan wechseln und es im Dropdown wiederfinden.
6. **Drei Eingabefelder fürs Hinzufügen** (Name, Menge, Abteilung), obwohl die Abteilung fast immer automatisch stimmt und die Sprach-Erkennung „2 l Milch“ längst zerlegen kann.
7. **Markt-Leiste ist immer sichtbar**, obwohl sie nur beim Einkaufen zählt.
8. **Einstellungen als Bottom-Sheet** mit vier langen Abschnitten – zu lang für ein Sheet.
9. **Uneinheitliche Bildsprache** (Emoji als Icons, je nach Gerät anders).

## 3. Neuer Aufbau

**Navigation unten** (Daumen-Reichweite): `Liste` · `Plan` · `Rezepte` · `Mehr`.

### Liste
- Oben ein Umschalter **Lebensmittel | Haushalt** mit offenen Zahlen, daneben die **Markt-Auswahl** als kleine Pille.
- **Eingabezeile unten, fest** über der Navigation (wie in Messengern): ein Feld, 🎤, ＋.
  Getippt wird wie gesprochen: „2 l Milch, Butter, 500 g Hack“ → drei Artikel; Menge, Liste und Abteilung
  bestimmt derselbe Parser wie bei der Spracheingabe. Vorschläge (häufig gekauft / passend zum Getippten)
  erscheinen als Chips direkt über dem Feld, solange es fokussiert ist.
- **Zeile antippen = abhaken, ✎ rechts = bearbeiten** (Name, Menge, Liste, Abteilung, Löschen). Kein „Ändern“-Modus mehr.
- **Abgehakte wandern** nach kurzer Verzögerung in einen eingeklappten Bereich **„Erledigt (n)“** am Ende –
  dort auch „Löschen“ und „Zurücksetzen“. Kein Fußbereich mehr.
- **Einkaufen** (Knopf oben): größere Zeilen, Bildschirm bleibt an, ✎ ausgeblendet; statt Eingabe + Navigation
  eine Leiste „Rewe · 12 offen · Abschließen“.

### Rezepte (neu)
- Oben **Import-Karte**: Link (Rezeptseite, Reel, Short) oder Foto. Fortschritt bei Videos direkt in der Karte.
- Darunter **Suche** und die Rezept-Bibliothek: gemerkte Rezepte (mit Portionen, Quelle, Schrittzahl) und Mealie.
- **Ein einziges Rezept-Blatt** für alles (Import, gemerkt, Mealie, Wochen-Zutaten): Portionen-Regler mit
  Umrechnung, Zutaten zum Abwählen (Vorräte und „steht schon drauf“ automatisch abgewählt), Zubereitung,
  Mitschrift, Quelle. Aktionen: **Auf die Liste**, **Planen** (Tag wählen), **Merken** / **Löschen**.
- Zubereitungsschritte auch für Rezeptseiten (aus den Rezept-Daten) und Mealie.

### Plan
- Woche wie bisher, aber Tage als Karten; Tag antippen → Tages-Blatt (Rezept/Freitext, Portionen, Rezept ansehen,
  Zutaten → Liste). „Auf die Liste“ und „Vorschlagen“ bleiben.

### Mehr (eigene Seite statt Sheet)
- Karten: Dieses Gerät · KI-Anbindung · Märkte & Laufweg · Essensplan · Verbindung.

### Bildsprache
- Einheitliche Linien-Icons (SVG) statt Emoji, ruhigere Flächen, eine Akzentfarbe (Grün), Hell/Dunkel.

## 4. Technische Koordination

- `app.js` (1 000 Zeilen) wird in Module geteilt: `core` (Zustand, Sync, Ops, Toast, Sheets, Navigation),
  `list`, `recipes`, `plan`, `voice`, `settings`. Module melden sich für das Neuzeichnen an, statt dass eine
  zentrale `render()` alles kennt.
- Getippte und gesprochene Eingaben laufen durch **einen** Parser (`shared/speech.js`).
- Das Rezept-Blatt ersetzt die drei bisherigen Rezept-Darstellungen; Umrechnung nutzt `shared/qty.js` wie der Server.
- Server: `/api/recipes` liefert Metadaten für die Bibliothek; `POST /api/recipes` gibt die ID zurück (für „Planen“);
  Zubereitung aus JSON-LD und Mealie.
- Unverändert: Ops/Reducer, Offline-Warteschlange, SSE, Push, KI-/Whisper-/Video-Pipeline, Daten-Dateien.
