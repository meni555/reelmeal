// Rezept als PDF: ein kleines, eigenständiges PDF (A4, Helvetica) ohne zusätzliche Bibliothek.
// Das Foto wird im Browser als JPEG eingebettet; Text in WinAnsi (ä ö ü ß € …).
import { LANG, t } from './i18n.js';

const PAGE_W = 595.28, PAGE_H = 841.89, MARGIN = 32;
const CONTENT_W = PAGE_W - MARGIN * 2;
const CONTENT_H = PAGE_H - MARGIN * 2;
const PHOTO_H = 158;
const INK = [0.14, 0.20, 0.16], MUTED = [0.28, 0.38, 0.33], RULE = [0.72, 0.77, 0.74];

const labels = {
  en: {
    servings: n => n === 1 ? '1 serving' : `${n} servings`,
    ingredients: n => n === 1 ? '1 ingredient' : `${n} ingredients`,
    steps: n => n === 1 ? '1 step' : `${n} steps`,
    ingredientHeading: 'Ingredients', method: 'Directions'
  },
  de: {
    servings: n => n === 1 ? '1 Portion' : `${n} Portionen`,
    ingredients: n => n === 1 ? '1 Zutat' : `${n} Zutaten`,
    steps: n => n === 1 ? '1 Schritt' : `${n} Schritte`,
    ingredientHeading: 'Zutaten', method: 'Zubereitung'
  }
};

// ---------- Zeichen für WinAnsi ----------
const WIN = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89,
  'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95,
  '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f
};
function sanitize(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const c = ch.codePointAt(0);
    if (ch === '\n' || ch === '\t') { out += ' '; continue; }
    if (c === 0xa0) { out += ' '; continue; }
    if (WIN[ch] != null) { out += String.fromCharCode(WIN[ch]); continue; }
    if (c <= 0xff && !(c >= 0x80 && c <= 0x9f)) { out += ch; continue; }
    if (c > 0xffff) continue; // Emoji & Co. passen nicht in die Standardschrift
    out += '?';
  }
  return out;
}
const literal = s => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const rgb = c => c.map(v => v.toFixed(2)).join(' ');

let measureCtx;
function textWidth(text, size, bold) {
  try {
    measureCtx ||= document.createElement('canvas').getContext('2d');
    measureCtx.font = `${bold ? '700' : '400'} ${size * 96 / 72}px Helvetica, Arial, sans-serif`;
    return measureCtx.measureText(text).width * 72 / 96;
  } catch {
    let w = 0;
    for (const ch of text) w += (/[ilI.,:;'|!]/.test(ch) ? .3 : /[mwMW]/.test(ch) ? .82 : .52) * size;
    return w;
  }
}

// Zeilenumbruch; sehr lange Wörter (Links) werden zeichenweise getrennt
function wrap(text, size, bold, maxW) {
  const out = [];
  for (const para of String(text).split(/\n/)) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    const flush = () => { if (line) { out.push(line); line = ''; } };
    for (let word of words) {
      while (textWidth(word, size, bold) > maxW) {
        let n = 1;
        while (n < word.length && textWidth(word.slice(0, n + 1), size, bold) <= maxW) n++;
        if (line) { flush(); continue; }
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      const test = line ? line + ' ' + word : word;
      if (textWidth(test, size, bold) <= maxW) line = test;
      else { flush(); line = word; }
    }
    flush();
  }
  return out;
}

// ---------- Seitenaufbau ----------
// Die Spalten laufen unabhängig voneinander; was unten nicht mehr passt, geht auf der nächsten Seite weiter.
function recipeLayout(data, photo, width) {
  const pageH = CONTENT_H * width / CONTENT_W;
  const pages = [[]];
  const locale = labels[LANG];
  const items = data.withIngredients ? data.items : [];
  const steps = data.withSteps ? data.steps : [];

  const lineHeight = size => size * 1.2 + 1.7;
  const linesOf = (text, w, size) => {
    const clean = sanitize(text);
    return clean.trim() ? wrap(clean, size, false, w) : [];
  };
  const heightOf = (text, w, size) => linesOf(text, w, size).length * lineHeight(size);
  const block = (at, text, x, w, size, { color = INK, spacing = 0, right = false } = {}) => {
    const lines = linesOf(text, w, size);
    lines.forEach((line, i) => {
      const left = right ? x + w - textWidth(line, size, false) : x;
      const baseline = -(at.y + size + i * lineHeight(size));
      pages[at.page].push(`BT ${rgb(color)} rg /F1 ${size} Tf ${spacing} Tc 1 0 0 1 ${left.toFixed(2)} ${baseline.toFixed(2)} Tm (${literal(line)}) Tj ET`);
    });
    return lines.length * lineHeight(size);
  };
  const rule = (at, x, w, color = RULE, weight = 0.6) => {
    pages[at.page].push(`${rgb(color)} RG ${weight} w ${x.toFixed(2)} ${(-at.y).toFixed(2)} m ${(x + w).toFixed(2)} ${(-at.y).toFixed(2)} l S`);
  };
  const ensure = (at, h) => {
    if (at.y + h <= pageH || at.y === 0) return;
    at.page++; at.y = 0;
    if (!pages[at.page]) pages.push([]);
  };
  const heading = (at, title, x, w) => {
    at.y += block(at, title.toUpperCase(), x, w, 9.5, { color: MUTED, spacing: 1 }) + 3;
    rule(at, x, w, MUTED);
    at.y += 5;
  };

  const at = { page: 0, y: 0 };
  rule(at, 0, width, INK, 1.5);
  at.y += 11;
  at.y += block(at, 'REELMEAL', 0, width, 8, { color: MUTED, spacing: 1.7 }) + 5;
  at.y += block(at, data.title || t('Rezept'), 0, width, 30) + 10;

  const facts = [
    data.servings > 0 ? locale.servings(data.servings) : data.scale > 0 && data.scale !== 1 ? `×${data.scale}` : '',
    items.length ? locale.ingredients(items.length) : '',
    steps.length ? locale.steps(steps.length) : ''
  ].filter(Boolean);
  if (facts.length) {
    rule(at, 0, width);
    at.y += 5;
    at.y += block(at, facts.join('   ·   '), 0, width, 10, { color: MUTED }) + 5;
  }
  rule(at, 0, width);
  at.y += 12;

  if (photo) {
    const height = width * PHOTO_H / CONTENT_W;
    pages[0].push(`q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} 0 ${(-(at.y + height)).toFixed(2)} cm /Im0 Do Q`);
    at.y += height + 14;
  }
  if (data.intro) at.y += block(at, data.intro, 0, width, 10.5, { color: MUTED }) + 12;

  const gap = 20;
  const ingredientWidth = items.length && steps.length ? (width - gap) * 0.4 : width;
  const left = { ...at }, right = { ...at };
  if (items.length) {
    ensure(left, 60);
    heading(left, locale.ingredientHeading, 0, ingredientWidth);
    for (const { name, note } of items) {
      const noteWidth = note ? ingredientWidth * 0.37 : 0;
      const nameWidth = ingredientWidth - noteWidth - (note ? 8 : 0);
      const height = Math.max(heightOf(name, nameWidth, 10), note ? heightOf(note, noteWidth, 9.5) : 0);
      ensure(left, height + 4);
      block(left, name, 0, nameWidth, 10);
      if (note) block(left, note, ingredientWidth - noteWidth, noteWidth, 9.5, { color: MUTED, right: true });
      left.y += height + 4;
      rule(left, 0, ingredientWidth);
      left.y += 5;
    }
  }
  if (steps.length) {
    const x = items.length ? ingredientWidth + gap : 0;
    const columnWidth = width - x;
    const indent = Math.max(24, textWidth(`${steps.length}.`, 10, false) + 6);
    ensure(right, 60);
    heading(right, locale.method, x, columnWidth);
    steps.forEach((step, index) => {
      const height = Math.max(lineHeight(10), heightOf(step, columnWidth - indent, 10.5));
      ensure(right, height);
      block(right, `${index + 1}.`, x, indent, 10, { color: MUTED });
      block(right, step, x + indent, columnWidth - indent, 10.5);
      right.y += height + 7;
    });
  }

  const end = left.page > right.page || (left.page === right.page && left.y > right.y) ? left : right;
  if (data.withSource && data.source) {
    end.y += 9;
    ensure(end, 24 + heightOf(data.source, width, 9.5));
    heading(end, t('Quelle'), 0, width);
    block(end, data.source, 0, width, 9.5, { color: MUTED });
  }
  return pages;
}

// ---------- Foto ----------
async function loadPhoto(src) {
  if (!src) return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Foto'));
      img.src = src;
    });
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return null;
    const target = CONTENT_W / PHOTO_H;
    let sw = iw, sh = iw / target;
    if (sh > ih) { sh = ih; sw = ih * target; }
    const cw = Math.max(1, Math.min(1000, Math.round(sw))), ch = Math.max(1, Math.round(cw / target));
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, cw, ch);
    const b64 = c.toDataURL('image/jpeg', 0.82).split(',')[1];
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { bytes, width: cw, height: ch };
  } catch { return null; }
}

// ---------- PDF schreiben ----------
export function buildPdf({ pages, photo = null, title = 'Rezept' }) {
  const objs = [];
  const add = o => (objs.push(o), objs.length);
  const catalogId = add(null), pagesId = add(null), infoId = add(null);
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const boldId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const imageId = photo ? add(null) : null;
  const pageIds = [];
  pages.forEach((ops, i) => {
    const pageId = objs.length + 1;
    const contentId = pageId + 1;
    pageIds.push(pageId);
    const content = ops.filter(Boolean).join('\n');
    objs.push(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldId} 0 R >>${photo ? ` /XObject << /Im0 ${imageId} 0 R >>` : ''} >> /Contents ${contentId} 0 R >>`);
    objs.push({ stream: content });
  });
  objs[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objs[infoId - 1] = `<< /Title (${literal(sanitize(title))}) /Producer (ReelMeal) >>`;
  if (photo) {
    objs[imageId - 1] = {
      stream: photo.bytes,
      dict: `<< /Type /XObject /Subtype /Image /Width ${photo.width} /Height ${photo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${photo.bytes.length} >>`
    };
  }

  const chunks = [];
  let length = 0;
  const push = part => {
    const b = typeof part === 'string' ? Uint8Array.from(part, ch => ch.charCodeAt(0) & 0xff) : part;
    chunks.push(b); length += b.length;
  };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [];
  objs.forEach((obj, i) => {
    offsets[i + 1] = length;
    push(`${i + 1} 0 obj\n`);
    if (obj && obj.stream !== undefined && typeof obj.stream !== 'string') {
      push(`${obj.dict}\nstream\n`); push(obj.stream); push('\nendstream');
    } else if (obj && obj.stream !== undefined) {
      const content = obj.stream;
      push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    } else push(obj);
    push('\nendobj\n');
  });
  const xref = length;
  let table = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

function fileName(title) {
  const s = String(title || '').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return (s || 'rezept') + '.pdf';
}

export async function recipePdf(data) {
  const photo = data.withPhoto === false ? null : await loadPhoto(data.image);
  // Möglichst eine Seite: die Schrift schrumpft dafür höchstens auf 80 % (gut 8 pt). Reicht das nicht, volle Größe auf mehreren Seiten.
  let zoom = 1, layout = recipeLayout(data, photo, CONTENT_W);
  for (let z = 0.98; layout.length > 1 && z > 0.79; z -= 0.02) {
    const smaller = recipeLayout(data, photo, CONTENT_W / z);
    if (smaller.length === 1) { layout = smaller; zoom = z; }
  }
  const pages = layout.map((ops, i) => [
    `q ${zoom.toFixed(4)} 0 0 ${zoom.toFixed(4)} ${MARGIN} ${(PAGE_H - MARGIN).toFixed(2)} cm`, ...ops, 'Q',
    layout.length > 1 ? `BT ${rgb(MUTED)} rg /F1 8 Tf 1 0 0 1 ${MARGIN} 16 Tm (${i + 1} / ${layout.length}) Tj ET` : ''
  ]);
  return {
    blob: buildPdf({ pages, photo, title: data.title || t('Rezept') }),
    name: fileName(data.title)
  };
}
