// Essensplan: Woche, Tag planen, Zutaten auf die Liste, Wochenvorschlag.
import { $, $$, esc, icon, app, state, commit, onRender, toast, api, isoDate, fmtDay } from './core.js';
import { t } from './i18n.js';
import { fetchKnown, knownOptions, knownInfo, openRecipeRef, showPlanIngredients } from './recipes.js';

let weekOffset = 0;
function weekDates(offset) {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
  return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return x; });
}
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
const today = () => isoDate(new Date());
const pendingDates = () => weekDates(weekOffset).map(isoDate).filter(k => k >= today() && state.plan[k]?.recipe && !state.plan[k].onList);
const emptyDates = () => weekDates(weekOffset).map(isoDate).filter(k => k >= today() && !state.plan[k]);

function renderPlan() {
  if (app.view !== 'plan') return;
  const days = weekDates(weekOffset), td = today();
  const first = days[0], last = days[6];
  $('#weekLabel').textContent = weekOffset === 0 ? t('Diese Woche') : weekOffset === 1 ? t('Nächste Woche') : weekOffset === -1 ? t('Letzte Woche') : t('KW {n}', { n: isoWeek(first) });
  $('#weekSub').textContent = `${fmtDay(first, { day: 'numeric', month: 'numeric' })} – ${fmtDay(last, { day: 'numeric', month: 'numeric', year: 'numeric' })}`;
  $('#days').innerHTML = days.map(d => {
    const key = isoDate(d), p = state.plan[key];
    const cls = ['day', key < td ? 'past' : '', key === td ? 'today' : '', p ? '' : 'free'].join(' ');
    const wd = `<span class="wd">${fmtDay(d, { weekday: 'short' })}<small>${fmtDay(d, { day: 'numeric', month: 'numeric' })}</small></span>`;
    if (!p) return `<button class="${cls}" data-day="${key}">${wd}<span class="meal none">${icon('plus')}${t('Essen planen')}</span></button>`;
    const sub = [p.recipe ? t('{n} Portionen', { n: p.servings }) : t('ohne Rezept'), p.recipe?.kind === 'mealie' ? 'Mealie' : ''].filter(Boolean).join(' · ');
    return `<button class="${cls}" data-day="${key}">${wd}<span class="meal">${esc(p.title)}<small>${sub}</small></span>${p.onList ? `<span class="badge">${icon('check')}${t('Liste')}</span>` : ''}</button>`;
  }).join('');
  const pending = pendingDates();
  $('#weekToList').disabled = !pending.length;
  $('#weekToList span').textContent = pending.length ? t('Auf die Liste ({n})', { n: pending.length }) : t('Alles auf der Liste');
  $('#suggestWeek').disabled = !emptyDates().length;
}
onRender(renderPlan);
$('#prevWeek').addEventListener('click', () => { weekOffset--; renderPlan(); });
$('#nextWeek').addEventListener('click', () => { weekOffset++; renderPlan(); });
$('#weekToList').addEventListener('click', () => showPlanIngredients(pendingDates()));

// ---------- Tag bearbeiten ----------
const mealDlg = $('#mealDlg');
let mealDate = null, mealServings = 2;
function setMealServings(n) { mealServings = Math.min(20, Math.max(1, n)); $('#mealServings').textContent = mealServings; }
$('#days').addEventListener('click', e => { const b = e.target.closest('[data-day]'); if (b) openMeal(b.dataset.day); });
function openMeal(date) {
  mealDate = date;
  const p = state.plan[date];
  $('#mealTitle').textContent = fmtDay(date, { weekday: 'long', day: 'numeric', month: 'long' });
  $('#mealText').value = p && !p.recipe ? p.title : '';
  setMealServings(p ? p.servings : state.settings.servings || 2);
  $('#mealDelete').hidden = !p;
  $('#mealState').hidden = !(p && p.recipe && p.onList);
  $('#mealState').textContent = t('Die Zutaten stehen schon auf der Einkaufsliste.');
  $('#mealToList').hidden = !(p && p.recipe);
  $('#mealToList span').textContent = t(p && p.onList ? 'Zutaten nochmal auf die Liste' : 'Zutaten dieses Tages auf die Liste');
  const sel = $('#mealRecipe');
  sel.innerHTML = `<option value="">${t('Rezepte werden geladen …')}</option>`;
  fetchKnown().then(d => {
    sel.innerHTML = knownOptions(d, t('– kein Rezept –'));
    const cur = p && p.recipe ? `${p.recipe.kind}/${p.recipe.id}` : '';
    if (cur && ![...sel.options].some(o => o.value === cur)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cur)}">${esc(p.title)}</option>`);
    sel.value = cur;
    const info = knownInfo(d);
    $('#mealInfo').hidden = !info; $('#mealInfo').textContent = info;
    updateMealView();
  }).catch(() => {
    sel.innerHTML = p && p.recipe ? `<option value="${esc(p.recipe.kind + '/' + p.recipe.id)}">${esc(p.title)}</option>` : `<option value="">${t('Offline – keine Rezepte')}</option>`;
    updateMealView();
  });
  mealDlg.showModal();
}
const updateMealView = () => { $('#mealView').hidden = !$('#mealRecipe').value; };
mealDlg.addEventListener('click', e => { const s = e.target.closest('[data-step]'); if (s) setMealServings(mealServings + Number(s.dataset.step)); });
$('#mealRecipe').addEventListener('change', function () { if (this.value) $('#mealText').value = ''; updateMealView(); });
$('#mealText').addEventListener('input', function () { if (this.value) { $('#mealRecipe').value = ''; updateMealView(); } });
$('#mealView').addEventListener('click', () => { const v = $('#mealRecipe').value; if (v) { mealDlg.close(); openRecipeRef(v, mealServings); } });
function mealFromDialog() {
  const sel = $('#mealRecipe'), v = sel.value;
  if (v) return { title: sel.options[sel.selectedIndex].text, recipe: { kind: v.split('/')[0], id: v.split('/')[1] } };
  const txt = $('#mealText').value.trim();
  return txt ? { title: txt, recipe: null } : null;
}
$('#mealSave').addEventListener('click', () => {
  const m = mealFromDialog();
  if (!m) return toast(t('Rezept wählen oder Eintrag schreiben'));
  commit({ type: 'planSet', date: mealDate, ...m, servings: mealServings });
  mealDlg.close();
});
$('#mealDelete').addEventListener('click', () => {
  const prev = state.plan[mealDate], date = mealDate;
  commit({ type: 'planDel', date });
  mealDlg.close();
  if (prev) toast(t('„{title}“ entfernt', { title: prev.title }), () => commit({ type: 'planSet', date, title: prev.title, recipe: prev.recipe, servings: prev.servings }));
});
$('#mealToList').addEventListener('click', () => {
  const m = mealFromDialog();
  if (m) commit({ type: 'planSet', date: mealDate, ...m, servings: mealServings });
  mealDlg.close();
  showPlanIngredients([mealDate]);
});

// ---------- Wochenvorschlag ----------
const suggestDlg = $('#suggestDlg');
let suggestion = null;
async function runSuggest() {
  const dates = emptyDates();
  $('#suggestActions').hidden = true; $('#suggestList').hidden = true;
  $('#suggestMsg').className = 'msg';
  $('#suggestMsg').innerHTML = `<span class="spinner"></span>${t(app.ai ? 'Die KI stellt eine Woche zusammen …' : 'Wird zusammengestellt …')}`;
  try {
    suggestion = await api('/api/plan/suggest', { dates });
    $('#suggestMsg').textContent = t(!suggestion.days.length ? 'Keine freien Tage in dieser Woche.'
      : suggestion.byAI ? 'Vorschlag der KI aus deinen Rezepten:' : 'Zufällige Auswahl aus deinen Rezepten (zuletzt Gegessenes kommt zuletzt dran):');
    $('#suggestList').innerHTML = suggestion.days.map((d, n) =>
      `<div class="row"><label class="item"><input type="checkbox" data-s="${n}" checked><span class="box">${icon('check')}</span>` +
      `<span class="txt">${esc(d.title)}<small>${fmtDay(d.date, { weekday: 'long', day: 'numeric', month: 'numeric' })}</small></span></label></div>`
    ).join('');
    $('#suggestList').hidden = !suggestion.days.length;
    $('#suggestActions').hidden = !suggestion.days.length;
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
