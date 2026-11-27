// Mengenangaben verstehen, zusammenrechnen und skalieren.
// Notiz-Aufbau: "<Mengen> · <Rezept1>, <Rezept2>"  z. B. "500 g + 1 Dose · Linsen-Dal, Curry"

const UNITS = [
  // [Muster, Schlüssel, Basis, Faktor, Einzahl, Mehrzahl, aufrunden beim Skalieren]
  [/^(kg|kilo(gramm)?)$/i, 'g', 'g', 1000],
  [/^(g|gr|gramm)$/i, 'g', 'g', 1],
  [/^(l|liter)$/i, 'ml', 'ml', 1000],
  [/^(ml|milliliter)$/i, 'ml', 'ml', 1],
  [/^cl$/i, 'ml', 'ml', 10],
  [/^dl$/i, 'ml', 'ml', 100],
  [/^(el|essl(öffel)?)$/i, 'EL', null, 1, 'EL', 'EL'],
  [/^(tl|teel(öffel)?)$/i, 'TL', null, 1, 'TL', 'TL'],
  [/^(stück|stk)$/i, 'Stück', null, 1, 'Stück', 'Stück', true],
  [/^dosen?$/i, 'Dose', null, 1, 'Dose', 'Dosen', true],
  [/^bund$/i, 'Bund', null, 1, 'Bund', 'Bund', true],
  [/^zehen?$|^zehe\(n\)$/i, 'Zehe', null, 1, 'Zehe', 'Zehen', true],
  [/^(packung(en)?|pck|pkg|päckchen)$/i, 'Packung', null, 1, 'Packung', 'Packungen', true],
  [/^becher$/i, 'Becher', null, 1, 'Becher', 'Becher', true],
  [/^(glas|gläser)$/i, 'Glas', null, 1, 'Glas', 'Gläser', true],
  [/^flaschen?$/i, 'Flasche', null, 1, 'Flasche', 'Flaschen', true],
  [/^(prisen?)$/i, 'Prise', null, 1, 'Prise', 'Prisen'],
  [/^scheiben?$|^scheibe\(n\)$/i, 'Scheibe', null, 1, 'Scheibe', 'Scheiben', true],
  [/^tassen?$/i, 'Tasse', null, 1, 'Tasse', 'Tassen'],
  [/^msp$/i, 'Msp', null, 1, 'Msp', 'Msp'],
  [/^handvoll$/i, 'Handvoll', null, 1, 'Handvoll', 'Handvoll'],
  [/^knollen?$/i, 'Knolle', null, 1, 'Knolle', 'Knollen', true],
  [/^köpfe?$|^kopf$/i, 'Kopf', null, 1, 'Kopf', 'Köpfe', true]
];
const UNIT_INFO = {};
for (const [, key, base, , one, many, ceil] of UNITS) UNIT_INFO[key] ||= { base, one: one || key, many: many || key, ceil: !!ceil };

const FRAC = { '½': .5, '¼': .25, '¾': .75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': .125 };

function parseNumber(s) {
  s = s.trim();
  if (!s) return null;
  let total = 0, any = false;
  // "1 ½", "1½", "½"
  s = s.replace(/[½¼¾⅓⅔⅛]/g, m => { total += FRAC[m]; any = true; return ' '; }).trim();
  if (!s) return any ? total : null;
  // Bereich "2-3" → obere Grenze (lieber etwas mehr kaufen)
  const range = /^(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)$/.exec(s);
  if (range) return total + Number(range[2].replace(',', '.'));
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) return total + Number(frac[1]) / Number(frac[2]);
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return total + Number(s.replace(',', '.'));
  return null;
}

const TERM_RE = /^(?:ca\.?\s*)?([\d½¼¾⅓⅔⅛][\d½¼¾⅓⅔⅛.,/\s–-]*)\s*([A-Za-zÄÖÜäöüß()]+\.?)?(?:\s+(.*))?$/;
function parseTerm(text) {
  const m = TERM_RE.exec(text.trim());
  if (!m) return null;
  const amount = parseNumber(m[1]);
  if (amount == null) return null;
  let unit = '', rest = m[3] || '';
  if (m[2]) {
    const word = m[2].replace(/\.$/, '');
    const u = UNITS.find(([re]) => re.test(word));
    if (u) unit = u[1];
    else rest = (m[2] + (rest ? ' ' + rest : '')).trim();
  }
  if (rest) return null; // "2 große Zwiebeln" o. ä. – nicht sicher rechenbar
  const info = UNIT_INFO[unit];
  const factor = unit ? UNITS.find(([re]) => re.test(m[2].replace(/\.$/, '')))[3] : 1;
  return { amount: amount * factor, unit: info?.base || unit };
}

export function parseNote(note) {
  note = String(note || '');
  const only = /^für (.+)$/.exec(note); // nur Rezept-Herkunft, keine Menge
  if (only && !note.includes(' · ')) return { terms: [], others: [], labels: only[1].split(',').map(s => s.trim()).filter(Boolean) };
  const [qtyPart = '', ...labelParts] = note.split(' · ');
  const labels = labelParts.join(' · ').split(',').map(s => s.trim()).filter(Boolean);
  const terms = [], others = [];
  for (const t of qtyPart.split(' + ').map(s => s.trim()).filter(Boolean)) {
    const p = parseTerm(t);
    if (p) terms.push(p); else others.push(t);
  }
  return { terms, others, labels };
}

function round(n) {
  for (const [f, s] of [[.25, '¼'], [.5, '½'], [.75, '¾'], [1 / 3, '⅓'], [2 / 3, '⅔']]) {
    const whole = Math.floor(n);
    if (Math.abs(n - whole - f) < 0.02) return (whole ? whole + ' ' : '') + s;
  }
  return String(Math.round(n * 10) / 10).replace('.', ',');
}

function fmtTerm({ amount, unit }) {
  if (unit === 'g') return amount >= 1000 ? `${round(amount / 1000)} kg` : `${Math.round(amount)} g`;
  if (unit === 'ml') return amount >= 1000 ? `${round(amount / 1000)} l` : `${Math.round(amount)} ml`;
  if (!unit) return round(amount);
  const info = UNIT_INFO[unit];
  return `${round(amount)} ${amount > 1 ? info.many : info.one}`;
}

export function formatNote({ terms, others, labels }) {
  const qty = [...terms.map(fmtTerm), ...others].join(' + ');
  if (!qty && labels.length) return `für ${labels.join(', ')}`;
  return [qty, labels.join(', ')].filter(Boolean).join(' · ');
}

// Mengen gleicher Einheit addieren, alles andere sammeln
export function mergeParsed(list) {
  const sums = new Map(), others = [], labels = [];
  for (const p of list) {
    for (const t of p.terms) sums.set(t.unit, (sums.get(t.unit) || 0) + t.amount);
    for (const o of p.others) if (!others.includes(o)) others.push(o);
    for (const l of p.labels) if (!labels.includes(l)) labels.push(l);
  }
  return { terms: [...sums].map(([unit, amount]) => ({ unit, amount })), others, labels };
}

export function mergeNotes(...notes) {
  return formatNote(mergeParsed(notes.filter(n => n != null && n !== '').map(parseNote)));
}

// Für andere Portionenzahl umrechnen; Stückartiges wird aufgerundet
export function scaleNote(note, factor) {
  if (!factor || factor === 1) return note;
  const p = parseNote(note);
  p.terms = p.terms.map(t => {
    let amount = t.amount * factor;
    if (!t.unit || UNIT_INFO[t.unit]?.ceil) amount = Math.ceil(amount - 0.05);
    return { ...t, amount };
  });
  return formatNote(p);
}

export function addLabel(note, label) {
  if (!label) return note;
  const p = parseNote(note);
  if (!p.labels.includes(label)) p.labels.push(label);
  return formatNote(p);
}
