// Einkaufsliste – kleiner Server für Sync, eigene Artikel und Rezept-Import.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'list.json');
const MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';
const OLLAMA_URL = (process.env.OLLAMA_URL || '').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'qwen3.5:4b';
// KI-Anbieter: Ollama hat Vorrang, sonst Claude (falls API-Key gesetzt)
const anthropic = !OLLAMA_URL && process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const AI = OLLAMA_URL ? `Ollama (${OLLAMA_MODEL})` : anthropic ? `Claude (${MODEL})` : null;

export const GROUPS = {
  lebensmittel: ['Obst & Gemüse', 'Kühlregal', 'Fleisch & Fisch', 'Brot', 'Vorrat & Getränke', 'Tiefkühl', 'Gewürze', 'Sonstiges'],
  haushalt: ['Mitnehmen', 'Haushalt & Putzen', 'Drogerie', 'Sonstiges']
};

// ---------- Speicher ----------
let state = { version: 0, items: [] };

function newId() { return crypto.randomBytes(6).toString('hex'); }

async function loadState() {
  try {
    state = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  } catch {
    const seed = JSON.parse(await fs.readFile(path.join(__dirname, 'seed.json'), 'utf8'));
    state = { version: 1, items: seed.map(([tab, group, name, note]) => ({ id: newId(), tab, group, name, note: note || '', checked: false })) };
    await saveState();
  }
}

let saving = Promise.resolve();
function saveState() {
  saving = saving.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(state, null, 1));
    await fs.rename(tmp, DATA_FILE);
  }).catch(e => console.error('Speichern fehlgeschlagen:', e));
  return saving;
}

// ---------- Live-Updates (Server-Sent Events) ----------
const clients = new Set();
function broadcast() {
  const msg = `data: ${JSON.stringify(state)}\n\n`;
  for (const res of clients) res.write(msg);
}
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 25000);

function clean(s, max = 120) { return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max); }
function validTab(t) { return Object.hasOwn(GROUPS, t) ? t : 'lebensmittel'; }
function validGroup(tab, g) { return GROUPS[tab].includes(g) ? g : 'Sonstiges'; }

function applyOp(op) {
  const find = id => state.items.find(i => i.id === id);
  switch (op.type) {
    case 'toggle': { const it = find(op.id); if (!it) return false; it.checked = !!op.checked; return true; }
    case 'add': {
      const list = Array.isArray(op.items) ? op.items.slice(0, 100) : [];
      let n = 0;
      for (const raw of list) {
        const name = clean(raw.name);
        if (!name) continue;
        const tab = validTab(raw.tab);
        state.items.push({ id: newId(), tab, group: validGroup(tab, raw.group), name, note: clean(raw.note, 200), checked: false });
        n++;
      }
      return n > 0;
    }
    case 'delete': { const before = state.items.length; state.items = state.items.filter(i => i.id !== op.id); return state.items.length !== before; }
    case 'removeChecked': { const before = state.items.length; state.items = state.items.filter(i => !i.checked); return state.items.length !== before; }
    case 'uncheckAll': { state.items.forEach(i => { i.checked = false; }); return true; }
    default: return false;
  }
}

// ---------- Rezept-Import ----------
const ITEM_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Name des Rezepts' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Kurzer Artikelname, wie man ihn im Supermarkt sucht, z. B. "Rote Linsen"' },
          note: { type: 'string', description: 'Menge laut Rezept, z. B. "250 g" oder "2 Stück"; leer wenn unbekannt' },
          group: { type: 'string', enum: GROUPS.lebensmittel },
          pantry: { type: 'boolean', description: 'true für Grundzutaten, die man meist zu Hause hat (Salz, Pfeffer, Öl, Wasser, Zucker, Mehl)' }
        },
        required: ['name', 'note', 'group', 'pantry'],
        additionalProperties: false
      }
    }
  },
  required: ['title', 'items'],
  additionalProperties: false
};

const SYSTEM = `Du wandelst Rezepte in Einkaufslisten-Einträge um (Deutsch).
Ein Eintrag pro Zutat. Gleiche Zutaten zusammenfassen und Mengen addieren.
Artikelnamen kurz halten (ohne Mengen, ohne Zubereitungshinweise wie "gehackt").
Ordne jede Zutat der passenden Supermarkt-Abteilung zu.
Wenn auf dem Bild oder im Text kein Rezept zu erkennen ist, gib eine leere items-Liste zurück.`;

// content: Liste aus {type:'text', text} und {type:'image', source:{data}}
async function askAI(content) {
  return OLLAMA_URL ? askOllama(content) : askClaude(content);
}

async function askOllama(content) {
  const text = content.filter(c => c.type === 'text').map(c => c.text).join('\n\n');
  const images = content.filter(c => c.type === 'image').map(c => c.source.data);
  let res;
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(Number(process.env.OLLAMA_TIMEOUT_MS || 180000)),
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        stream: false,
        think: false,
        format: ITEM_SCHEMA,
        options: { temperature: 0, num_ctx: Number(process.env.OLLAMA_NUM_CTX || 8192) },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: text, ...(images.length ? { images } : {}) }
        ]
      })
    });
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'Die KI hat zu lange gebraucht.' : 'KI-Server (Ollama) nicht erreichbar.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Ollama-Fehler: ${body.error || res.status}`);
  try { return JSON.parse(body.message?.content || ''); } catch { throw new Error('Die KI hat keine gültige Antwort geliefert.'); }
}

async function askClaude(content) {
  const msg = await anthropic.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: ITEM_SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content }]
  });
  if (msg.stop_reason === 'refusal') throw new Error('Die KI hat die Anfrage abgelehnt.');
  if (msg.stop_reason === 'max_tokens') throw new Error('Antwort der KI war zu lang.');
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(text);
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = ip.toLowerCase();
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
}

async function fetchPage(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('Ungültiger Link.'); }
  for (let hop = 0; hop < 5; hop++) {
    if (!/^https?:$/.test(u.protocol)) throw new Error('Nur http/https-Links.');
    const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (!addrs.length) throw new Error('Seite nicht gefunden.');
    if (addrs.some(a => isPrivateIp(a.address))) throw new Error('Lokale Adressen sind nicht erlaubt.');
    const res = await fetch(u, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: { 'user-agent': 'Mozilla/5.0 (Einkaufsliste Rezept-Import)', 'accept-language': 'de,en;q=0.8' }
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { u = new URL(res.headers.get('location'), u); continue; }
    if (!res.ok) throw new Error(`Seite antwortet mit Fehler ${res.status}.`);
    const buf = await res.arrayBuffer();
    return new TextDecoder().decode(buf.slice(0, 3_000_000));
  }
  throw new Error('Zu viele Weiterleitungen.');
}

function findRecipeJsonLd(html) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const t = node['@type'];
    if (t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))) out.push(node);
    if (node['@graph']) walk(node['@graph']);
  };
  while ((m = re.exec(html))) { try { walk(JSON.parse(m[1])); } catch {} }
  const r = out.find(x => Array.isArray(x.recipeIngredient) && x.recipeIngredient.length);
  return r ? { title: clean(r.name, 200), ingredients: r.recipeIngredient.map(s => clean(s, 200)).filter(Boolean) } : null;
}

function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#?\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Einfache Zerlegung "300 g Mehl" -> Name "Mehl", Notiz "300 g" (nur ohne KI)
const UNIT = '(?:kg|g|mg|l|ml|cl|dl|EL|TL|Msp\\.?|Pck\\.?|Päckchen|Prise[n]?|Stück|Stk\\.?|Dose[n]?|Bund|Zehe(?:\\(n\\)|n)?|Becher|Tasse[n]?|Scheibe(?:\\(n\\)|n)?|Handvoll|Glas|Flasche[n]?|Packung(?:en)?|cm)';
const QTY_RE = new RegExp(`^((?:ca\\.\\s*)?[\\d½¼¾⅓⅔.,/\\s–-]+\\s*(?:${UNIT}\\b\\.?)?)\\s*(.+)$`, 'i');
const PANTRY_RE = /^(salz|pfeffer|öl|olivenöl|wasser|zucker|mehl)\b/i;
function splitIngredient(s) {
  const m = QTY_RE.exec(s);
  const name = (m ? m[2] : s)
    .replace(/^[,\s]*((gestr|gehäuft|evtl|ggf|etwas|n\.\s*b)\.?[,\s]+)*/i, '')
    .replace(/,.*$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim() || s;
  return { name: name.charAt(0).toUpperCase() + name.slice(1), note: m ? m[1].trim() : '', group: 'Sonstiges', pantry: PANTRY_RE.test(name) };
}

// Abteilung per Stichwort (zuverlässiger als kleine lokale Modelle)
const GROUP_WORDS = [
  ['Vorrat & Getränke', /(brühe|fond|kokosmilch|dosen|passiert|tomatenmark|currypaste|apfelmus|linsen|kichererbse|weiße bohnen|kidneybohnen|sojasauce|essig)/i],
  ['Gewürze', /(\bsalz\b|^salz|pfeffer|paprikapulver|curry(?!paste)|kurkuma|kreuzkümmel|kümmel|zimt|muskat|chiliflocken|oregano|thymian getr|garam masala|lorbeer|nelke|vanill|backpulver|natron|gewürz)/i],
  ['Fleisch & Fisch', /(fleisch|hack|huhn|hähnchen|pute|rind|schwein|speck|schinken|wurst|salami|lachs|thunfisch|fisch|garnele|shrimp|bacon|chorizo|lamm)/i],
  ['Kühlregal', /(milch(?!reis)|sahne|schmand|crème|creme fra|joghurt|quark|butter|käse|parmesan|mozzarella|feta|halloumi|ricotta|frischkäse|\bei(er)?\b|\bei\(er\)|tofu|gnocchi|blätterteig|hefe)/i],
  ['Obst & Gemüse', /(kürbis|zwiebel|knoblauch|ingwer|tomate(?!nmark)|paprika(?!pulver)|karotte|möhre|kartoffel|spinat|salat|gurke|zucchini|aubergine|brokkoli|blumenkohl|kohl|lauch|porree|sellerie|pilz|champignon|apfel|äpfel|banane|zitrone|limette|orange|beere|petersilie|koriander|basilikum|schnittlauch|minze|dill|frühlingszwiebel|chili(?!flocken)|avocado|mais(?!stärke)|erbse(?!n.*dose)|bohne(?!n.*dose)|rucola|fenchel|rote bete|süßkartoffel|obst|gemüse)/i],
  ['Brot', /(brot|brötchen|semmel|toast|baguette|wrap|tortilla|fladenbrot|pita)/i],
  ['Tiefkühl', /(tiefkühl|\btk\b|gefroren)/i],
  ['Vorrat & Getränke', /(linsen|reis|nudel|pasta|spaghetti|mehl|zucker|öl|essig|brühe|fond|kokosmilch|dose|passiert|tomatenmark|kichererbse|bohnen|senf|ketchup|sojasauce|currypaste|honig|sirup|nüsse|mandel|haferflocken|stärke|wein|saft|kaffee|tee|couscous|bulgur|quinoa|polenta|sauce)/i]
];
function groupFor(name) { const hit = GROUP_WORDS.find(([, re]) => re.test(name)); return hit ? hit[0] : null; }

function tidy(result, trustModel) {
  const items = (Array.isArray(result?.items) ? result.items : []).map(it => {
    const name = clean(it.name);
    return {
      name,
      note: clean(it.note, 200),
      group: groupFor(name) || (trustModel && GROUPS.lebensmittel.includes(it.group) ? it.group : 'Sonstiges'),
      pantry: trustModel ? !!it.pantry : PANTRY_RE.test(name) || /^(salz|pfeffer|wasser)$/i.test(name)
    };
  }).filter(it => it.name);
  // gleiche Zutaten zusammenfassen ("300 g + 275 g")
  const merged = new Map();
  for (const it of items) {
    const key = it.name.toLowerCase();
    const prev = merged.get(key);
    if (!prev) merged.set(key, it);
    else if (it.note) prev.note = prev.note ? `${prev.note} + ${it.note}` : it.note;
  }
  return { title: clean(result?.title, 200), items: [...merged.values()] };
}

async function importFromUrl(url) {
  const html = await fetchPage(url);
  const ld = findRecipeJsonLd(html);
  // Strukturierte Rezeptdaten direkt auswerten; nur Claude ist dabei besser als die Regeln
  if (ld && !anthropic) return tidy({ title: ld.title, items: ld.ingredients.map(splitIngredient) }, false);
  if (!AI) throw new Error('Kein Rezept auf der Seite gefunden (für andere Seiten wird eine KI-Anbindung benötigt).');
  const source = ld
    ? `Rezept "${ld.title}" – Zutaten:\n${ld.ingredients.join('\n')}`
    : `Text einer Rezeptseite (${url}):\n\n${htmlToText(html).slice(0, OLLAMA_URL ? 15000 : 60000)}`;
  return tidy(await askAI([{ type: 'text', text: source }]), !OLLAMA_URL);
}

async function importFromImage(dataUrl) {
  if (!AI) throw new Error('Für den Screenshot-Import wird eine KI-Anbindung benötigt (OLLAMA_URL oder ANTHROPIC_API_KEY).');
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/s.exec(dataUrl || '');
  if (!m) throw new Error('Bild konnte nicht gelesen werden (PNG, JPEG, WebP oder GIF).');
  return tidy(await askAI([
    { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } },
    { type: 'text', text: 'Lies das Rezept auf diesem Screenshot und erstelle daraus die Einkaufsliste.' }
  ]), !OLLAMA_URL);
}

// ---------- HTTP ----------
async function readBody(req, limit) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Anfrage zu groß.'), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Ungültiges JSON.'), { status: 400 }); }
}

function json(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// Feste Liste statt Verzeichnis-Auslieferung – kein Pfad-Traversal möglich.
const STATIC = {
  '/sw.js': ['text/javascript; charset=utf-8', 'no-cache'],
  '/manifest.webmanifest': ['application/manifest+json; charset=utf-8', 'no-cache'],
  '/icon.svg': ['image/svg+xml', 'public, max-age=86400'],
  '/icon-192.png': ['image/png', 'public, max-age=86400'],
  '/icon-512.png': ['image/png', 'public, max-age=86400'],
  '/apple-touch-icon.png': ['image/png', 'public, max-age=86400'],
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(await fs.readFile(path.join(__dirname, 'public', 'index.html')));
    }
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [type, cache] = STATIC[url.pathname];
      res.writeHead(200, { 'content-type': type, 'cache-control': cache });
      return res.end(await fs.readFile(path.join(__dirname, 'public', url.pathname.slice(1))));
    }
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, { ...state, groups: GROUPS, ai: !!AI });
    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`data: ${JSON.stringify(state)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/op') {
      const op = await readBody(req, 100_000);
      if (applyOp(op)) { state.version++; await saveState(); broadcast(); }
      return json(res, 200, { version: state.version });
    }
    if (req.method === 'POST' && url.pathname === '/api/import') {
      const body = await readBody(req, 15_000_000);
      const result = body.url ? await importFromUrl(String(body.url)) : await importFromImage(body.image);
      return json(res, 200, result);
    }
    json(res, 404, { error: 'Nicht gefunden' });
  } catch (e) {
    console.error(req.method, url.pathname, e);
    let msg = e.message || 'Fehler';
    if (e instanceof Anthropic.APIError) msg = e instanceof Anthropic.RateLimitError ? 'KI ist gerade ausgelastet, bitte gleich nochmal versuchen.' : e instanceof Anthropic.AuthenticationError ? 'ANTHROPIC_API_KEY ist ungültig.' : `KI-Fehler (${e.status ?? 'Verbindung'}).`;
    if (!res.headersSent) json(res, e.status && e.status < 500 && !(e instanceof Anthropic.APIError) ? e.status : 500, { error: msg });
  }
});

await loadState();
server.listen(PORT, () => console.log(`Einkaufsliste läuft auf Port ${PORT} (KI-Import: ${AI || 'aus'})`));
