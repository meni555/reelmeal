// Gesprochene Einkaufsliste ("zwei Liter Milch, 500 Gramm Hack und Spülmittel") in Artikel zerlegen.
// Regelbasiert – wird ohne KI genutzt und wenn die KI nicht antwortet.
import { keywordGroup, nameKey } from './groups.js';

const NUM = {
  ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, eins: 1, einmal: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6,
  sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, fünfzehn: 15, zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50,
  hundert: 100, tausend: 1000, halb: .5, halbe: .5, halben: .5, halbes: .5, halber: .5, anderthalb: 1.5, eineinhalb: 1.5,
  // Englisch (Oberfläche auf Englisch)
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, half: .5
};
const SMALL = { ein: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9 };
function wordNumber(w) {
  w = w.toLowerCase();
  if (w in NUM) return NUM[w];
  // "zweihundert", "zweihundertfünfzig", "fünfhundert"
  const m = /^(ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)?hundert(und)?([a-zäöüß]+)?$/.exec(w);
  if (m) {
    const rest = m[3] ? NUM[m[3]] : 0;
    if (m[3] && rest == null) return null;
    return (m[1] ? SMALL[m[1]] : 1) * 100 + (rest || 0);
  }
  return null;
}

// gesprochene Einheit → Schreibweise in der Notiz
const UNITS = [
  [/^(liter|litre|liters|litres|l)$/i, 'l'], [/^(kilo|kilos|kilogramm|kilogram|kilograms|kg)$/i, 'kg'], [/^(gramm|gram|grams|g)$/i, 'g'], [/^(milliliter|millilitre|ml)$/i, 'ml'],
  [/^(packung|packungen|päckchen|pack|packs|pck)$/i, 'Packung'], [/^(flasche|flaschen)$/i, 'Flasche'], [/^(dose|dosen)$/i, 'Dose'],
  [/^becher$/i, 'Becher'], [/^(stück|stk)$/i, 'Stück'], [/^bund$/i, 'Bund'], [/^(glas|gläser)$/i, 'Glas'],
  [/^(beutel|tüte|tüten)$/i, 'Beutel'], [/^(kasten|kisten?)$/i, 'Kasten'], [/^(netz|netze)$/i, 'Netz'], [/^(rolle|rollen)$/i, 'Rolle'],
  [/^(tafel|tafeln)$/i, 'Tafel'], [/^(schale|schalen)$/i, 'Schale']
];
const PLURAL = { Packung: 'Packungen', Flasche: 'Flaschen', Dose: 'Dosen', Glas: 'Gläser', Tafel: 'Tafeln', Schale: 'Schalen', Rolle: 'Rollen', Netz: 'Netze' };

const FILLER_START = /^(?:(?:also|ähm?|äh|okay|ok|bitte|ich brauche|wir brauchen|brauchen wir|ich hätte gern|kauf(?:e|en)?|hol(?:e|en)?|wir müssen|noch|auch|mal|außerdem|dann|und|oder|etwas|ein bisschen|bisschen|der|die|das|den|von|an|eventuell|vielleicht|so|irgendwie)\s+)+/i;
const FILLER_END = /\s+(?:das war'?s|das wäre? alles|fertig|bitte|kaufen|holen|mitbringen|besorgen|mitnehmen|noch|auch|mal)$/i;

function fmtAmount(n) {
  const whole = Math.floor(n), frac = n - whole;
  const f = Math.abs(frac - .5) < .01 ? '½' : Math.abs(frac - .25) < .01 ? '¼' : Math.abs(frac - .75) < .01 ? '¾' : '';
  if (f) return (whole ? whole + ' ' : '') + f;
  return String(Math.round(n * 100) / 100).replace('.', ',');
}
function fmtNote(amount, unit) {
  if (amount == null) return unit ? `1 ${unit}` : '';
  if (!unit) return fmtAmount(amount);
  if (/^(l|kg|g|ml)$/.test(unit)) return `${fmtAmount(amount)} ${unit}`;
  return `${fmtAmount(amount)} ${amount > 1 && PLURAL[unit] ? PLURAL[unit] : unit}`;
}

function readNumber(tok) {
  if (!tok) return null;
  const t = tok.replace(',', '.');
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  if (/^\d+\/\d+$/.test(t)) { const [a, b] = t.split('/'); return a / b; }
  if (t === '½') return .5;
  if (/^\d+x$/i.test(t)) return Number(t.slice(0, -1)); // "3x"
  const times = /^(\d+|[a-zäöüß]+)mal$/i.exec(t); // "zweimal", "3mal"
  if (times) return /^\d+$/.test(times[1]) ? Number(times[1]) : wordNumber(times[1]);
  return wordNumber(tok);
}
const isNum = w => readNumber(w) != null;
const unitOf = tok => tok && UNITS.find(([re]) => re.test(tok))?.[1];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const CORRECTION_START = /^(?:(?:nein|nee|doch|lieber|ach|quatsch|sorry|ich meine)\b[\s,]*)+/i;
const CORRECTION_END = /\s(?:nein|nee|quatsch|doch nicht|ach nee)$/i;

// Rückgabe: { name, amount, unit } – name leer, wenn nur eine Menge gesagt wurde ("zehn", "500 Gramm")
function parsePart(part) {
  let s = (part + ' ').replace(FILLER_START, '').trim().replace(FILLER_END, '').replace(/[.!?]+$/, '').trim();
  if (!s) return null;
  let words = s.split(/\s+/), amount = null, unit = '';
  // nur Menge?
  if (words.length <= 3 && words.every(w => isNum(w) || unitOf(w) || /^(x|mal|halbe[snr]?)$/i.test(w)) && isNum(words[0])) {
    let a = readNumber(words[0]);
    if (words[1] && /^halbe[snr]?$/i.test(words[1])) a *= .5;
    return { name: '', amount: a, unit: unitOf(words[words.length - 1]) || '' };
  }
  // vorne: "zwei Liter Milch", "500 g Hack", "ein halbes Kilo Mehl", "2 x Butter"
  let a = readNumber(words[0]);
  if (a != null && words.length > 1) {
    words.shift();
    if (/^(halbe[snr]?|halb)$/i.test(words[0]) && words.length > 1) { a *= .5; words.shift(); }
    if (/^(x|mal)$/i.test(words[0]) && words.length > 1) words.shift();
    amount = a;
    const u = unitOf(words[0]);
    if (u && words.length > 1) { unit = u; words.shift(); }
  } else if (words.length > 1) {
    // hinten: "Milch zwei Liter", "Eier zehn"
    const last = words.length - 1;
    const u = unitOf(words[last]);
    const n = readNumber(words[u ? last - 1 : last]);
    if (n != null && words.length > (u ? 2 : 1)) { amount = n; unit = u || ''; words = words.slice(0, u ? last - 1 : last); }
  }
  // "Kasten Wasser", "Packung Nudeln" (ohne Zahl = eins)
  if (amount == null && words.length > 1 && unitOf(words[0])) { amount = 1; unit = unitOf(words.shift()); }
  if (words[0] && /^(von|an|mit|of)$/i.test(words[0]) && words.length > 1) words.shift();
  const name = words.join(' ').trim();
  if (!name || /^(das wars?|das war's|fertig|ende|nichts)$/i.test(name)) return null;
  return { name: cap(name), amount, unit };
}
const noteOf = it => {
  const unit = it.unit === 'Stück' ? '' : it.unit;
  return it.amount == null || (it.amount === 1 && !unit) ? '' : fmtNote(it.amount, unit);
};

// "Milch 500 Gramm Hack" → vor jeder neuen Zahl trennen (Spracherkennung setzt oft keine Satzzeichen)
function splitOnNumbers(text) {
  const segs = [[]];
  text.split(/\s+/).filter(Boolean).forEach(w => {
    const cur = segs[segs.length - 1];
    const prev = cur[cur.length - 1];
    if (cur.length && isNum(w) && !isNum(prev) && !/^(x|mal)$/i.test(prev)) segs.push([w]); else cur.push(w);
  });
  return segs.map(s => s.join(' '));
}

// "Milch Brot Butter" → drei Artikel, wenn jedes Wort für sich ein bekannter Artikel ist
function splitKnownWords(name, history) {
  const words = name.split(/\s+/);
  if (words.length < 2 || history?.[nameKey(name)]) return [name];
  const known = w => w.length > 2 && (history?.[nameKey(w)] || keywordGroup(w, 'lebensmittel') || keywordGroup(w, 'haushalt'));
  return words.every(known) ? words.map(cap) : [name];
}

export function parseSpoken(text, history) {
  const segments = [];
  for (const part of String(text || '').split(/\s*(?:[,;.!?\n]|\bund\b|\bsowie\b|\bdann\b|\baußerdem\b|\bplus\b|\bnoch\b|\band\b)\s*/i)) {
    const corrected = CORRECTION_START.test(part.trim());
    const subs = splitOnNumbers(part.trim().replace(CORRECTION_START, ''));
    subs.forEach((sub, i) => segments.push({ text: sub, corrected: corrected && i === 0 }));
  }
  const items = [];
  let pending = null; // Menge ohne Artikel – gehört zum vorigen oder nächsten Artikel
  segments.forEach((seg, i) => {
    if (CORRECTION_END.test(seg.text)) return; // "drei nein vier Zwiebeln" → "drei nein" verwerfen
    if (seg.corrected && items.length && !pending) items.pop(); // "Milch, nein Sahne" → Milch ersetzen
    if (seg.corrected) pending = null;
    const p = parsePart(seg.text);
    if (!p) return;
    if (!p.name) {
      const prev = items[items.length - 1];
      const next = segments[i + 1];
      if (prev && prev.amount == null && !(next && CORRECTION_START.test(next.text))) { prev.amount = p.amount; prev.unit = p.unit; }
      else pending = p;
      return;
    }
    if (pending && p.amount == null) { p.amount = pending.amount; p.unit = pending.unit; }
    pending = null;
    // Menge gilt für das erste Wort, z. B. "500 g Hackfleisch Spülmittel"
    splitKnownWords(p.name, history).forEach((n, k) => items.push(k ? { name: n, amount: null, unit: '' } : { ...p, name: n }));
  });
  const out = new Map();
  for (const it of items) if (!out.has(nameKey(it.name))) out.set(nameKey(it.name), { name: it.name, note: noteOf(it) });
  return [...out.values()];
}

// Getippte Eingabe ("2 l Milch, Butter; 500 g Hack"): nur an Komma/Semikolon/Zeilenumbruch trennen,
// sonst wie gesprochen zerlegen. Ohne erkennbare Menge bleibt der Text unverändert der Name.
export function parseTyped(text) {
  const out = new Map();
  for (const part of String(text || '').split(/(?<!\d),|,(?!\d)|[;\n]+/)) { // "1,5 l" nicht trennen
    const raw = part.trim();
    if (!raw) continue;
    const p = parsePart(raw);
    const it = p && p.name ? { name: p.name, note: noteOf(p) } : { name: cap(raw), note: '' };
    if (!out.has(nameKey(it.name))) out.set(nameKey(it.name), it);
  }
  return [...out.values()];
}

// Lebensmittel oder Haushalt? Verlauf zuerst, dann Stichworte (Haushalt-Stichworte sind spezifischer, z. B. "Zahnpasta")
export function guessTab(name, history, fallback) {
  const h = history && history[nameKey(name)];
  if (h && (h.tab === 'lebensmittel' || h.tab === 'haushalt')) return h.tab;
  if (keywordGroup(name, 'haushalt') && !/cr[eè]me fra|eiscreme/i.test(name)) return 'haushalt';
  if (keywordGroup(name, 'lebensmittel')) return 'lebensmittel';
  return fallback === 'haushalt' ? 'haushalt' : 'lebensmittel';
}
