// Einkaufsliste: Anzeige, Hinzufügen (getippt wie gesprochen), Bearbeiten, Erledigt-Bereich, Einkaufsmodus, Teilen.
import { GROUPS, classify, nameKey, orderedGroups } from '../shared/groups.js';
import { parseTyped, guessTab } from '../shared/speech.js';
import { $, $$, esc, rid, store, vibrate, icon, app, state, commit, onRender, onVisible, toast, snapshotItems, go, ask } from './core.js';
import { t, tg } from './i18n.js';

const LISTS = ['lebensmittel', 'haushalt', 'sonstiges'];
const LIST_LABEL = { lebensmittel: t('Lebensmittel'), haushalt: t('Haushalt'), sonstiges: t('Sonstiges') };
const isNotes = tb => tb === 'sonstiges'; // freie Notizen: nichts wird automatisch umsortiert
const currentMarket = () => state.markets.find(m => m.id === app.market) || null;
const recent = new Map();                 // frisch abgehakt: bleibt kurz an Ort und Stelle, dann → „Erledigt“
let doneOpen = store.get('doneOpen', false);

// ---------- Anzeige ----------
function rowHtml(i) {
  return `<div class="row${i.checked ? ' checked' : ''}"><label class="item"><input type="checkbox" data-id="${i.id}"${i.checked ? ' checked' : ''}>` +
    `<span class="box">${icon('check')}</span><span class="txt">${esc(i.name)}${i.note ? `<small>${esc(i.note)}</small>` : ''}</span></label>` +
    `<button class="edit" data-edit="${i.id}" aria-label="${esc(t('{name} bearbeiten', { name: i.name }))}">${icon('pencil')}</button></div>`;
}

function renderList() {
  const open = tb => state.items.filter(i => i.tab === tb && !i.checked).length;
  for (const tb of LISTS) $(`[data-open="${tb}"]`).textContent = open(tb) || '';
  $('#listBadge').textContent = LISTS.reduce((n, tb) => n + open(tb), 0) || '';
  if (app.view !== 'list') return;

  $$('#listSeg [data-list]').forEach(b => { const on = b.dataset.list === app.list; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  if (app.market && !state.markets.some(m => m.id === app.market)) app.market = '';
  const sel = $('#marketSel');
  sel.innerHTML = `<option value="">${t('Standard')}</option>` + state.markets.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
  sel.value = app.market;

  const tab = app.list, items = state.items.filter(i => i.tab === tab);
  const visible = items.filter(i => !i.checked || recent.has(i.id));
  const done = items.filter(i => i.checked && !recent.has(i.id));
  const nOpen = items.filter(i => !i.checked).length, nDone = items.length - nOpen;
  $('#listInfo').textContent = items.length ? [t('{n} offen', { n: nOpen }), nDone ? t('{n} erledigt', { n: nDone }) : ''].filter(Boolean).join(' · ') : '';
  let html = '';
  $('#view-list .market').hidden = isNotes(tab);
  $('#addInput').placeholder = t(isNotes(tab) ? 'Notiz hinzufügen …' : 'Artikel hinzufügen …');
  if (!items.length && isNotes(tab)) {
    html = `<div class="empty">${icon('pencil')}<b>${t('Noch keine Notizen')}</b><span>${t('Unten eintippen – z. B. „Paket abholen“ oder „Geschenk für Oma“.')}</span></div>`;
  } else if (!items.length) {
    html = `<div class="empty">${icon('cart')}<b>${t('Noch nichts auf der {list}-Liste', { list: LIST_LABEL[tab] })}</b><span>${t('Unten eintippen – z. B. „2 l Milch, Butter“ – oder {mic} sprechen.', { mic: icon('mic') })}</span></div>`;
  } else if (!visible.length) {
    html = `<div class="empty ok">${icon('check')}<b>${t('Alles erledigt!')}</b><span>${t('{n} Artikel abgehakt.', { n: done.length })}</span></div>`;
  }
  for (const g of orderedGroups(tab, currentMarket())) {
    const gi = visible.filter(i => i.group === g);
    if (!gi.length) continue;
    const head = GROUPS[tab].length > 1 ? `<h2><span>${esc(tg(g))}</span><small>${gi.filter(i => !i.checked).length || ''}</small></h2>` : '';
    html += `<section class="group">${head}${gi.map(rowHtml).join('')}</section>`;
  }
  if (done.length) {
    html += `<details class="done-sec"${doneOpen ? ' open' : ''}><summary><span>${t('Erledigt')}</span><b>${done.length}</b>${icon('chevron')}</summary>` +
      `<div class="group">${done.map(rowHtml).join('')}</div>` +
      `<div class="actions-row"><button class="btn" data-act="reset">${icon('rotate')}${t('Alle zurücksetzen')}</button><button class="btn danger" data-act="clear">${icon('trash')}${t('Löschen')}</button></div></details>`;
  }
  $('#list').innerHTML = html;
  renderShopBar();
}
onRender(renderList);

$('#listSeg').addEventListener('click', e => {
  const b = e.target.closest('[data-list]'); if (!b) return;
  app.list = b.dataset.list; store.set('list', app.list); renderList(); renderSugg();
});
$('#marketSel').addEventListener('change', function () { app.market = this.value; store.set('market', app.market); renderList(); });
$('#list').addEventListener('toggle', e => { if (e.target.matches('.done-sec')) { doneOpen = e.target.open; store.set('doneOpen', doneOpen); } }, true);

// Abhaken, Bearbeiten, Erledigt-Aktionen
$('#list').addEventListener('change', e => {
  const id = e.target.dataset.id; if (!id) return;
  vibrate();
  if (e.target.checked) {
    clearTimeout(recent.get(id));
    recent.set(id, setTimeout(() => { recent.delete(id); renderList(); }, 900));
  } else recent.delete(id);
  commit({ type: 'toggle', id, checked: e.target.checked, market: app.market || undefined });
});
$('#list').addEventListener('click', async e => {
  const ed = e.target.closest('[data-edit]');
  if (ed) return openItem(ed.dataset.edit);
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'clear') {
    const n = state.items.filter(i => i.checked && i.tab === app.list).length;
    if (n && await ask({ title: t('Erledigte löschen?'), text: t('{n} abgehakte Einträge in „{list}“ werden entfernt.', { n, list: LIST_LABEL[app.list] }), ok: t('Löschen'), danger: true }))
      removeChecked(t('erledigte Artikel gelöscht'), app.list);
  }
  if (act === 'reset') {
    const ids = state.items.filter(i => i.checked && i.tab === app.list).map(i => i.id);
    if (!ids.length) return;
    commit({ type: 'setChecked', ids, checked: false });
    toast(t('{n} Häkchen entfernt', { n: ids.length }), () => commit({ type: 'setChecked', ids, checked: true }));
  }
});
function removeChecked(label, tab) {
  const gone = snapshotItems(i => i.checked && (!tab || i.tab === tab));
  if (!gone.length) return false;
  commit({ type: 'removeChecked', tab });
  toast(`${gone.length} ${label}`, () => commit({ type: 'restore', items: gone }));
  return true;
}

// ---------- Hinzufügen ----------
const input = $('#addInput');
export function addItems(list, { quiet } = {}) {
  const items = list.map(p => {
    const name = state.history[nameKey(p.name)]?.name || p.name;
    const tab = p.tab || (isNotes(app.list) ? 'sonstiges' : guessTab(name, state.history, app.list));
    return { id: rid(), name, note: p.note || '', tab, group: p.group || classify(name, state.history, tab) || 'Sonstiges' };
  });
  if (!items.length) return [];
  const merged = items.filter(it => state.items.some(i => !i.checked && i.tab === it.tab && nameKey(i.name) === nameKey(it.name)));
  commit({ type: 'add', items });
  if (quiet) return items;
  const undo = merged.length ? null : () => items.forEach(i => commit({ type: 'delete', id: i.id }));
  if (items.length === 1) {
    const it = items[0], where = it.tab !== app.list ? `${LIST_LABEL[it.tab]} · ` : '';
    toast(merged.length ? t('„{name}“ stand schon drauf – Menge ergänzt', { name: it.name })
      : isNotes(it.tab) ? t('„{name}“ notiert', { name: it.name })
      : t('„{name}“ → {where}{group}', { name: it.name, where, group: tg(it.group) }), undo);
  } else {
    const allNotes = items.every(i => isNotes(i.tab));
    toast(t(allNotes ? '{n} Notizen hinzugefügt' : '{n} Artikel hinzugefügt', { n: items.length }) + (merged.length ? t(' ({n} ergänzt)', { n: merged.length }) : ''), undo);
  }
  return items;
}
$('#composer').addEventListener('submit', e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return input.focus();
  addItems(parseTyped(text));
  input.value = '';
  renderSugg();
});

// Vorschläge: häufig Gekauftes bzw. passend zum Getippten – nur solange das Feld aktiv ist
function renderSugg() {
  const q = nameKey(input.value.split(/[,;]/).pop());
  const open = new Set(state.items.filter(i => !i.checked).map(i => nameKey(i.name)));
  const hist = Object.entries(state.history).filter(([k, h]) => !open.has(k) && isNotes(h.tab) === isNotes(app.list));
  let list;
  if (q) list = hist.filter(([k]) => k.includes(q) && k !== q).sort((a, b) => (b[0].startsWith(q) - a[0].startsWith(q)) || b[1].count - a[1].count);
  else list = hist.sort((a, b) => ((b[1].tab === app.list) - (a[1].tab === app.list)) || b[1].count - a[1].count || (b[1].last || 0) - (a[1].last || 0));
  $('#sugg').innerHTML = list.slice(0, 12).map(([k, h]) => `<button class="chip" type="button" data-sugg="${esc(k)}">${icon('plus')}${esc(h.name)}</button>`).join('');
}
$('#sugg').addEventListener('pointerdown', e => e.preventDefault()); // Fokus im Feld lassen (Tastatur bleibt offen)
$('#sugg').addEventListener('click', e => {
  const b = e.target.closest('[data-sugg]'); if (!b) return;
  const h = state.history[b.dataset.sugg]; if (!h) return;
  // Getipptes Teilwort durch den Vorschlag ersetzen, Rest bleibt stehen
  const parts = input.value.split(/[,;]/); parts.pop();
  input.value = parts.length ? parts.join(',') + ', ' : '';
  addItems([{ name: h.name, tab: h.tab, group: h.group }]);
  renderSugg();
});
let blurTimer;
input.addEventListener('focus', () => { clearTimeout(blurTimer); document.body.classList.add('typing'); renderSugg(); });
input.addEventListener('blur', () => { blurTimer = setTimeout(() => document.body.classList.remove('typing'), 120); });
input.addEventListener('input', renderSugg);

// ---------- Artikel bearbeiten ----------
const itemDlg = $('#itemDlg'), itemForm = $('#itemForm');
let editId = null, editTab = 'lebensmittel';
function fillGroups(tb, value) {
  const sel = itemForm.group;
  sel.innerHTML = GROUPS[tb].map(g => `<option value="${esc(g)}">${esc(tg(g))}</option>`).join('');
  sel.value = GROUPS[tb].includes(value) ? value : 'Sonstiges';
}
function setItemTab(tb) { editTab = tb; $$('#itemTab [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === tb)); $('#itemGroupRow').hidden = GROUPS[tb].length < 2; }
export function openItem(id) {
  const it = state.items.find(i => i.id === id); if (!it) return;
  editId = id;
  itemForm.name.value = it.name; itemForm.note.value = it.note;
  setItemTab(it.tab); fillGroups(it.tab, it.group);
  itemDlg.showModal();
}
$('#itemTab').addEventListener('click', e => {
  const b = e.target.closest('[data-t]'); if (!b || b.dataset.t === editTab) return;
  setItemTab(b.dataset.t);
  fillGroups(editTab, classify(itemForm.name.value, state.history, editTab));
});
$('#itemSave').addEventListener('click', () => {
  const name = itemForm.name.value.trim();
  if (!name) return itemForm.name.focus();
  commit({ type: 'edit', id: editId, name, note: itemForm.note.value.trim(), tab: editTab, group: itemForm.group.value });
  itemDlg.close();
});
itemForm.addEventListener('submit', e => { e.preventDefault(); $('#itemSave').click(); });
$('#itemDelete').addEventListener('click', () => {
  const gone = snapshotItems(i => i.id === editId);
  commit({ type: 'delete', id: editId });
  itemDlg.close();
  toast(t('„{name}“ gelöscht', { name: gone[0]?.name }), () => commit({ type: 'restore', items: gone }));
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
export function setShopping(on) {
  app.shopping = on;
  document.body.classList.toggle('shopping', on);
  store.set('shopping', on);
  keepAwake(on);
  if (on && app.view !== 'list') go('list'); else renderList();
}
onVisible(() => { if (app.shopping) keepAwake(true); });
function renderShopBar() {
  if (!app.shopping) return;
  const m = currentMarket(), items = state.items.filter(i => i.tab === app.list);
  const open = items.filter(i => !i.checked).length, checked = state.items.filter(i => i.checked).length;
  $('#shopTitle').textContent = m ? t('Im {name}', { name: m.name }) : t('Im Markt');
  $('#shopSub').textContent = open ? t('noch {n} {list}', { n: open, list: LIST_LABEL[app.list] }) : t('{list} komplett', { list: LIST_LABEL[app.list] });
  $('#shopFinish').textContent = checked ? t('Abschließen ({n})', { n: checked }) : t('Beenden');
}
$('#shopBtn').addEventListener('click', () => {
  setShopping(true);
  if (!app.market && state.markets.length) toast(t('Tipp: oben den Markt wählen – die Liste sortiert sich nach dem Laufweg.'));
});
$('#shopPause').addEventListener('click', () => setShopping(false));
$('#shopFinish').addEventListener('click', async () => {
  const n = state.items.filter(i => i.checked).length;
  if (n && !await ask({ title: t('Einkauf abschließen?'), text: t('{n} abgehakte Einträge werden von der Liste entfernt.', { n }), ok: t('Abschließen') })) return;
  removeChecked(t('erledigte Artikel entfernt'));
  setShopping(false);
});

// ---------- Teilen ----------
// Auswahl, welche Listen als Text geteilt werden.
const shareDlg = $('#shareDlg');
let sharePick = new Set();
const openOf = tb => state.items.filter(i => i.tab === tb && !i.checked);
function shareText() {
  const withNotes = $('#shareNotes').checked, picked = LISTS.filter(tb => sharePick.has(tb) && openOf(tb).length);
  if (!picked.length) return '';
  const lines = ['🛒 ' + t('Einkaufsliste') + (picked.length === 1 ? ' – ' + LIST_LABEL[picked[0]] : '')];
  for (const tb of picked) {
    if (picked.length > 1) lines.push(...(tb === picked[0] ? [''] : ['', '']), LIST_LABEL[tb].toUpperCase());
    for (const g of orderedGroups(tb, currentMarket())) {
      const its = openOf(tb).filter(i => i.group === g);
      if (!its.length) continue;
      if (GROUPS[tb].length > 1) lines.push('', picked.length > 1 ? tg(g) + ':' : tg(g).toUpperCase());
      else if (picked.length === 1) lines.push('');
      lines.push(...its.map(i => `• ${i.name}${withNotes && i.note ? ` (${i.note})` : ''}`));
    }
  }
  return lines.join('\n');
}
function renderShare() {
  $('#shareLists').innerHTML = LISTS.map(tb => {
    const n = openOf(tb).length, on = sharePick.has(tb);
    return `<div class="row${on ? '' : ' off'}"><label class="item"><input type="checkbox" data-share="${tb}"${on ? ' checked' : ''}${n ? '' : ' disabled'}>` +
      `<span class="box">${icon('check')}</span><span class="txt">${esc(LIST_LABEL[tb])}<small>${n ? t('{n} offen', { n }) : t('leer')}</small></span></label></div>`;
  }).join('');
  const text = shareText();
  $('#sharePrev').textContent = text;
  $('#sharePrevBox').hidden = !text;
  $('#shareGo').disabled = $('#shareCopy').disabled = !text;
  $('#shareMsg').textContent = text ? '' : t('Nichts ausgewählt');
  $('#shareMsg').className = 'msg';
}
$('#shareBtn').addEventListener('click', () => {
  if (!LISTS.some(tb => openOf(tb).length)) return toast(t('Die Liste ist leer.'));
  sharePick = new Set([openOf(app.list).length ? app.list : LISTS.find(tb => openOf(tb).length)]);
  renderShare();
  shareDlg.showModal();
});
$('#shareLists').addEventListener('change', e => {
  const tb = e.target.dataset.share; if (!tb) return;
  if (e.target.checked) sharePick.add(tb); else sharePick.delete(tb);
  renderShare();
});
$('#shareNotes').addEventListener('change', renderShare);
async function copyShare() {
  try { await navigator.clipboard.writeText(shareText()); toast(t('Liste in die Zwischenablage kopiert')); shareDlg.close(); }
  catch { $('#shareMsg').textContent = t('Teilen nicht möglich'); $('#shareMsg').className = 'msg err'; }
}
$('#shareCopy').addEventListener('click', copyShare);
$('#shareGo').addEventListener('click', async () => {
  const text = shareText(); if (!text) return;
  if (!navigator.share) return copyShare();
  try { await navigator.share({ title: t('Einkaufsliste'), text }); shareDlg.close(); }
  catch (e) { if (e.name !== 'AbortError') copyShare(); }
});

export function initList() {
  if (store.get('shopping', false)) setShopping(true);
}
