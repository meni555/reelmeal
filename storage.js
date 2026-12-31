// Speicher für Liste (mit Plan, Märkten, Verlauf), Rezepte und Geräte: JSON-Dateien (Vorgabe), SQLite
// oder ein MySQL/MariaDB- bzw. PostgreSQL-Server. Die App hält alles im Arbeitsspeicher; hier landet jeweils
// das ganze Dokument. Zugangsdaten (ai.json, mealie.json, picnic.json, push.json), Fotos und Sicherungen
// bleiben immer im Datenordner – auch die Wahl des Speichers selbst (storage.json).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const DOCS = ['list', 'recipes', 'devices'];
export const TYPES = ['json', 'sqlite', 'mysql', 'postgres'];
const PORTS = { mysql: 3306, postgres: 5432 };
const TABLE = 'reelmeal_documents';
const TIMEOUT = 10_000;
const RETRY_MS = 10_000;

const bad = message => Object.assign(new Error(message), { status: 400 });

async function writeFileAtomic(file, text, mode) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file + '.tmp', text, { mode });
  await fs.rename(file + '.tmp', file);
}
async function readJSON(file) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  try { return JSON.parse(text); } catch { throw new Error(`${path.basename(file)} ist beschädigt.`); }
}

// ---------- JSON-Dateien ----------
function openJson(dataDir) {
  const file = name => path.join(dataDir, name + '.json');
  return {
    indent: 1,
    readAll: async () => Object.fromEntries(await Promise.all(DOCS.map(async name => [name, await readJSON(file(name))]))),
    write: (name, text) => writeFileAtomic(file(name), text, name === 'devices' ? 0o600 : 0o644),
    close: async () => {}
  };
}

// ---------- SQL ----------
// query(sql, params) → { rows, count }; Platzhalter immer „?“
function sqlStore(writer, { query, close, createSql, missingTable }) {
  const revs = new Map();
  async function write(name, text, again = true) {
    const rev = revs.get(name) || 0, now = new Date().toISOString();
    let ok;
    if (rev) {
      ok = (await query(`UPDATE ${TABLE} SET data = ?, rev = ?, writer = ?, updated_at = ? WHERE name = ? AND rev = ?`,
        [text, rev + 1, writer, now, name, rev])).count > 0;
    } else {
      try { await query(`INSERT INTO ${TABLE} (name, rev, writer, updated_at, data) VALUES (?, ?, ?, ?, ?)`, [name, 1, writer, now, text]); ok = true; }
      catch (e) { if (!(await row(name))) throw e; }
    }
    if (ok) { revs.set(name, rev + 1); return; }
    // Eigener Schreibvorgang kam an, nur die Bestätigung nicht (Verbindungsabbruch) → Stand übernehmen und nochmal
    const current = await row(name);
    if (again && (!current || current.writer === writer)) {
      revs.set(name, current ? Number(current.rev) : 0);
      return write(name, text, false);
    }
    throw new Error('Eine andere ReelMeal-Instanz schreibt in dieselbe Datenbank. Beende sie und starte diese hier neu.');
  }
  const row = async name => (await query(`SELECT rev, writer FROM ${TABLE} WHERE name = ?`, [name])).rows[0];
  async function readAll() {
    let rows;
    const select = () => query(`SELECT name, rev, data FROM ${TABLE}`, []);
    try { rows = (await select()).rows; }
    catch (e) { if (!missingTable(e)) throw e; await query(createSql, []); rows = []; }
    revs.clear();
    const docs = Object.fromEntries(DOCS.map(name => [name, null]));
    for (const r of rows) if (DOCS.includes(r.name)) { revs.set(r.name, Number(r.rev)); docs[r.name] = JSON.parse(r.data); }
    return docs;
  }
  return { readAll, write, close };
}
const createSql = (text, tail = '') => `CREATE TABLE IF NOT EXISTS ${TABLE} (name VARCHAR(64) NOT NULL PRIMARY KEY, rev INTEGER NOT NULL, ` +
  `writer VARCHAR(32) NOT NULL, updated_at VARCHAR(32) NOT NULL, data ${text} NOT NULL)${tail}`;

async function openSqlite(dataDir, writer) {
  const { DatabaseSync } = await import('node:sqlite');
  await fs.mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, 'reelmeal.sqlite');
  await (await fs.open(file, 'a', 0o600)).close();
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  return sqlStore(writer, {
    query: async (sql, params) => {
      const st = db.prepare(sql);
      return /^SELECT/.test(sql) ? { rows: st.all(...params), count: 0 } : { rows: [], count: Number(st.run(...params).changes) };
    },
    close: async () => db.close(),
    createSql: createSql('TEXT'), missingTable: e => /no such table/.test(e.message)
  });
}
async function openMysql(c, writer) {
  const { default: mysql } = await import('mysql2/promise');
  const pool = mysql.createPool({
    host: c.host, port: c.port, user: c.user, password: c.password, database: c.database,
    connectionLimit: 2, connectTimeout: TIMEOUT, charset: 'utf8mb4',
    ...(c.tls === 'off' ? {} : { ssl: { rejectUnauthorized: c.tls === 'verify', verifyIdentity: c.tls === 'verify' } })
  });
  return sqlStore(writer, {
    query: async (sql, values) => {
      const [r] = await pool.query({ sql, values, timeout: TIMEOUT });
      return Array.isArray(r) ? { rows: r, count: 0 } : { rows: [], count: r.affectedRows };
    },
    close: () => pool.end(),
    createSql: createSql('LONGTEXT', ' DEFAULT CHARSET=utf8mb4'), missingTable: e => e.code === 'ER_NO_SUCH_TABLE'
  });
}
async function openPostgres(c, writer) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    host: c.host, port: c.port, user: c.user, password: c.password, database: c.database,
    max: 2, connectionTimeoutMillis: TIMEOUT, query_timeout: TIMEOUT,
    ssl: c.tls === 'off' ? false : { rejectUnauthorized: c.tls === 'verify' }
  });
  pool.on('error', () => {}); // Verbindung im Leerlauf verloren – die nächste Abfrage baut eine neue auf
  return sqlStore(writer, {
    query: async (sql, params) => {
      let n = 0;
      const r = await pool.query(sql.replace(/\?/g, () => `$${++n}`), params);
      return { rows: r.rows, count: r.rowCount };
    },
    close: () => pool.end(),
    createSql: createSql('TEXT'), missingTable: e => e.code === '42P01'
  });
}
const openStore = (dataDir, c, writer) => ({
  json: () => openJson(dataDir), sqlite: () => openSqlite(dataDir, writer), mysql: () => openMysql(c, writer), postgres: () => openPostgres(c, writer)
})[c.type]();

// Verständliche Meldung statt Treiber-Fehler; nie Zugangsdaten
export function storageError(e) {
  const code = e?.code || e?.errors?.[0]?.code || '';
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_SEQUENCE_TIMEOUT'].includes(code) || /timeout|terminated/i.test(e?.message || ''))
    return 'Datenbank-Server nicht erreichbar.';
  if (['ER_ACCESS_DENIED_ERROR', '28P01', '28000'].includes(code)) return 'Datenbank: Anmeldung abgelehnt (Benutzer, Passwort oder Zugriffsrechte prüfen).';
  if (code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') return 'Dieser MySQL-Server verlangt Verschlüsselung – bitte TLS einschalten.';
  if (['ER_BAD_DB_ERROR', '3D000'].includes(code)) return 'Diese Datenbank gibt es auf dem Server nicht – bitte zuerst anlegen.';
  if (['ER_DBACCESS_DENIED_ERROR', 'ER_TABLEACCESS_DENIED_ERROR', '42501'].includes(code)) return 'Der Benutzer darf in dieser Datenbank nicht lesen, schreiben oder Tabellen anlegen.';
  if (/CERT|SSL|TLS|HANDSHAKE|self.signed|certificate/i.test(`${code} ${e?.message}`)) return 'Verschlüsselte Verbindung fehlgeschlagen (TLS-Einstellung prüfen).';
  return code ? `Speicherfehler (${code}).` : e?.message || 'Speicherfehler.';
}

export const summary = docs => ({ items: docs.list?.items?.length || 0, recipes: docs.recipes?.length || 0 });
const validDocs = d => Array.isArray(d.list?.items) && (d.recipes === null || Array.isArray(d.recipes)) && (d.devices === null || typeof d.devices === 'object');

export function createStorage(dataDir) {
  const configFile = path.join(dataDir, 'storage.json');
  let config = { type: 'json' }, backend = null, queue = Promise.resolve(), error = '', timer = null;
  // Kennung dieser Instanz: So fällt auf, wenn eine zweite in dieselbe Datenbank schreibt
  const writer = crypto.randomBytes(8).toString('hex');
  const open = c => openStore(dataDir, c, writer);
  const dirty = new Map(); // noch nicht geschrieben: Name → Text

  const sameTarget = (a, b) => ['type', 'host', 'port', 'user', 'database'].every(k => a[k] === b[k]);
  // Eingabe aus der App prüfen; das gespeicherte Passwort gilt nur weiter, wenn es an denselben Server geht
  function parse(input) {
    const type = String(input?.type || '');
    if (!TYPES.includes(type)) throw bad('Unbekannter Speicher.');
    if (!PORTS[type]) return { type };
    const text = (k, max) => String(input[k] ?? '').trim().slice(0, max);
    const c = { type, host: text('host', 255), port: Number(input.port) || PORTS[type], user: text('user', 128), database: text('database', 128),
      tls: ['off', 'on', 'verify'].includes(input.tls) ? input.tls : 'off' };
    if (!/^[\w.:-]+$/.test(c.host)) throw bad('Bitte Server ohne http:// eingeben, z. B. 192.168.1.10.');
    if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) throw bad('Ungültiger Port.');
    if (!c.user || !c.database) throw bad('Bitte Benutzer und Datenbank eingeben.');
    c.password = String(input.password ?? '').slice(0, 500);
    if (!c.password && config.password) {
      if (!sameTarget(c, config)) throw bad('Bitte das Passwort für diese Datenbank eingeben.');
      c.password = config.password;
    }
    return c;
  }

  function failed(e) {
    const message = storageError(e);
    if (message !== error) console.error('Speichern fehlgeschlagen:', message, '– wird wiederholt');
    error = message;
    timer ||= setTimeout(() => { timer = null; flush(); }, RETRY_MS);
    timer.unref?.();
  }
  function flush() {
    queue = queue.then(async () => {
      for (const name of [...dirty.keys()]) {
        const text = dirty.get(name);
        if (text === undefined) continue;
        try { await backend.write(name, text); } catch (e) { failed(e); return; }
        if (dirty.get(name) === text) dirty.delete(name); // sonst kam inzwischen Neueres dazu
      }
      if (error) console.log('Speichern klappt wieder.');
      error = '';
    });
    return queue;
  }

  return {
    // Beim Start: gewählten Speicher öffnen und alles lesen
    async load() {
      const saved = await readJSON(configFile);
      const c = saved && TYPES.includes(saved.type) ? saved : { type: 'json' };
      const b = await open(c);
      try {
        const docs = await b.readAll();
        // Leere Datenbank trotz Einstellung: nicht mit der Beispielliste überschreiben
        if (c.type !== 'json' && !validDocs(docs)) throw new Error('Die Datenbank enthält keine ReelMeal-Daten.');
        config = c; backend = b;
        return docs;
      } catch (e) { await b.close().catch(() => {}); throw e; }
    },
    // Schreibt sofort; bei Ausfall bleibt der letzte Stand vorgemerkt und wird alle 10 s erneut versucht
    save(name, value) {
      dirty.set(name, JSON.stringify(value, null, backend.indent));
      return error ? Promise.resolve() : flush();
    },
    status() {
      const { password, ...rest } = config;
      return { ...rest, passwordSet: !!password, error, pending: dirty.size > 0 };
    },
    async test(input) {
      const b = await open(parse(input));
      try { const docs = await b.readAll(); return { existing: docs.list ? summary(docs) : null }; }
      catch (e) { throw bad(storageError(e)); }
      finally { await b.close().catch(() => {}); }
    },
    // Umstellen. mode: 'copy' = aktuelle Daten hinüberschreiben, 'use' = die dort vorhandenen übernehmen.
    // Ohne mode und mit vorhandenen Daten kommt nur { existing } zurück – dann entscheidet der Nutzer.
    // current(): aktueller Stand aller Dokumente; adopt(docs): fremden Stand übernehmen (beides synchron).
    switchTo(input, mode, { current, adopt }) {
      const next = parse(input);
      const job = queue.then(async () => {
        let b;
        try {
          b = await open(next);
          const docs = await b.readAll();
          if (docs.list && !sameTarget(next, config) && !['copy', 'use'].includes(mode)) { await b.close().catch(() => {}); return { existing: summary(docs) }; }
          const use = mode === 'use' && !sameTarget(next, config);
          if (use && !validDocs(docs)) throw bad('Dort liegen keine brauchbaren ReelMeal-Daten.');
          if (!use) {
            const values = current();
            const written = Object.fromEntries(DOCS.map(name => [name, JSON.stringify(values[name], null, b.indent)]));
            for (const name of DOCS) await b.write(name, written[name]);
            const check = await b.readAll();
            if (DOCS.some(name => JSON.stringify(check[name], null, b.indent) !== written[name])) throw new Error('Die Daten kamen nicht unverändert an – es bleibt beim bisherigen Speicher.');
          }
          await writeFileAtomic(configFile, JSON.stringify(next, null, 2), 0o600);
          // Ab hier ohne await: Umschalten und Übernehmen darf nichts dazwischenkommen lassen
          const old = backend;
          backend = b; config = next; error = ''; dirty.clear();
          if (use) adopt(docs);
          const values = current(); // enthält auch, was während des Kopierens geändert wurde
          for (const name of DOCS) dirty.set(name, JSON.stringify(values[name], null, b.indent));
          old.close().catch(() => {});
          return { switched: true };
        } catch (e) {
          if (b && b !== backend) await b.close().catch(() => {});
          throw e.status ? e : bad(storageError(e));
        }
      });
      queue = job.then(() => {}, () => {});
      return job.then(async r => { if (r.switched) await flush(); return r; });
    }
  };
}
