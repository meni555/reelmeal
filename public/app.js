// Einkaufsliste – App. Änderungen laufen als "Ops" durch denselben Reducer wie auf dem Server:
// sofort lokal angewendet, in einer Warteschlange gespeichert und gesendet, sobald Verbindung besteht.
import { GROUPS, classify, nameKey, orderedGroups, learnedOrder } from './shared/groups.js';
import { applyOp, normalize } from './shared/ops.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>';
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const store = {
  get(k, d) { try { const v = localStorage.getItem('einkauf-' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('einkauf-' + k, JSON.stringify(v)); } catch {} }
};
const vibrate = () => { try { navigator.vibrate && navigator.vibrate(10); } catch {} };

// ---------- Zustand ----------
let server = normalize(store.get('state', {}));      // letzter bestätigter Serverstand
let queue = store.get('queue', []);                  // noch nicht bestätigte Änderungen
let state = server;                                   // Ansicht = Server + Warteschlange
let ai = false;
let tab = store.get('tab', 'lebensmittel');
if (!['lebensmittel', 'haushalt', 'plan'].includes(tab)) tab = 'lebensmittel';
let market = store.get('market', '');
let weekOffset = 0;
const device = (() => {
  let d = store.get('device', '');
  if (!/^[\w-]{8,64}$/.test(d)) { d = rid() + rid().slice(0, 8); store.set('device', d); }
  return d;
})();

function recompute() {
  const s = structuredClone(server);
  for (const op of queue) applyOp(s, op, { now: Date.now(), newId: rid });
  state = s;
  render();
}

function commit(op) {
  op.opId = rid();
  op.device = device;
  queue.push(op);
  store.set('queue', queue);
  recompute();
  flush();
}

let flushing = false, retryTimer = null;
async function flush() {
  if (flushing) return;
  flushing = true;
  clearTimeout(retryTimer);
  try {
    while (queue.length) {
      let res;
      try {
        res = await fetch('/api/op', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(queue[0]) });
      } catch {
        retryTimer = setTimeout(flush, 5000); // offline – später nochmal
        break;
      }
      if (res.status >= 500) { retryTimer = setTimeout(flush, 5000); break; }
      queue.shift();                       // erledigt (oder vom Server abgelehnt)
      store.set('queue', queue);
    }
  } finally {
    flushing = false;
    updateDot();
  }
}
addEventListener('online', flush);

function setServer(s) {
  if (s.version < server.version) return;
  const { groups, ai: a, mealie: m, ...rest } = s;
  server = normalize(rest);
  store.set('state', server);
  recompute();
}

// ---------- Live-Verbindung ----------
let es, connected = false;
function updateDot() {
  const dot = $('#dot');
  if (queue.length) { dot.className = 'dot wait'; dot.title = `${queue.length} Änderung(en) warten auf Verbindung`; }
  else if (connected) { dot.className = 'dot on'; dot.title = 'Synchronisiert'; }
  else { dot.className = 'dot off'; dot.title = 'Keine Verbindung – Änderungen werden gespeichert und später gesendet'; }
}
function connect() {
  es = new EventSource('/api/events');
  es.onopen = () => { connected = true; updateDot(); flush(); };
  es.onmessage = e => setServer(JSON.parse(e.data));
  es.onerror = () => { connected = false; updateDot(); };
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!es || es.readyState === 2) connect();
  flush();
  if (document.body.classList.contains('shopping')) keepAwake(true);
});

// ---------- Rückgängig-Hinweis ----------
let toastTimer = null, toastUndo = null;
function toast(text, undo) {
  $('#toastText').textContent = text;
  $('#toastUndo').hidden = !undo;
  toastUndo = undo || null;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; toastUndo = null; }, undo ? 6000 : 3000);
}
$('#toastUndo').addEventListener('click', () => {
  const u = toastUndo;
  $('#toast').hidden = true; toastUndo = null;
  if (u) u();
});
const snapshotItems = pred => state.items.map((it, index) => ({ ...it, index })).filter(pred);

// ---------- Darstellung ----------
const currentMarket = () => state.markets.find(m => m.id === market) || null;
function render() {
  let total = 0, done = 0;
  for (const t of ['lebensmittel', 'haushalt']) {
    const its = state.items.filter(i => i.tab === t), c = its.filter(i => i.checked).length;
    total += its.length; done += c;
    $(`[data-count="${t}"]`).textContent = `${c}/${its.length}`;
  }
  $('#progress').textContent = `${done}/${total}`;
  const planned = Object.keys(state.plan).filter(d => d >= isoDate(new Date())).length;
  $('#planCount').textContent = planned ? `${planned} geplant` : '';
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('#listView').hidden = tab === 'plan';
  $('#planView').hidden = tab !== 'plan';
  updateDot();
  if (tab === 'plan') renderPlan(); else renderList();
}

function renderMarkets() {
  if (market && !state.markets.some(m => m.id === market)) market = '';
  $('#markets').innerHTML = state.markets.map(m =>
    `<button role="radio" aria-checked="${m.id === market}" class="${m.id === market ? 'on' : ''}" data-market="${esc(m.id)}">${esc(m.name)}</button>`
  ).join('') + `<button role="radio" aria-checked="${!market}" class="${market ? '' : 'on'}" data-market="">Standard</button>`;
}

function renderList() {
  renderMarkets();
  const shopping = document.body.classList.contains('shopping');
  const items = state.items.filter(i => i.tab === tab);
  let html = '';
  if (!items.length) html = '<p class="empty">Noch nichts auf der Liste.</p>';
  else if (items.every(i => i.checked)) html = `<p class="done-msg">✅ ${tab === 'haushalt' ? 'Haushalt' : 'Lebensmittel'} erledigt!</p>`;
  let groups = orderedGroups(tab, currentMarket()).map(g => ({ g, items: items.filter(i => i.group === g) })).filter(x => x.items.length);
  if (shopping) {
    // im Markt: Offenes zuerst, fertige Abteilungen nach unten
    groups.forEach(x => x.items.sort((a, b) => a.checked - b.checked));
    groups = [...groups.filter(x => x.items.some(i => !i.checked)), ...groups.filter(x => x.items.every(i => i.checked))];
  }
  for (const { g, items: gi } of groups) {
    const open = gi.filter(i => !i.checked).length;
    html += `<div class="group${shopping && !open ? ' done' : ''}"><h2>${esc(g)}${shopping ? `<small>${open ? open + ' offen' : '✓'}</small>` : ''}</h2>`;
    for (const i of gi) {
      html += `<div class="row"><label class="item" data-item="${i.id}"><input type="checkbox" data-id="${i.id}"${i.checked ? ' checked' : ''}><span class="box">${CHECK}</span>` +
        `<span class="txt">${esc(i.name)}${i.note ? `<small>${esc(i.note)}</small>` : ''}</span></label>` +
        `<button class="del" data-del="${i.id}" aria-label="${esc(i.name)} löschen">✕</button></div>`;
    }
    html += '</div>';
  }
  $('#list').innerHTML = html;

  const sel = $('#addForm select'), prev = sel.value;
  sel.innerHTML = GROUPS[tab].map(g => `<option>${esc(g)}</option>`).join('');
  if (GROUPS[tab].includes(prev)) sel.value = prev;
  renderSuggestions();
  const checked = state.items.filter(i => i.checked).length;
  $('#finishShop').textContent = checked ? `✓ Einkauf abschließen (${checked} erledigt)` : '✓ Einkauf beenden';
}

$$('.tabs button').forEach(b => b.addEventListener('click', () => {
  tab = b.dataset.tab; store.set('tab', tab); render(); scrollTo({ top: 0 });
}));
$('#markets').addEventListener('click', e => {
  const b = e.target.closest('[data-market]'); if (!b) return;
  market = b.dataset.market; store.set('market', market); renderList();
});

// Abhaken / Bearbeiten / Löschen
$('#list').addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del) {
    const gone = snapshotItems(i => i.id === del.dataset.del);
    commit({ type: 'delete', id: del.dataset.del });
    toast(`„${gone[0]?.name}“ gelöscht`, () => commit({ type: 'restore', items: gone }));
    return;
  }
  const label = e.target.closest('label.item');
  if (label && document.body.classList.contains('editing')) { e.preventDefault(); openEdit(label.dataset.item); }
});
$('#list').addEventListener('change', e => {
  const id = e.target.dataset.id; if (!id) return;
  vibrate();
  commit({ type: 'toggle', id, checked: e.target.checked, market: market || undefined });
});

$('#toggleEdit').addEventListener('click', function () {
  const on = document.body.classList.toggle('editing');
  this.classList.toggle('on', on);
  this.innerHTML = on ? '✓ Fertig' : '<span class="ico">✏️ </span>Ändern';
  $('#editHint').hidden = !on;
});

// ---------- Einkaufsmodus ----------
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch {}
}
function setShopping(on) {
  document.body.classList.toggle('shopping', on);
  $('#toggleShop').classList.toggle('on', on);
  $('#toggleShop').innerHTML = on ? '<span class="ico">🛒 </span>Im Markt' : '<span class="ico">🛒 </span>Einkaufen';
  $('#shopBar').hidden = !on;
  store.set('shopping', on);
  keepAwake(on);
  renderList();
}
$('#toggleShop').addEventListener('click', () => {
  const on = !document.body.classList.contains('shopping');
  setShopping(on);
  if (on && !market && state.markets.length) toast('Tipp: oben den Markt wählen – die Liste sortiert sich nach dem Laufweg.');
});
function removeChecked(label) {
  const gone = snapshotItems(i => i.checked);
  if (!gone.length) return false;
  commit({ type: 'removeChecked' });
  toast(`${gone.length} ${label}`, () => commit({ type: 'restore', items: gone }));
  return true;
}
$('#finishShop').addEventListener('click', () => {
  removeChecked('erledigte Artikel entfernt');
  setShopping(false);
});
$('#removeChecked').addEventListener('click', () => { if (!removeChecked('erledigte Artikel gelöscht')) toast('Nichts abgehakt.'); });
$('#reset').addEventListener('click', () => {
  const ids = state.items.filter(i => i.checked).map(i => i.id);
  if (!ids.length) return toast('Nichts abgehakt.');
  commit({ type: 'uncheckAll' });
  toast(`${ids.length} Häkchen entfernt`, () => commit({ type: 'setChecked', ids, checked: true }));
});

// ---------- Hinzufügen + Vorschläge ----------
const addForm = $('#addForm'), groupSel = addForm.group;
let groupTouched = false;
groupSel.addEventListener('change', () => { groupTouched = true; });
addForm.name.addEventListener('input', () => {
  const g = classify(addForm.name.value, state.history, tab);
  if (g && !groupTouched) groupSel.value = g;
  renderSuggestions();
});
addForm.addEventListener('submit', e => {
  e.preventDefault();
  const name = addForm.name.value.trim();
  if (!name) return;
  addItem(name, addForm.note.value.trim(), groupSel.value);
  addForm.name.value = ''; addForm.note.value = ''; groupTouched = false;
  addForm.name.focus();
  renderSuggestions();
});
function addItem(name, note, group, t = tab) {
  name = state.history[nameKey(name)]?.name || name;
  const merged = state.items.find(i => !i.checked && i.tab === t && nameKey(i.name) === nameKey(name));
  const id = rid();
  commit({ type: 'add', items: [{ id, name, note, tab: t, group }] });
  if (merged) toast(`„${merged.name}“ stand schon drauf – Menge ergänzt`);
  else toast(`„${name}“ hinzugefügt`, () => commit({ type: 'delete', id }));
}
function renderSuggestions() {
  const q = nameKey(addForm.name.value);
  const open = new Set(state.items.filter(i => !i.checked).map(i => nameKey(i.name)));
  const hist = Object.entries(state.history).filter(([k, h]) => h.tab === tab && !open.has(k));
  let list;
  if (q) list = hist.filter(([k]) => k.includes(q) && k !== q).sort((a, b) => (b[0].startsWith(q) - a[0].startsWith(q)) || b[1].count - a[1].count).slice(0, 6);
  else list = hist.sort((a, b) => b[1].count - a[1].count || (b[1].last || 0) - (a[1].last || 0)).slice(0, 8);
  $('#sugg').innerHTML = list.length
    ? `<span class="lbl">${q ? 'Vorschläge' : 'Häufig gekauft – antippen zum Hinzufügen'}</span>` +
      list.map(([k, h]) => `<button class="chip" type="button" data-sugg="${esc(k)}">＋ ${esc(h.name)}</button>`).join('')
    : '';
}
$('#sugg').addEventListener('click', e => {
  const b = e.target.closest('[data-sugg]'); if (!b) return;
  const h = state.history[b.dataset.sugg]; if (!h) return;
  addItem(h.name, addForm.note.value.trim(), h.group, h.tab);
  addForm.name.value = ''; addForm.note.value = ''; groupTouched = false;
  renderSuggestions();
});

// ---------- Dialoge allgemein ----------
$$('dialog').forEach(d => {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});

// ---------- Artikel bearbeiten ----------
const editDlg = $('#editDlg'), editForm = $('#editForm');
let editId = null;
function fillGroupSelect(sel, t, value) {
  sel.innerHTML = GROUPS[t].map(g => `<option>${esc(g)}</option>`).join('');
  sel.value = GROUPS[t].includes(value) ? value : 'Sonstiges';
}
function openEdit(id) {
  const it = state.items.find(i => i.id === id); if (!it) return;
  editId = id;
  editForm.name.value = it.name; editForm.note.value = it.note; editForm.tab.value = it.tab;
  fillGroupSelect(editForm.group, it.tab, it.group);
  editDlg.showModal();
}
editForm.tab.addEventListener('change', () => fillGroupSelect(editForm.group, editForm.tab.value, classify(editForm.name.value, state.history, editForm.tab.value)));
$('#editSave').addEventListener('click', () => {
  const name = editForm.name.value.trim();
  if (!name) return editForm.name.focus();
  commit({ type: 'edit', id: editId, name, note: editForm.note.value.trim(), tab: editForm.tab.value, group: editForm.group.value });
  editDlg.close();
});
$('#editDelete').addEventListener('click', () => {
  const gone = snapshotItems(i => i.id === editId);
  commit({ type: 'delete', id: editId });
  editDlg.close();
  toast(`„${gone[0]?.name}“ gelöscht`, () => commit({ type: 'restore', items: gone }));
});

// ---------- Teilen ----------
$('#shareBtn').addEventListener('click', async () => {
  const lines = ['🛒 Einkaufsliste'];
  for (const t of ['lebensmittel', 'haushalt']) {
    for (const g of orderedGroups(t, currentMarket())) {
      const its = state.items.filter(i => i.tab === t && i.group === g && !i.checked);
      if (!its.length) continue;
      lines.push('', g.toUpperCase(), ...its.map(i => `• ${i.name}${i.note ? ` (${i.note})` : ''}`));
    }
  }
  if (lines.length === 1) return toast('Die Liste ist leer.');
  const text = lines.join('\n');
  try {
    if (navigator.share) await navigator.share({ title: 'Einkaufsliste', text });
    else { await navigator.clipboard.writeText(text); toast('Liste in die Zwischenablage kopiert'); }
  } catch (e) {
    if (e.name !== 'AbortError') { try { await navigator.clipboard.writeText(text); toast('Liste in die Zwischenablage kopiert'); } catch { toast('Teilen nicht möglich'); } }
  }
});

// ---------- Bekannte Rezepte ----------
let knownCache = null, knownAt = 0;
function fetchKnown(force) {
  if (!force && knownCache && Date.now() - knownAt < 60000) return Promise.resolve(knownCache);
  return fetch('/api/recipes').then(r => r.json()).then(d => { knownCache = d; knownAt = Date.now(); return d; });
}
function knownOptions(d, placeholder) {
  const grp = (label, kind, list) => list && list.length
    ? `<optgroup label="${esc(label)}">${list.map(r => `<option value="${kind}/${esc(r.id)}">${esc(r.title)}</option>`).join('')}</optgroup>` : '';
  return `<option value="">${placeholder}</option>` + grp('Gemerkt', 'saved', d.saved) + grp('Mealie', 'mealie', d.mealie);
}
function knownInfo(d) {
  const none = !(d.saved && d.saved.length) && !(d.mealie && d.mealie.length);
  return d.mealieError || (none ? 'Noch keine bekannten Rezepte – importierte Rezepte lassen sich merken.' : '');
}
async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Fehler');
  return j;
}
async function getJSON(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Fehler');
  return j;
}

// ---------- Rezept-Import & Zutaten-Vorschau ----------
const dlg = $('#importDlg');
let result = null;
const msg = (t, err) => { const m = $('#impMsg'); m.innerHTML = t || ''; m.className = 'msg' + (err ? ' err' : ''); };
function busy(on, text) {
  ['#impUrlBtn', '#impShotBtn', '#impUrl', '#knownSel'].forEach(s => { $(s).disabled = on; });
  if (on) msg(`<span class="spinner"></span>${text || 'Rezept wird gelesen … das kann bis zu einer Minute dauern.'}`);
}
function clearPreview() {
  $('#impSrc').classList.remove('picked'); result = null;
  $('#impPreview').innerHTML = ''; $('#impActions').hidden = true; $('#impOpts').hidden = true;
}
function resetDlg(week) {
  clearPreview(); $('#impUrl').value = ''; $('#knownSel').value = ''; msg(''); busy(false);
  $('#impSrc').classList.toggle('week', !!week);
  $('#impTitle').textContent = week ? 'Zutaten für den Essensplan' : 'Rezept importieren';
}
function loadKnown() {
  fetchKnown(true).then(d => {
    $('#knownSel').innerHTML = knownOptions(d, '– Rezept auswählen –');
    const info = knownInfo(d);
    $('#knownInfo').hidden = !info; $('#knownInfo').textContent = info;
  }).catch(() => { $('#knownSel').innerHTML = '<option value="">Offline – keine Rezepte</option>'; });
}
$('#openImport').addEventListener('click', () => {
  resetDlg(); loadKnown();
  if (!ai) msg('Hinweis: Ohne KI-Anbindung funktionieren nur Links von Rezeptseiten mit Rezept-Daten (z. B. Chefkoch), kein Screenshot-Import.');
  dlg.showModal();
});
$('#knownSel').addEventListener('change', async function () {
  const v = this.value;
  clearPreview();
  if (!v) return msg('');
  busy(true, 'Rezept wird geladen …');
  try {
    const r = await getJSON('/api/recipes/' + v);
    busy(false);
    showPreview(r, { kind: v.split('/')[0], id: v.split('/')[1] });
    $('#impSrc').classList.add('picked');
  } catch (e) { busy(false); msg(esc(e.message), true); }
});
$('#impForget').addEventListener('click', async () => {
  if (!result?.from || result.from.kind !== 'saved') return;
  if (!confirm(`„${result.title}“ aus den bekannten Rezepten entfernen?`)) return;
  await fetch('/api/recipes/saved/' + result.from.id, { method: 'DELETE' });
  resetDlg(); loadKnown(); msg('Rezept entfernt.');
});
const VIDEO_RE = /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch)\//i;
async function runImport(body) {
  const video = body.url && VIDEO_RE.test(body.url);
  busy(true, video ? 'Video wird geladen …' : ''); clearPreview(); $('#knownSel').value = '';
  try {
    let r = await api('/api/import', body);
    // Videos laufen als Hintergrund-Job: Stand abfragen, bis das Rezept fertig ist
    while (r.job) {
      const job = r.job;
      await new Promise(res => setTimeout(res, 1500));
      if (!dlg.open) return busy(false);
      const j = await getJSON('/api/import/job/' + job);
      if (j.done) { r = j.result; break; }
      busy(true, `${esc(j.stage || 'Video wird verarbeitet …')} <small>${j.s} s</small>`);
    }
    busy(false);
    if (r.video && !r.items?.length) return msg(`Im Video „${esc(r.video.title || '')}“ wurde kein Rezept erkannt – weder in der Beschreibung noch im Gesprochenen.`, true);
    showPreview(r, { kind: 'import', source: body.url || '' }, r.video ? videoIntro(r) : undefined);
  } catch (e) { busy(false); msg(esc(e.message), true); }
}
function videoIntro(r) {
  const v = r.video, s = Math.round(v.ms / 1000);
  const meta = [v.uploader, v.duration ? `${Math.floor(v.duration / 60)}:${String(Math.round(v.duration % 60)).padStart(2, '0')} min` : '',
    `verarbeitet in ${s} s` + (v.device === 'keine' ? ' (ohne Mitschrift)' : ` (Ton auf ${v.device === 'gpu' ? 'GPU' : 'CPU'})`)].filter(Boolean).map(esc).join(' · ');
  return `<b>${esc(r.title || v.title || 'Rezept')}</b><br><small>🎬 ${meta}</small><br>${r.items.length} Zutaten – abwählen, was schon da ist:`;
}
$('#impUrlBtn').addEventListener('click', () => {
  let u = $('#impUrl').value.trim();
  if (!u) return $('#impUrl').focus();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  runImport({ url: u });
});
$('#impUrl').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#impUrlBtn').click(); } });
$('#impShotBtn').addEventListener('click', () => $('#impFile').click());
$('#impFile').addEventListener('change', function () {
  const file = this.files && this.files[0]; this.value = '';
  if (!file) return;
  busy(true);
  shrink(file).then(dataUrl => runImport({ image: dataUrl })).catch(() => { busy(false); msg('Bild konnte nicht geladen werden.', true); });
});
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, 2000 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(); };
    img.src = url;
  });
}

// from.kind: import | saved | mealie | week
function showPreview(r, from, intro) {
  if (!r.items || !r.items.length) return msg(intro ? intro + '<br>Keine Zutaten gefunden.' : 'Keine Zutaten gefunden.', true);
  result = r; result.from = from;
  msg(intro || `<b>${esc(r.title || 'Rezept')}</b><br>${r.items.length} Zutaten – abwählen, was schon da ist:`);
  const opts = GROUPS.lebensmittel.map(g => `<option>${esc(g)}</option>`).join('');
  $('#impPreview').innerHTML = '<div class="group">' + r.items.map((it, n) => {
    const on = !it.pantry && !it.onList;
    const sub = [it.note ? esc(it.note) : '', it.onList ? '<span class="onlist">steht schon auf der Liste</span>' : ''].filter(Boolean).join(' · ');
    return `<div class="row"><label class="item"><input type="checkbox" data-n="${n}"${on ? ' checked' : ''}><span class="box">${CHECK}</span>` +
      `<span class="txt">${esc(it.name)}${sub ? `<small>${sub}</small>` : ''}</span></label>` +
      `<select data-g="${n}">${opts}</select></div>`;
  }).join('') + '</div>';
  r.items.forEach((it, n) => { $(`[data-g="${n}"]`).value = GROUPS.lebensmittel.includes(it.group) ? it.group : 'Sonstiges'; });
  if (r.steps?.length) $('#impPreview').insertAdjacentHTML('beforeend',
    `<details class="steps"><summary>Zubereitung (${r.steps.length} Schritte)</summary><ol>${r.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol></details>`);
  if (r.video?.transcript) $('#impPreview').insertAdjacentHTML('beforeend',
    `<details class="steps"><summary>Mitschrift des Videos</summary><p>${esc(r.video.transcript)}</p></details>`);
  const src = from.source || r.source || '';
  if (/^https?:\/\//i.test(src)) $('#impPreview').insertAdjacentHTML('beforeend', `<p class="src"><a href="${esc(src)}" target="_blank" rel="noopener">Quelle öffnen ↗</a></p>`);
  $('#impActions').hidden = false; updateAddBtn();
  const week = from.kind === 'week';
  $('#impOpts').hidden = week;
  $('#saveWrap').hidden = from.kind === 'saved';
  $('#impSave').checked = from.kind === 'import';
  $('#saveLabel').textContent = from.kind === 'mealie' ? 'Auch lokal merken (mit meinen Abteilungen)' : 'Als bekanntes Rezept merken';
  $('#impForget').hidden = from.kind !== 'saved';
}
function updateAddBtn() {
  const n = $$('#impPreview input[data-n]:checked').length;
  $('#impAdd').textContent = n ? `${n} hinzufügen` : 'Nichts ausgewählt';
  $('#impAdd').disabled = !n;
}
$('#impPreview').addEventListener('change', updateAddBtn);
$('#impAdd').addEventListener('click', () => {
  if (!result) return;
  const week = result.from.kind === 'week';
  const title = !week && result.title ? result.title.slice(0, 60) : '';
  const items = [];
  $$('#impPreview input[data-n]').forEach(cb => {
    if (!cb.checked) return;
    const n = +cb.dataset.n, it = result.items[n];
    items.push({ id: rid(), name: it.name, tab: 'lebensmittel', group: $(`[data-g="${n}"]`).value, note: [it.note, title].filter(Boolean).join(' · ') });
  });
  if (!items.length) return msg('Nichts ausgewählt.', true);
  if (!week && result.title && ($('#impSave').checked || result.from.kind === 'saved')) {
    // Auswahl und Abteilungen merken: abgewählte Zutaten gelten künftig als Vorrat
    api('/api/recipes', {
      title: result.title, servings: result.servings, steps: result.steps,
      source: result.from.source || (result.from.kind === 'mealie' ? '' : result.source || ''),
      items: result.items.map((it, n) => ({ name: it.name, note: it.note, group: $(`[data-g="${n}"]`).value, pantry: !$(`#impPreview input[data-n="${n}"]`).checked }))
    }).then(() => { knownCache = null; }).catch(() => {});
  }
  commit({ type: 'add', items });
  if (week) commit({ type: 'planMark', dates: result.dates, onList: true });
  toast(`${items.length} Zutaten auf der Liste`, () => items.forEach(i => commit({ type: 'delete', id: i.id })));
  tab = 'lebensmittel'; store.set('tab', tab); render();
  dlg.close();
});

// ---------- Spracheingabe ----------
// Aufnahme im Browser → Whisper auf dem eigenen Server → Artikel erkennen → Bestätigung durch den Nutzer.
const voiceDlg = $('#voiceDlg'), voiceText = $('#voiceText');
const CAN_REC = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
const MAX_REC = 60; // Sekunden
let lastStt = '', stt = store.get('stt', false), recorder = null, recStream = null, recChunks = [], recTimer = null, recStart = 0, recCancel = false, voiceItems = [];
const vmsg = (t, err) => { const m = $('#voiceMsg'); m.innerHTML = t || ''; m.className = 'msg' + (err ? ' err' : ''); };
const tabLabel = { lebensmittel: 'Lebensmittel', haushalt: 'Haushalt' };
const groupOptions = Object.keys(GROUPS).map(t => `<optgroup label="${tabLabel[t]}">` + GROUPS[t].map(g => `<option value="${t}|${esc(g)}">${esc(g)}</option>`).join('') + '</optgroup>').join('');
const recording = () => recorder && recorder.state === 'recording';

function voiceStage(stage) { // input | busy | confirm
  $('#voiceSrc').classList.toggle('done', stage === 'confirm');
  $('#voiceGo').hidden = stage === 'confirm';
  $('#voiceAdd').hidden = $('#voiceBack').hidden = stage !== 'confirm';
  $('#voiceGo').disabled = stage === 'busy' || (!voiceText.value.trim() && !recording());
  $('#micBtn').disabled = stage === 'busy';
  if (stage !== 'confirm') $('#voicePreview').innerHTML = '';
}
function micLabel() {
  const on = recording();
  $('#micBtn').classList.toggle('rec', on);
  if (on) {
    const sec = Math.floor((Date.now() - recStart) / 1000);
    $('#micLabel').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} · Fertig? Tippen`;
  } else $('#micLabel').textContent = voiceText.value.trim() ? 'Weiter sprechen' : 'Tippen und sprechen';
}
async function startRecording() {
  vmsg('');
  try {
    recStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  } catch (e) {
    return vmsg(e.name === 'NotAllowedError'
      ? 'Kein Zugriff aufs Mikrofon. Erlaube es in den Browser-/App-Einstellungen – oder tippe den Text ein.'
      : 'Mikrofon konnte nicht geöffnet werden.', true);
  }
  if (!voiceDlg.open) return releaseMic();
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported?.(t));
  recorder = new MediaRecorder(recStream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
  recChunks = []; recCancel = false;
  recorder.ondataavailable = e => { if (e.data.size) recChunks.push(e.data); };
  recorder.onstop = () => {
    releaseMic(); clearInterval(recTimer); micLabel();
    if (recCancel) return;
    sendAudio(new Blob(recChunks, { type: recorder.mimeType || type || 'audio/webm' }));
  };
  recorder.start(1000);
  recStart = Date.now(); vibrate();
  recTimer = setInterval(() => { micLabel(); if (Date.now() - recStart > MAX_REC * 1000) stopRecording(); }, 500);
  micLabel(); $('#voiceGo').disabled = false;
}
function releaseMic() { recStream?.getTracks().forEach(t => t.stop()); recStream = null; }
function stopRecording(cancel) {
  recCancel = !!cancel;
  if (recording()) recorder.stop(); else releaseMic();
}
async function sendAudio(blob) {
  if (!voiceDlg.open) return;
  if (Date.now() - recStart < 600 || blob.size < 1000) return vmsg('Aufnahme zu kurz – nochmal versuchen.', true);
  voiceStage('busy');
  vmsg('<span class="spinner"></span>Wird verschriftet …');
  try {
    const r = await fetch('/api/transcribe', { method: 'POST', headers: { 'content-type': blob.type || 'audio/webm' }, body: blob });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Spracherkennung fehlgeschlagen.');
    if (!j.text) { voiceStage('input'); micLabel(); return vmsg('Nichts verstanden – nochmal sprechen oder tippen.', true); }
    voiceText.value = [voiceText.value.trim(), j.text].filter(Boolean).join(', ');
    lastStt = `verschriftet auf ${j.device === 'gpu' ? 'GPU' : 'CPU'} in ${(j.ms / 1000).toFixed(1).replace('.', ',')} s${j.device === 'cpu' && j.why ? ` (${j.why})` : ''}`;
    recognizeVoice();
  } catch (e) {
    voiceStage('input'); micLabel();
    vmsg(navigator.onLine ? esc(e.message) : 'Offline – zum Verschriften wird eine Verbindung gebraucht.', true);
  }
}
$('#openVoice').addEventListener('click', () => {
  voiceText.value = ''; voiceItems = []; vmsg(''); voiceStage('input');
  const mic = stt && CAN_REC;
  $('#micBtn').hidden = !mic; micLabel();
  $('#micHint').textContent = mic
    ? 'z. B. „zwei Liter Milch, 500 Gramm Hack und Spülmittel“ – wird auf deinem Server verschriftet'
    : stt ? 'Dieser Browser kann nicht aufnehmen – tippe die Artikel ein.' : 'Keine Spracherkennung eingerichtet – tippe die Artikel ein.';
  voiceDlg.showModal();
  if (mic) startRecording(); else voiceText.focus();
});
voiceDlg.addEventListener('close', () => stopRecording(true));
$('#micBtn').addEventListener('click', () => (recording() ? stopRecording() : startRecording()));
voiceText.addEventListener('input', () => { $('#voiceGo').disabled = !voiceText.value.trim(); });
$('#voiceGo').addEventListener('click', () => { if (recording()) stopRecording(); else recognizeVoice(); });
$('#voiceBack').addEventListener('click', () => { voiceStage('input'); vmsg(''); micLabel(); });

async function recognizeVoice() {
  const text = voiceText.value.trim();
  if (!text || !voiceDlg.open) return;
  voiceStage('busy');
  vmsg(`<span class="spinner"></span>Artikel werden erkannt …`);
  try {
    const r = await api('/api/voice', { text });
    voiceItems = r.items || [];
    if (!voiceItems.length) { voiceStage('input'); return vmsg('Keine Artikel erkannt – sag es nochmal oder korrigiere den Text.', true); }
    showVoicePreview(text);
  } catch (e) {
    voiceStage('input');
    vmsg(navigator.onLine ? esc(e.message) : 'Offline – zum Erkennen wird eine Verbindung gebraucht.', true);
  }
}
function showVoicePreview(text) {
  voiceStage('confirm');
  vmsg(`„${esc(text)}“${lastStt ? `<br><small class="hint">${esc(lastStt)}</small>` : ''}<br><b>${voiceItems.length} Artikel erkannt</b> – prüfen, korrigieren, dann hinzufügen:`);
  lastStt = '';
  $('#voicePreview').innerHTML = '<div class="group">' + voiceItems.map((it, n) => {
    const open = state.items.find(i => !i.checked && i.tab === it.tab && nameKey(i.name) === nameKey(it.name));
    return `<div class="row" data-v="${n}"><label class="cb"><input type="checkbox" checked aria-label="${esc(it.name)} übernehmen"></label>` +
      `<div class="fields"><input type="text" class="vname" value="${esc(it.name)}" maxlength="120" aria-label="Name">` +
      `<input type="text" class="vnote" value="${esc(it.note)}" maxlength="200" placeholder="Menge" aria-label="Menge">` +
      `<select class="vgroup" aria-label="Abteilung">${groupOptions}</select></div>` +
      `<span class="off">${esc(it.name)}</span>` +
      (open ? `<small>steht schon drauf – Menge wird ergänzt</small>` : '') + '</div>';
  }).join('') + '</div>';
  voiceItems.forEach((it, n) => { $(`[data-v="${n}"] .vgroup`).value = `${it.tab}|${it.group}`; });
  updateVoiceAdd();
}
function updateVoiceAdd() {
  const n = $$('#voicePreview input[type=checkbox]:checked').length;
  $('#voiceAdd').textContent = n ? `${n} hinzufügen` : 'Nichts ausgewählt';
  $('#voiceAdd').disabled = !n;
}
$('#voicePreview').addEventListener('change', updateVoiceAdd);
$('#voiceAdd').addEventListener('click', () => {
  const items = [];
  $$('#voicePreview .row').forEach(row => {
    if (!row.querySelector('input[type=checkbox]').checked) return;
    const name = row.querySelector('.vname').value.trim();
    if (!name) return;
    const [t, group] = row.querySelector('.vgroup').value.split('|');
    items.push({ id: rid(), name: state.history[nameKey(name)]?.name || name, note: row.querySelector('.vnote').value.trim(), tab: t, group });
  });
  if (!items.length) return vmsg('Nichts ausgewählt.', true);
  const merged = items.filter(it => state.items.some(i => !i.checked && i.tab === it.tab && nameKey(i.name) === nameKey(it.name))).length;
  commit({ type: 'add', items });
  toast(`${items.length} Artikel hinzugefügt${merged ? ` (${merged} ergänzt)` : ''}`,
    merged ? null : () => items.forEach(i => commit({ type: 'delete', id: i.id })));
  // in den Tab wechseln, in dem die meisten gelandet sind
  const target = items.filter(i => i.tab === 'haushalt').length > items.length / 2 ? 'haushalt' : 'lebensmittel';
  if (tab !== target) { tab = target; store.set('tab', tab); }
  render();
  voiceDlg.close();
});

// ---------- Essensplan ----------
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function weekDates(offset) {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return x; });
}
const fmtDay = (d, o) => d.toLocaleDateString('de-DE', o);
function renderPlan() {
  const days = weekDates(weekOffset), today = isoDate(new Date());
  const first = days[0], last = days[6];
  $('#weekLabel').textContent = weekOffset === 0 ? 'Diese Woche' : weekOffset === 1 ? 'Nächste Woche' : weekOffset === -1 ? 'Letzte Woche' : `KW ${isoWeek(first)}`;
  $('#weekSub').textContent = `${fmtDay(first, { day: 'numeric', month: 'numeric' })} – ${fmtDay(last, { day: 'numeric', month: 'numeric', year: 'numeric' })}`;
  $('#days').innerHTML = days.map(d => {
    const key = isoDate(d), p = state.plan[key];
    const cls = ['day', key < today ? 'past' : '', key === today ? 'today' : ''].join(' ');
    const wd = `<span class="wd">${fmtDay(d, { weekday: 'short' })}<small>${d.getDate()}.${d.getMonth() + 1}.</small></span>`;
    if (!p) return `<button class="${cls}" data-day="${key}">${wd}<span class="meal none">＋ Essen planen</span></button>`;
    const sub = [p.recipe ? `👤 ${p.servings}` : '📝 ohne Rezept', p.recipe?.kind === 'mealie' ? 'Mealie' : ''].filter(Boolean).join(' · ');
    return `<button class="${cls}" data-day="${key}">${wd}<span class="meal">${esc(p.title)}<small>${sub}</small></span>${p.onList ? '<span class="badge">✓ Liste</span>' : ''}</button>`;
  }).join('');
  const pending = pendingDates();
  $('#weekToList').disabled = !pending.length;
  $('#weekToList').textContent = pending.length ? `🛒 Auf die Liste (${pending.length})` : '✓ Alles auf der Liste';
  $('#suggestWeek').disabled = !emptyDates().length;
}
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
const pendingDates = () => weekDates(weekOffset).map(isoDate).filter(k => k >= isoDate(new Date()) && state.plan[k]?.recipe && !state.plan[k].onList);
const emptyDates = () => weekDates(weekOffset).map(isoDate).filter(k => k >= isoDate(new Date()) && !state.plan[k]);
$('#prevWeek').addEventListener('click', () => { weekOffset--; renderPlan(); });
$('#nextWeek').addEventListener('click', () => { weekOffset++; renderPlan(); });

async function ingredientsToList(dates) {
  resetDlg(true);
  dlg.showModal();
  busy(true, 'Zutaten werden zusammengestellt …');
  try {
    const r = await api('/api/plan/ingredients', { dates });
    busy(false);
    const ok = r.meals.filter(m => !m.error), bad = r.meals.filter(m => m.error);
    const day = ds => fmtDay(new Date(ds + 'T12:00'), { weekday: 'short' });
    let intro = `<b>${ok.length} ${ok.length === 1 ? 'Essen' : 'Essen'}</b> – Mengen auf die geplanten Portionen umgerechnet:` +
      `<ul>${ok.map(m => `<li>${day(m.date)}: ${esc(m.title)} (${m.servings} Port.${m.base && m.base !== m.servings ? `, Rezept für ${m.base}` : ''})</li>`).join('')}</ul>`;
    if (bad.length) intro += `<p class="err">Nicht geladen: ${bad.map(m => `${esc(m.title)} – ${esc(m.error)}`).join('; ')}</p>`;
    showPreview({ title: 'Essensplan', items: r.items, dates: ok.map(m => m.date) }, { kind: 'week' }, intro);
    if (result) result.dates = ok.map(m => m.date);
  } catch (e) { busy(false); msg(esc(e.message), true); }
}
$('#weekToList').addEventListener('click', () => ingredientsToList(pendingDates()));

// Tag bearbeiten
const mealDlg = $('#mealDlg');
let mealDate = null, mealServings = 2;
function setMealServings(n) { mealServings = Math.min(20, Math.max(1, n)); $('#mealServings').textContent = mealServings; }
$('#days').addEventListener('click', e => {
  const b = e.target.closest('[data-day]'); if (!b) return;
  openMeal(b.dataset.day);
});
function openMeal(date) {
  mealDate = date;
  const p = state.plan[date];
  $('#mealTitle').textContent = fmtDay(new Date(date + 'T12:00'), { weekday: 'long', day: 'numeric', month: 'long' });
  $('#mealText').value = p && !p.recipe ? p.title : '';
  setMealServings(p ? p.servings : state.settings.servings || 2);
  $('#mealDelete').hidden = !p;
  $('#mealState').hidden = !(p && p.recipe && p.onList);
  $('#mealState').textContent = 'Die Zutaten stehen schon auf der Einkaufsliste.';
  $('#mealToList').hidden = !(p && p.recipe);
  $('#mealToList').textContent = p && p.onList ? '🛒 Zutaten nochmal auf die Liste' : '🛒 Zutaten dieses Tages → Liste';
  const sel = $('#mealRecipe');
  sel.innerHTML = '<option value="">Rezepte werden geladen …</option>';
  fetchKnown().then(d => {
    sel.innerHTML = knownOptions(d, '– kein Rezept –');
    const cur = p && p.recipe ? `${p.recipe.kind}/${p.recipe.id}` : '';
    if (cur && ![...sel.options].some(o => o.value === cur)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cur)}">${esc(p.title)}</option>`);
    sel.value = cur;
    const info = knownInfo(d);
    $('#mealInfo').hidden = !info; $('#mealInfo').textContent = info;
  }).catch(() => {
    sel.innerHTML = p && p.recipe ? `<option value="${esc(p.recipe.kind + '/' + p.recipe.id)}">${esc(p.title)}</option>` : '<option value="">Offline – keine Rezepte</option>';
  });
  mealDlg.showModal();
}
$('#mealDlg').addEventListener('click', e => { const s = e.target.closest('[data-step]'); if (s) setMealServings(mealServings + Number(s.dataset.step)); });
$('#mealRecipe').addEventListener('change', function () { if (this.value) $('#mealText').value = ''; });
$('#mealText').addEventListener('input', function () { if (this.value) $('#mealRecipe').value = ''; });
function mealFromDialog() {
  const sel = $('#mealRecipe'), v = sel.value;
  if (v) return { title: sel.options[sel.selectedIndex].text, recipe: { kind: v.split('/')[0], id: v.split('/')[1] } };
  const t = $('#mealText').value.trim();
  return t ? { title: t, recipe: null } : null;
}
$('#mealSave').addEventListener('click', () => {
  const m = mealFromDialog();
  if (!m) return toast('Rezept wählen oder Eintrag schreiben');
  commit({ type: 'planSet', date: mealDate, ...m, servings: mealServings });
  mealDlg.close();
});
$('#mealDelete').addEventListener('click', () => {
  const prev = state.plan[mealDate], date = mealDate;
  commit({ type: 'planDel', date });
  mealDlg.close();
  if (prev) toast(`„${prev.title}“ entfernt`, () => commit({ type: 'planSet', date, title: prev.title, recipe: prev.recipe, servings: prev.servings }));
});
$('#mealToList').addEventListener('click', () => {
  const m = mealFromDialog();
  if (m) commit({ type: 'planSet', date: mealDate, ...m, servings: mealServings });
  mealDlg.close();
  ingredientsToList([mealDate]);
});

// Wochenvorschlag
const suggestDlg = $('#suggestDlg');
let suggestion = null;
async function runSuggest() {
  const dates = emptyDates();
  $('#suggestActions').hidden = true; $('#suggestList').innerHTML = '';
  $('#suggestMsg').className = 'msg';
  $('#suggestMsg').innerHTML = `<span class="spinner"></span>${ai ? 'Die KI stellt eine Woche zusammen … das kann eine Minute dauern.' : 'Wird zusammengestellt …'}`;
  try {
    suggestion = await api('/api/plan/suggest', { dates });
    $('#suggestMsg').textContent = suggestion.byAI ? 'Vorschlag der KI aus deinen bekannten Rezepten:' : 'Zufällige Auswahl aus deinen bekannten Rezepten (zuletzt Gegessenes kommt zuletzt dran):';
    $('#suggestList').innerHTML = '<div class="group">' + suggestion.days.map((d, n) =>
      `<div class="row nosel"><label class="item"><input type="checkbox" data-s="${n}" checked><span class="box">${CHECK}</span>` +
      `<span class="txt">${esc(d.title)}<small>${fmtDay(new Date(d.date + 'T12:00'), { weekday: 'long', day: 'numeric', month: 'numeric' })}</small></span></label></div>`
    ).join('') + '</div>';
    $('#suggestActions').hidden = !suggestion.days.length;
    if (!suggestion.days.length) $('#suggestMsg').textContent = 'Keine freien Tage in dieser Woche.';
  } catch (e) { $('#suggestMsg').className = 'msg err'; $('#suggestMsg').textContent = e.message; }
}
$('#suggestWeek').addEventListener('click', () => { suggestDlg.showModal(); runSuggest(); });
$('#suggestAgain').addEventListener('click', runSuggest);
$('#suggestTake').addEventListener('click', () => {
  $$('#suggestList input[data-s]').forEach(cb => {
    if (!cb.checked) return;
    const d = suggestion.days[+cb.dataset.s];
    commit({ type: 'planSet', date: d.date, title: d.title, recipe: d.recipe, servings: state.settings.servings || 2 });
  });
  suggestDlg.close();
});

// ---------- Einstellungen ----------
const settingsDlg = $('#settingsDlg');
let mkDraft = [], mkSel = 0, mkTab = 'lebensmittel';
$('#settingsBtn').addEventListener('click', () => {
  $('#deviceName').value = state.devices[device] || '';
  $('#defServings').textContent = state.settings.servings || 2;
  mkDraft = structuredClone(state.markets);
  mkSel = Math.max(0, mkDraft.findIndex(m => m.id === market));
  renderMarketEditor();
  loadAIStatus();
  settingsDlg.showModal();
});

// KI-Anbindung – Keys bleiben auf dem Server, hier nur "gesetzt (…abcd)"
let aiStatus = null;
const aiMsg = (t, err) => { const m = $('#aiMsg'); m.innerHTML = t || ''; m.className = 'msg' + (err ? ' err' : ''); };
async function loadAIStatus() {
  aiMsg(''); $('#aiKey').value = '';
  try { aiStatus = await getJSON('/api/ai'); } catch { aiStatus = null; $('#aiHint').textContent = 'Offline – KI-Einstellungen nicht verfügbar.'; return; }
  $('#aiProv').value = aiStatus.choice;
  renderAI();
}
function renderAI() {
  if (!aiStatus) return;
  const p = $('#aiProv').value, cloud = aiStatus.providers[p];
  $('#aiCloud').hidden = !cloud;
  if (cloud) {
    $('#aiKey').placeholder = cloud.keySet ? `gespeichert (${cloud.hint})${cloud.fromEnv ? ' – aus .env' : ''}` : { claude: 'sk-ant-…', openai: 'sk-…', deepseek: 'sk-…' }[p];
    $('#aiKeyDel').hidden = !cloud.keySet || cloud.fromEnv;
    $('#aiModel').placeholder = cloud.defaultModel;
    if (document.activeElement !== $('#aiModel')) $('#aiModel').value = cloud.model;
  }
  const now = aiStatus.label ? `Aktiv: ${aiStatus.label}.` : 'Aktiv: keine KI.';
  const extra = {
    auto: 'Automatisch: Ollama, falls eingerichtet, sonst der erste Anbieter mit Key.',
    ollama: aiStatus.ollama ? `Läuft auf deinem Server (${aiStatus.ollama.model}) – nichts verlässt das Haus.` : 'Ollama ist nicht eingerichtet (OLLAMA_URL).',
    claude: 'Rezepte, Screenshots und Mitschriften gehen an Anthropic.',
    openai: 'Rezepte, Screenshots und Mitschriften gehen an OpenAI.',
    deepseek: 'Rezepte und Mitschriften gehen an DeepSeek (China). Kein Screenshot-Import – DeepSeek liest keine Bilder.',
    off: 'Ohne KI: nur Rezeptseiten mit Rezept-Daten (z. B. Chefkoch), Spracheingabe per Regeln.'
  }[p];
  $('#aiHint').textContent = `${now} ${extra}${cloud ? ' Der Key wird nur auf dem Server gespeichert.' : ''}`;
}
$('#aiProv').addEventListener('change', () => { aiMsg(''); $('#aiKey').value = ''; renderAI(); });
function aiForm() {
  const p = $('#aiProv').value, body = { provider: p };
  if (aiStatus?.providers[p]) {
    body.model = $('#aiModel').value.trim();
    if ($('#aiKey').value.trim()) body.key = $('#aiKey').value.trim();
  }
  return body;
}
$('#aiTest').addEventListener('click', async function () {
  this.disabled = true; aiMsg('<span class="spinner"></span>Teste …');
  try {
    const r = await api('/api/ai/test', aiForm());
    aiMsg(`✓ ${esc(r.label)} antwortet (${(r.ms / 1000).toFixed(1)} s): ${esc(r.items.join(', ') || 'leer')}`);
  } catch (e) { aiMsg(esc(e.message), true); }
  this.disabled = false;
});
$('#aiSave').addEventListener('click', async function () {
  this.disabled = true;
  try {
    aiStatus = await api('/api/ai', aiForm());
    ai = !!aiStatus.active; knownCache = null;
    $('#aiKey').value = ''; renderAI();
    aiMsg(aiStatus.label ? `Gespeichert – ${esc(aiStatus.label)}.` : 'Gespeichert – KI ist aus.', !aiStatus.label && $('#aiProv').value !== 'off');
  } catch (e) { aiMsg(esc(e.message), true); }
  this.disabled = false;
});
$('#aiKeyDel').addEventListener('click', async () => {
  const p = $('#aiProv').value;
  if (!confirm(`Gespeicherten ${aiStatus.providers[p] ? $('#aiProv').selectedOptions[0].text : ''}-Key löschen?`)) return;
  try { aiStatus = await api('/api/ai', { target: p, key: '' }); ai = !!aiStatus.active; renderAI(); aiMsg('Key gelöscht.'); }
  catch (e) { aiMsg(esc(e.message), true); }
});
$('#deviceName').addEventListener('change', function () { commit({ type: 'device', device, name: this.value.trim() }); toast('Gerätename gespeichert'); });
settingsDlg.addEventListener('click', e => {
  const s = e.target.closest('[data-sstep]'); if (!s) return;
  const n = Math.min(20, Math.max(1, (state.settings.servings || 2) + Number(s.dataset.sstep)));
  commit({ type: 'settings', servings: n });
  $('#defServings').textContent = n;
});
function renderMarketEditor() {
  $('#mkSel').innerHTML = mkDraft.map((m, i) => `<option value="${i}">${esc(m.name)}</option>`).join('');
  const m = mkDraft[mkSel];
  $('#mkSel').disabled = $('#mkName').disabled = $('#mkDel').disabled = !m;
  $$('#mkTabs button').forEach(b => b.classList.toggle('on', b.dataset.mtab === mkTab));
  if (!m) { $('#mkOrder').innerHTML = '<li><span>Noch kein Markt angelegt.</span></li>'; $('#mkLearn').hidden = true; return; }
  $('#mkSel').value = mkSel; $('#mkName').value = m.name;
  const order = orderedGroups(mkTab, m);
  $('#mkOrder').innerHTML = order.map((g, i) =>
    `<li><span>${esc(g)}</span><button type="button" class="icon" data-mv="${i}" data-d="-1" aria-label="${esc(g)} nach oben"${i ? '' : ' disabled'}>↑</button>` +
    `<button type="button" class="icon" data-mv="${i}" data-d="1" aria-label="${esc(g)} nach unten"${i < order.length - 1 ? '' : ' disabled'}>↓</button></li>`
  ).join('');
  const l = learnedOrder(state.learn[m.id], mkTab);
  $('#mkLearn').hidden = !(l.order && l.trips >= 2 && l.order.join() !== order.join());
  $('#mkLearn').textContent = `🧭 Gelernte Reihenfolge übernehmen (aus ${l.trips} Einkäufen)`;
  $('#mkLearn').dataset.order = JSON.stringify(l.order || []);
}
$('#mkSel').addEventListener('change', function () { mkSel = +this.value; renderMarketEditor(); });
$('#mkName').addEventListener('input', function () { if (mkDraft[mkSel]) { mkDraft[mkSel].name = this.value; $('#mkSel').options[mkSel].text = this.value || 'Markt'; } });
$('#mkTabs').addEventListener('click', e => { const b = e.target.closest('[data-mtab]'); if (b) { mkTab = b.dataset.mtab; renderMarketEditor(); } });
$('#mkOrder').addEventListener('click', e => {
  const b = e.target.closest('[data-mv]'); if (!b) return;
  const m = mkDraft[mkSel], order = orderedGroups(mkTab, m), i = +b.dataset.mv, j = i + Number(b.dataset.d);
  [order[i], order[j]] = [order[j], order[i]];
  m.order = { ...m.order, [mkTab]: order };
  renderMarketEditor();
});
$('#mkLearn').addEventListener('click', function () {
  const m = mkDraft[mkSel];
  m.order = { ...m.order, [mkTab]: JSON.parse(this.dataset.order) };
  renderMarketEditor();
});
$('#mkAdd').addEventListener('click', () => {
  mkDraft.push({ id: rid(), name: 'Neuer Markt', order: { lebensmittel: [...GROUPS.lebensmittel], haushalt: [...GROUPS.haushalt] } });
  mkSel = mkDraft.length - 1; renderMarketEditor(); $('#mkName').select();
});
$('#mkDel').addEventListener('click', () => {
  if (!mkDraft[mkSel] || !confirm(`Markt „${mkDraft[mkSel].name}“ löschen?`)) return;
  mkDraft.splice(mkSel, 1); mkSel = 0; renderMarketEditor();
});
$('#mkSave').addEventListener('click', () => {
  commit({ type: 'markets', markets: mkDraft });
  toast('Märkte gespeichert');
});

// ---------- Push-Benachrichtigungen ----------
const pushBtn = $('#pushBtn'), pushHint = $('#pushHint');
function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
function showPush(on) {
  pushBtn.hidden = false;
  pushBtn.classList.toggle('on', on);
  pushBtn.textContent = on ? '🔔 Benachrichtigungen sind an – ausschalten' : '🔕 Benachrichtigungen einschalten';
  pushBtn.dataset.on = on ? '1' : '';
}
const sendSub = sub => api('/api/push/subscribe', { subscription: sub.toJSON(), device });
if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
  navigator.serviceWorker.ready.then(reg => reg.pushManager.getSubscription()).then(sub => {
    showPush(!!sub && Notification.permission === 'granted');
    if (sub) sendSub(sub).catch(() => {});
  });
  pushBtn.addEventListener('click', async () => {
    pushBtn.disabled = true;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      let on;
      if (pushBtn.dataset.on) {
        if (sub) { await api('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
        on = false;
      } else {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Benachrichtigungen sind für diese Seite blockiert – in den Browser- bzw. App-Einstellungen erlauben.');
        const s = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes((await getJSON('/api/push/key')).key) });
        await sendSub(s);
        on = true;
      }
      showPush(on);
      pushHint.hidden = !on;
      pushHint.textContent = on ? 'Du bekommst eine Nachricht, wenn andere etwas ändern – gesammelt, sobald 30 Sekunden nichts mehr passiert.' : '';
    } catch (e) { pushHint.hidden = false; pushHint.textContent = e.message; }
    pushBtn.disabled = false;
  });
} else if (/iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone) {
  pushHint.hidden = false;
  pushHint.textContent = 'Für Benachrichtigungen die Seite zum Home-Bildschirm hinzufügen und von dort öffnen.';
}

// ---------- Start ----------
if (store.get('shopping', false)) setShopping(true);
recompute();
fetch('/api/state').then(r => r.json()).then(s => { ai = s.ai; stt = !!s.stt; store.set('stt', stt); setServer(s); }).catch(() => {}).finally(sharedLink);

// Aus Instagram/YouTube „Teilen → Einkauf“ (Android, installierte App): /?url=…&text=…
function sharedLink() {
  const p = new URLSearchParams(location.search);
  const link = [p.get('url'), p.get('text'), p.get('title')].join(' ').match(/https?:\/\/\S+/)?.[0];
  if (!p.has('url') && !p.has('text')) return;
  history.replaceState(null, '', '/');
  if (!link) return toast('Im geteilten Inhalt war kein Link.');
  resetDlg(); loadKnown(); dlg.showModal();
  $('#impUrl').value = link;
  runImport({ url: link });
}
connect();
flush();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
