// Rezepte: Bibliothek (gemerkt + Mealie), Import (Link, Video, Foto) und EIN Rezept-Blatt für alles –
// Import, gemerkt, Mealie und die Zutaten aus dem Essensplan.
import { GROUPS, classify, nameKey } from '../shared/groups.js';
import { scaleNote, addLabel } from '../shared/qty.js';
import { $, $$, esc, rid, sleep, icon, app, state, commit, onEnter, toast, api, getJSON, go, isoDate, fmtDay, store } from './core.js';

// ---------- Bekannte Rezepte (zwischengespeichert) ----------
let known = null, knownAt = 0;
export function fetchKnown(force) {
  if (!force && known && Date.now() - knownAt < 60000) return Promise.resolve(known);
  return getJSON('/api/recipes').then(d => { known = d; knownAt = Date.now(); return d; });
}
export const invalidateKnown = () => { known = null; };
export function knownOptions(d, placeholder) {
  const grp = (label, kind, list) => list && list.length
    ? `<optgroup label="${esc(label)}">${list.map(r => `<option value="${kind}/${esc(r.id)}">${esc(r.title)}</option>`).join('')}</optgroup>` : '';
  return `<option value="">${placeholder}</option>` + grp('Meine Rezepte', 'saved', d.saved) + grp('Mealie', 'mealie', d.mealie);
}
export function knownInfo(d) {
  const none = !(d.saved && d.saved.length) && !(d.mealie && d.mealie.length);
  return d.mealieError || (none ? 'Noch keine Rezepte – unter „Rezepte“ einen Link einfügen.' : '');
}

function sourceInfo(src) {
  if (!src) return null;
  if (/^mealie:/.test(src)) return { label: 'Mealie', icon: 'book' };
  try {
    const h = new URL(src).hostname.replace(/^www\./, '');
    if (/instagram\./.test(h)) return { label: 'Instagram', icon: 'video', url: src };
    if (/youtu/.test(h)) return { label: 'YouTube', icon: 'video', url: src };
    if (/tiktok\./.test(h)) return { label: 'TikTok', icon: 'video', url: src };
    return { label: h, icon: 'globe', url: src };
  } catch { return null; }
}

// ---------- Bibliothek ----------
async function renderLibrary(force) {
  const box = $('#recList');
  if (!known) box.innerHTML = '<p class="msg"><span class="spinner"></span>Rezepte werden geladen …</p>';
  let d;
  try { d = await fetchKnown(force); } catch { box.innerHTML = '<p class="msg err">Offline – Rezepte nicht verfügbar.</p>'; return; }
  const q = $('#recSearch').value.trim().toLowerCase();
  const match = r => !q || r.title.toLowerCase().includes(q);
  const saved = (d.saved || []).filter(match), mealie = (d.mealie || []).filter(match);
  let html = '';
  if (saved.length) {
    html += `<h3 class="sec">Meine Rezepte <small>${saved.length}</small></h3><div class="group">` + saved.map(r => {
      const s = sourceInfo(r.source);
      const meta = [r.servings ? `${r.servings} Port.` : '', `${r.count} Zutaten`, r.steps ? `${r.steps} Schritte` : ''].filter(Boolean).join(' · ');
      return `<button class="rec" data-rec="saved/${esc(r.id)}"><span class="rec-ic">${icon(s?.icon || 'book')}</span>` +
        `<span class="txt">${esc(r.title)}<small>${esc(meta)}${s ? ` · ${esc(s.label)}` : ''}</small></span>${icon('right')}</button>`;
    }).join('') + '</div>';
  }
  if (mealie.length) {
    html += `<h3 class="sec">Mealie <small>${mealie.length}</small></h3><div class="group">` + mealie.map(r =>
      `<button class="rec" data-rec="mealie/${esc(r.id)}"><span class="rec-ic">${icon('book')}</span><span class="txt">${esc(r.title)}</span>${icon('right')}</button>`
    ).join('') + '</div>';
  }
  if (d.mealieError) html += `<p class="hint center">${esc(d.mealieError)}</p>`;
  if (!html) html = q ? `<p class="empty-s">Kein Rezept mit „${esc(q)}“.</p>` : `<div class="empty">${icon('book')}<b>Noch keine Rezepte</b><span>Oben einen Link einfügen – oder aus Instagram/YouTube teilen.</span></div>`;
  box.innerHTML = html;
}
onEnter('recipes', () => renderLibrary(true));
$('#recSearch').addEventListener('input', () => renderLibrary());
$('#recList').addEventListener('click', e => { const b = e.target.closest('[data-rec]'); if (b) openRecipeRef(b.dataset.rec); });

// ---------- Import ----------
const VIDEO_RE = /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|facebook\.com|fb\.watch)\//i;
const impMsg = (t, err) => { const m = $('#impMsg'); m.innerHTML = t || ''; m.className = 'msg' + (err ? ' err' : ''); };
let importing = false;
function impBusy(on, text) {
  importing = on;
  ['#impUrl', '#impGo', '#impShot'].forEach(s => { $(s).disabled = on; });
  $('#impCard').classList.toggle('busy', on);
  if (on) impMsg(`<span class="spinner"></span>${text}`);
}
export async function startImport(body) {
  if (importing) return;
  const video = body.url && VIDEO_RE.test(body.url);
  impBusy(true, video ? 'Video wird geladen …' : body.image ? 'Foto wird gelesen …' : 'Rezept wird gelesen …');
  try {
    let r = await api('/api/import', body);
    // Videos laufen als Hintergrund-Job (kann Minuten dauern) – Stand abfragen; man kann derweil weiterarbeiten
    while (r.job) {
      const job = r.job;
      await sleep(1500);
      const j = await getJSON('/api/import/job/' + job);
      if (j.done) { r = j.result; break; }
      impBusy(true, `${esc(j.stage || 'Video wird verarbeitet …')} <small>${j.s} s</small>`);
    }
    impBusy(false);
    if (!r.items?.length) return impMsg(r.video ? `Im Video „${esc(r.video.title || '')}“ wurde kein Rezept erkannt – weder in der Beschreibung noch im Gesprochenen.` : 'Keine Zutaten gefunden.', true);
    impMsg(''); $('#impUrl').value = '';
    showRecipe(r, { kind: 'import', source: body.url || '' });
  } catch (e) {
    impBusy(false);
    impMsg(navigator.onLine ? esc(e.message) : 'Offline – zum Importieren wird eine Verbindung gebraucht.', true);
  }
}
$('#impForm').addEventListener('submit', e => {
  e.preventDefault();
  let u = $('#impUrl').value.trim();
  if (!u) return $('#impUrl').focus();
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  startImport({ url: u });
});
$('#impShot').addEventListener('click', () => $('#impFile').click());
$('#impFile').addEventListener('change', function () {
  const file = this.files && this.files[0]; this.value = '';
  if (!file) return;
  shrink(file).then(image => startImport({ image })).catch(() => impMsg('Bild konnte nicht geladen werden.', true));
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
export function importSharedLink(link) {
  go('recipes');
  $('#impUrl').value = link;
  startImport({ url: link });
}

// ---------- Rezept-Blatt ----------
// from.kind: import | saved | mealie | week
const dlg = $('#recipeDlg');
let cur = null;
const rMsg = (t, err) => { const m = $('#rMsg'); m.innerHTML = t || ''; m.className = 'msg' + (err ? ' err' : ''); };
const onListNow = name => state.items.some(i => !i.checked && i.tab === 'lebensmittel' && nameKey(i.name) === nameKey(name));

export function showRecipe(r, from) {
  const week = from.kind === 'week';
  const base = !week && Number(r.servings) > 0 ? Number(r.servings) : null;
  cur = {
    r, from, base,
    servings: base ? (from.servings || base) : null,
    sel: r.items.map(it => !it.pantry && !(it.onList ?? onListNow(it.name)))
  };
  $('#rTitle').textContent = r.title || 'Rezept';
  // Herkunft
  const meta = [];
  const s = sourceInfo(r.source || from.source);
  if (from.kind === 'saved') meta.push('<span class="tag">Gemerkt</span>');
  if (from.kind === 'mealie') meta.push('<span class="tag">Mealie</span>');
  if (r.video) {
    const v = r.video, dur = v.duration ? ` · ${Math.floor(v.duration / 60)}:${String(Math.round(v.duration % 60)).padStart(2, '0')} min` : '';
    meta.push(`${icon('video')}<span>${esc(v.uploader || 'Video')}${dur}</span>`);
  }
  if (s?.url) meta.push(`<a href="${esc(s.url)}" target="_blank" rel="noopener">${icon(s.icon)}${esc(s.label)}${icon('external')}</a>`);
  $('#rMeta').innerHTML = meta.join('');
  $('#rMeta').hidden = !meta.length;
  $('#rIntro').innerHTML = r.intro || '';
  $('#rServRow').hidden = !base;
  $('#rServBase').textContent = base ? `(Rezept für ${base})` : '';
  // Zubereitung + Mitschrift
  const steps = r.steps || [];
  $('#rStepsBox').hidden = !steps.length;
  $('#rStepsN').textContent = steps.length ? `(${steps.length} Schritte)` : '';
  $('#rSteps').innerHTML = steps.map(x => `<li>${esc(x)}</li>`).join('');
  $('#rStepsBox').open = false;
  $('#rTransBox').hidden = !r.video?.transcript;
  $('#rTrans').textContent = r.video?.transcript || '';
  // Merken / Löschen
  $('#rSaveRow').hidden = !(from.kind === 'import' || from.kind === 'mealie');
  $('#rSave').checked = from.kind === 'import';
  $('#rSaveLabel').textContent = from.kind === 'mealie' ? 'Auch in meinen Rezepten speichern (mit meiner Auswahl)' : 'In meinen Rezepten speichern';
  $('#rDelete').hidden = from.kind !== 'saved';
  $('#rPlan').hidden = week;
  $('#rItemsHint').hidden = week;
  rMsg('');
  renderIngredients();
  if (!dlg.open) dlg.showModal();
  $('#rTitle').focus();
}

function factor() { return cur.base && cur.servings ? cur.servings / cur.base : 1; }
function renderIngredients() {
  const f = factor();
  $('#rServ').textContent = cur.servings || '';
  $('#rItems').innerHTML = cur.r.items.map((it, n) => {
    const on = it.onList ?? onListNow(it.name);
    const note = scaleNote(it.note, f);
    const sub = [note ? esc(note) : '', on ? '<span class="onlist">steht schon drauf</span>' : '', it.pantry && !on ? '<span class="pantry">Vorrat</span>' : ''].filter(Boolean).join(' · ');
    return `<div class="row${cur.sel[n] ? '' : ' off'}"><label class="item"><input type="checkbox" data-n="${n}"${cur.sel[n] ? ' checked' : ''}>` +
      `<span class="box">${icon('check')}</span><span class="txt">${esc(it.name)}${sub ? `<small>${sub}</small>` : ''}</span></label></div>`;
  }).join('');
  updateAdd();
}
function updateAdd() {
  const n = cur.sel.filter(Boolean).length;
  $('#rAdd').textContent = n ? `${n} auf die Liste` : 'Nichts ausgewählt';
  $('#rAdd').disabled = !n;
  $('#rToggleAll').textContent = n === cur.sel.length ? 'Keine' : 'Alle';
}
$('#rItems').addEventListener('change', e => {
  const n = e.target.dataset.n; if (n == null) return;
  cur.sel[+n] = e.target.checked;
  e.target.closest('.row').classList.toggle('off', !e.target.checked);
  updateAdd();
});
$('#rToggleAll').addEventListener('click', () => {
  const all = cur.sel.every(Boolean);
  cur.sel = cur.sel.map(() => !all);
  renderIngredients();
});
dlg.addEventListener('click', e => {
  const s = e.target.closest('[data-rstep]'); if (!s || !cur?.servings) return;
  cur.servings = Math.min(40, Math.max(1, cur.servings + Number(s.dataset.rstep)));
  renderIngredients();
});

// Gemerkte Rezepte speichern (abgewählte Zutaten gelten künftig als Vorrat) – gibt die ID zurück
async function saveRecipe() {
  const { r, from } = cur;
  const res = await api('/api/recipes', {
    title: r.title, servings: cur.base, steps: r.steps,
    source: from.source || (r.source && !/^mealie:/.test(r.source) ? r.source : ''),
    items: r.items.map((it, n) => ({ name: it.name, note: it.note, group: it.group, pantry: !cur.sel[n] }))
  });
  invalidateKnown();
  return res.id;
}
const wantsSave = () => cur.from.kind === 'saved' || (!$('#rSaveRow').hidden && $('#rSave').checked);

$('#rAdd').addEventListener('click', () => {
  if (!cur) return;
  const { r, from } = cur, week = from.kind === 'week', f = factor();
  const label = week ? '' : (r.title || '').slice(0, 60);
  const items = [];
  r.items.forEach((it, n) => {
    if (!cur.sel[n]) return;
    const group = GROUPS.lebensmittel.includes(it.group) && it.group !== 'Sonstiges' ? it.group : classify(it.name, state.history) || 'Sonstiges';
    items.push({ id: rid(), name: state.history[nameKey(it.name)]?.name || it.name, tab: 'lebensmittel', group, note: week ? it.note : addLabel(scaleNote(it.note, f), label) });
  });
  if (!items.length) return;
  if (!week && r.title && wantsSave()) saveRecipe().catch(() => {});
  commit({ type: 'add', items });
  if (week && r.dates?.length) commit({ type: 'planMark', dates: r.dates, onList: true });
  toast(`${items.length} Zutaten auf der Liste`, () => items.forEach(i => commit({ type: 'delete', id: i.id })));
  dlg.close();
  app.list = 'lebensmittel'; store.set('list', 'lebensmittel');
  go('list');
});

$('#rDelete').addEventListener('click', async () => {
  if (!cur || cur.from.kind !== 'saved' || !confirm(`„${cur.r.title}“ aus deinen Rezepten löschen?`)) return;
  try {
    const r = await fetch('/api/recipes/saved/' + cur.from.id, { method: 'DELETE' });
    if (!r.ok) throw new Error();
    invalidateKnown(); dlg.close();
    toast(`„${cur.r.title}“ gelöscht`);
    if (app.view === 'recipes') renderLibrary(true);
  } catch { rMsg('Löschen hat nicht geklappt.', true); }
});

// Planen: Rezept auf einen Tag legen (importierte werden dafür gespeichert)
$('#rPlan').addEventListener('click', async () => {
  if (!cur) return;
  let ref;
  try {
    if (cur.from.kind === 'saved') ref = { kind: 'saved', id: cur.from.id };
    else if (cur.from.kind === 'mealie' && !$('#rSave').checked) ref = { kind: 'mealie', id: cur.from.id };
    else {
      ref = { kind: 'saved', id: await saveRecipe() };
      cur.from = { ...cur.from, kind: 'saved', id: ref.id };
      $('#rSaveRow').hidden = true; $('#rDelete').hidden = false; // ist jetzt gemerkt – Auswahl bleibt
    }
  } catch (e) { return rMsg(esc(e.message), true); }
  openDayPicker(ref, cur.r.title, cur.servings || state.settings.servings || 2);
});

const dayDlg = $('#dayDlg');
let dayPick = null;
function openDayPicker(recipe, title, servings) {
  dayPick = { recipe, title, servings };
  $('#dayTitle').textContent = `„${title}“ – an welchem Tag?`;
  const today = new Date(); today.setHours(12, 0, 0, 0);
  $('#dayList').innerHTML = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(today); d.setDate(today.getDate() + i);
    const key = isoDate(d), p = state.plan[key];
    const wd = `<span class="wd">${i === 0 ? 'Heute' : i === 1 ? 'Morgen' : fmtDay(d, { weekday: 'short' })}<small>${d.getDate()}.${d.getMonth() + 1}.</small></span>`;
    return `<button class="day${p ? '' : ' free'}" data-pick="${key}">${wd}<span class="meal${p ? '' : ' none'}">${p ? esc(p.title) + '<small>wird ersetzt</small>' : 'frei'}</span></button>`;
  }).join('');
  dayDlg.showModal();
}
$('#dayList').addEventListener('click', e => {
  const b = e.target.closest('[data-pick]'); if (!b || !dayPick) return;
  const date = b.dataset.pick, prev = state.plan[date];
  commit({ type: 'planSet', date, title: dayPick.title, recipe: dayPick.recipe, servings: dayPick.servings });
  dayDlg.close(); dlg.close();
  toast(`„${dayPick.title}“ für ${fmtDay(date, { weekday: 'long', day: 'numeric', month: 'numeric' })} geplant`, () => {
    if (prev) commit({ type: 'planSet', date, title: prev.title, recipe: prev.recipe, servings: prev.servings });
    else commit({ type: 'planDel', date });
  });
});

// Rezept aus der Bibliothek oder dem Plan öffnen ("saved/id" bzw. "mealie/slug")
export async function openRecipeRef(ref, servings) {
  const [kind, id] = ref.split('/');
  $('#rTitle').textContent = 'Rezept wird geladen …';
  $('#rMeta').hidden = true; $('#rIntro').innerHTML = ''; $('#rItems').innerHTML = ''; $('#rServRow').hidden = true;
  $('#rStepsBox').hidden = $('#rTransBox').hidden = $('#rSaveRow').hidden = $('#rDelete').hidden = true;
  $('#rAdd').disabled = true; $('#rPlan').hidden = true;
  rMsg('<span class="spinner"></span>Wird geladen …');
  if (!dlg.open) dlg.showModal();
  try {
    const r = await getJSON('/api/recipes/' + ref);
    showRecipe(r, { kind, id, servings });
  } catch (e) { rMsg(esc(e.message), true); }
}

// Zutaten mehrerer geplanter Tage (vom Server zusammengerechnet)
export async function showPlanIngredients(dates) {
  $('#rTitle').textContent = 'Zutaten für den Plan';
  $('#rMeta').hidden = true; $('#rIntro').innerHTML = ''; $('#rItems').innerHTML = ''; $('#rServRow').hidden = true;
  $('#rStepsBox').hidden = $('#rTransBox').hidden = $('#rSaveRow').hidden = $('#rDelete').hidden = true;
  $('#rAdd').disabled = true; $('#rPlan').hidden = true;
  rMsg('<span class="spinner"></span>Zutaten werden zusammengestellt …');
  if (!dlg.open) dlg.showModal();
  try {
    const r = await api('/api/plan/ingredients', { dates });
    const ok = r.meals.filter(m => !m.error), bad = r.meals.filter(m => m.error);
    const day = ds => fmtDay(ds, { weekday: 'short' });
    let intro = `<ul class="meals">${ok.map(m => `<li><b>${day(m.date)}</b> ${esc(m.title)} <small>${m.servings} Port.${m.base && m.base !== m.servings ? ` (Rezept für ${m.base})` : ''}</small></li>`).join('')}</ul>`;
    if (bad.length) intro += `<p class="msg err">Nicht geladen: ${bad.map(m => `${esc(m.title)} – ${esc(m.error)}`).join('; ')}</p>`;
    if (!r.items.length) { rMsg('Keine Zutaten gefunden.', true); $('#rIntro').innerHTML = intro; return; }
    showRecipe({ title: 'Zutaten für den Plan', items: r.items, dates: ok.map(m => m.date), intro }, { kind: 'week' });
  } catch (e) { rMsg(esc(e.message), true); }
}
