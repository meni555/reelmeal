// Gerätespeicher (localStorage) mit Präfix „reelmeal-“. Alte Einträge („einkauf-“, vor der Umbenennung)
// werden einmalig übernommen – Geräte-ID, Warteschlange und Einstellungen bleiben so erhalten.
const PREFIX = 'reelmeal-', OLD = 'einkauf-';
try {
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith(OLD)) continue;
    const nk = PREFIX + k.slice(OLD.length);
    if (localStorage.getItem(nk) == null) localStorage.setItem(nk, localStorage.getItem(k));
    localStorage.removeItem(k);
  }
} catch {}

export const store = {
  get(k, d) { try { const v = localStorage.getItem(PREFIX + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch {} }
};
