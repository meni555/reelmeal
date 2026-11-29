// Alle Änderungen an der Liste – identisch auf Server (verbindlich) und in der App (sofort/offline).
import { GROUPS, DEFAULT_MARKETS, nameKey } from './groups.js';
import { mergeNotes } from './qty.js';

export const clean = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const ID_RE = /^[\w-]{6,40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TRIP_GAP = 2 * 3600 * 1000; // länger keine Häkchen → neuer Einkauf
const validTab = t => (Object.hasOwn(GROUPS, t) ? t : 'lebensmittel');
const validGroup = (tab, g) => (GROUPS[tab].includes(g) ? g : 'Sonstiges');

export function normalize(s) {
  s.version ||= 0;
  s.items ||= [];
  s.plan ||= {};
  s.markets ||= structuredClone(DEFAULT_MARKETS);
  s.history ||= {};
  s.devices ||= {};
  s.learn ||= {};
  s.settings ||= { servings: 2 };
  s.applied ||= [];
  return s;
}

function remember(s, item, now, count) {
  const k = nameKey(item.name);
  const h = s.history[k] || { name: item.name, count: 0 };
  Object.assign(h, { name: item.name, tab: item.tab, group: item.group, last: now });
  if (count) h.count++;
  s.history[k] = h;
  const keys = Object.keys(s.history);
  if (keys.length > 400) {
    keys.sort((a, b) => (s.history[a].last || 0) - (s.history[b].last || 0)).slice(0, keys.length - 400).forEach(k2 => delete s.history[k2]);
  }
}

// ctx: { now, newId }   Rückgabe: true, wenn sich etwas geändert hat
export function applyOp(s, op, ctx) {
  if (!op || typeof op !== 'object') return false;
  if (op.opId && s.applied.includes(op.opId)) return false; // schon verarbeitet (Wiederholung nach Verbindungsabbruch)
  const changed = run(s, op, ctx);
  if (op.opId && ID_RE.test(op.opId)) {
    s.applied.push(op.opId);
    if (s.applied.length > 300) s.applied.splice(0, s.applied.length - 300);
  }
  return changed;
}

function run(s, op, { now, newId }) {
  const find = id => s.items.find(i => i.id === id);
  switch (op.type) {
    case 'toggle': {
      const it = find(op.id);
      if (!it || it.checked === !!op.checked) return false;
      it.checked = !!op.checked;
      if (it.checked && op.market && s.markets.some(m => m.id === op.market)) {
        const l = (s.learn[op.market] ||= { trips: [], cur: null });
        if (!l.cur || now - l.cur.at > TRIP_GAP) {
          if (l.cur && l.cur.groups.length >= 3) { l.trips.push(l.cur.groups); if (l.trips.length > 12) l.trips.shift(); }
          l.cur = { at: now, groups: [] };
        }
        const g = it.tab + '/' + it.group;
        if (!l.cur.groups.includes(g)) l.cur.groups.push(g);
        l.cur.at = now;
      }
      return true;
    }
    case 'add': {
      let n = 0;
      for (const raw of (Array.isArray(op.items) ? op.items : []).slice(0, 100)) {
        const name = clean(raw.name);
        if (!name) continue;
        const tab = validTab(raw.tab), group = validGroup(tab, raw.group), note = clean(raw.note, 200);
        // Steht schon offen auf der Liste → nur Menge ergänzen
        const same = s.items.find(i => !i.checked && i.tab === tab && nameKey(i.name) === nameKey(name));
        if (same) {
          same.note = clean(mergeNotes(same.note, note), 200);
        } else {
          const id = ID_RE.test(raw.id || '') && !find(raw.id) ? raw.id : newId();
          s.items.push({ id, tab, group, name, note, checked: false });
        }
        remember(s, { name, tab, group }, now, true);
        n++;
      }
      return n > 0;
    }
    case 'edit': {
      const it = find(op.id);
      if (!it) return false;
      const name = clean(op.name) || it.name, tab = validTab(op.tab || it.tab);
      Object.assign(it, { name, tab, group: validGroup(tab, op.group), note: clean(op.note, 200) });
      remember(s, it, now, false);
      return true;
    }
    case 'delete': {
      const before = s.items.length;
      s.items = s.items.filter(i => i.id !== op.id);
      return s.items.length !== before;
    }
    case 'removeChecked': {
      const before = s.items.length;
      const only = op.tab && Object.hasOwn(GROUPS, op.tab) ? op.tab : null; // optional: nur eine Liste
      s.items = s.items.filter(i => !i.checked || (only && i.tab !== only));
      return s.items.length !== before;
    }
    case 'uncheckAll': {
      let n = 0;
      s.items.forEach(i => { if (i.checked) { i.checked = false; n++; } });
      return n > 0;
    }
    case 'setChecked': {
      let n = 0;
      const ids = new Set(Array.isArray(op.ids) ? op.ids : []);
      s.items.forEach(i => { if (ids.has(i.id) && i.checked !== !!op.checked) { i.checked = !!op.checked; n++; } });
      return n > 0;
    }
    case 'restore': { // Rückgängig nach Löschen
      let n = 0;
      for (const raw of (Array.isArray(op.items) ? op.items : []).slice(0, 300)) {
        if (!ID_RE.test(raw.id || '') || find(raw.id) || !clean(raw.name)) continue;
        const tab = validTab(raw.tab);
        const item = { id: raw.id, tab, group: validGroup(tab, raw.group), name: clean(raw.name), note: clean(raw.note, 200), checked: !!raw.checked };
        s.items.splice(Math.min(Number(raw.index) || 0, s.items.length), 0, item);
        n++;
      }
      return n > 0;
    }
    case 'planSet': {
      if (!DATE_RE.test(op.date || '')) return false;
      const title = clean(op.title, 120);
      if (!title) return false;
      const r = op.recipe;
      const recipe = r && /^(saved|mealie)$/.test(r.kind) && ID_RE.test(r.id || '') ? { kind: r.kind, id: r.id } : null;
      const prev = s.plan[op.date];
      const sameRecipe = prev && JSON.stringify(prev.recipe) === JSON.stringify(recipe);
      s.plan[op.date] = {
        title, recipe,
        servings: Math.min(20, Math.max(1, Math.round(Number(op.servings) || s.settings.servings || 2))),
        onList: sameRecipe ? !!prev.onList : false
      };
      // alte Einträge (> 8 Wochen) aufräumen
      const limit = new Date(now - 56 * 864e5).toISOString().slice(0, 10);
      for (const d of Object.keys(s.plan)) if (d < limit) delete s.plan[d];
      return true;
    }
    case 'planDel': {
      if (!s.plan[op.date]) return false;
      delete s.plan[op.date];
      return true;
    }
    case 'planMark': {
      let n = 0;
      for (const d of Array.isArray(op.dates) ? op.dates : []) {
        if (s.plan[d] && s.plan[d].onList !== !!op.onList) { s.plan[d].onList = !!op.onList; n++; }
      }
      return n > 0;
    }
    case 'device': {
      if (!ID_RE.test(op.device || '')) return false;
      const name = clean(op.name, 30);
      if (name) s.devices[op.device] = name; else delete s.devices[op.device];
      return true;
    }
    case 'markets': {
      if (!Array.isArray(op.markets)) return false;
      s.markets = op.markets.slice(0, 12).map(m => ({
        id: ID_RE.test(m.id || '') ? m.id : newId(),
        name: clean(m.name, 30) || 'Markt',
        order: Object.fromEntries(Object.keys(GROUPS).map(tab => {
          const list = Array.isArray(m.order?.[tab]) ? m.order[tab].filter(g => GROUPS[tab].includes(g)) : [];
          return [tab, [...new Set(list), ...GROUPS[tab].filter(g => !list.includes(g))]];
        }))
      }));
      for (const id of Object.keys(s.learn)) if (!s.markets.some(m => m.id === id)) delete s.learn[id];
      return true;
    }
    case 'settings': {
      const servings = Math.min(20, Math.max(1, Math.round(Number(op.servings) || 2)));
      if (s.settings.servings === servings) return false;
      s.settings.servings = servings;
      return true;
    }
    default:
      return false;
  }
}
