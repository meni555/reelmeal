// Ohne Weiteres laufen nur JSON und SQLite. Mit echten Servern:
// TEST_DB='[{"type":"mysql","host":"127.0.0.1","port":3306,"user":"…","password":"…","database":"…"}]' node --test test/storage.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStorage } from '../storage.js';

const targets = [{ type: 'sqlite' }, ...JSON.parse(process.env.TEST_DB || '[]')];
const dir = async t => { const d = await fs.mkdtemp(path.join(os.tmpdir(), 'reelmeal-storage-')); t.after(() => fs.rm(d, { recursive: true, force: true })); return d; };
const docs = (name = 'Milch') => ({ list: { version: 3, items: [{ id: 'a1', name, note: '½ l „fett“ 🥛 \' ? $1 \\' }] }, recipes: [{ id: 'r1', title: 'Käsespätzle' }], devices: { d1: 'ab' } });
const handlers = data => ({ current: () => data, adopt: d => Object.assign(data, d) });
async function fresh(t, data) {
  const d = await dir(t), s = createStorage(d);
  await s.load();
  for (const k in data) await s.save(k, data[k]);
  return { d, s };
}

test('JSON bleibt Vorgabe und behält die Dateinamen', async t => {
  const { d } = await fresh(t, docs());
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(d, 'list.json'), 'utf8')), docs().list);
  assert.equal(await fs.access(path.join(d, 'storage.json')).then(() => 1, () => 0), 0);
});
test('beschädigte Datei wird gemeldet statt überschrieben', async t => {
  const d = await dir(t);
  await fs.writeFile(path.join(d, 'list.json'), '{kaputt');
  await assert.rejects(createStorage(d).load(), /beschädigt/);
});

for (const target of targets) test(`${target.type}: umstellen, neu starten, übernehmen, zurück`, async t => {
  const data = docs(), { d, s } = await fresh(t, data);
  assert.equal((await s.switchTo(target, 'copy', handlers(data))).switched, true);
  data.list = { ...data.list, version: 4, items: [...data.list.items, { id: 'b2', name: 'Brot' }] };
  await s.save('list', data.list);
  assert.equal(s.status().error, '');
  assert.equal(JSON.stringify(s.status()).includes(target.password || '§'), false);

  const again = createStorage(d); // Neustart
  assert.deepEqual({ ...(await again.load()) }, data);
  await again.save('recipes', []);

  if (target.type !== 'sqlite') {
    // zweite Instanz: sieht die vorhandenen Daten, fragt nach und übernimmt sie
    const other = docs('Fremd'), { s: s2 } = await fresh(t, other);
    assert.deepEqual(await s2.switchTo(target, undefined, handlers(other)), { existing: { items: 2, recipes: 0 } });
    assert.equal(s2.status().type, 'json');
    await s2.switchTo(target, 'use', handlers(other));
    assert.deepEqual(other.list, data.list);
    // die erste Instanz überschreibt danach nichts mehr
    await again.save('list', docs('Veraltet').list);
    assert.match(again.status().error, /andere ReelMeal-Instanz/);
    // Passwort gilt nicht für einen anderen Server
    await assert.rejects(s2.test({ ...target, password: '', host: 'example.org' }), /Passwort/);
    await assert.rejects(s2.test({ ...target, password: 'falsch' }), /abgelehnt/);
    await assert.rejects(s2.test({ ...target, port: 1 , password: 'x' }), /nicht erreichbar/);
    await s2.switchTo({ type: 'json' }, 'copy', handlers(other));
  } else await again.switchTo({ type: 'json' }, 'copy', handlers(data));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(d, 'list.json'), 'utf8')).version, target.type === 'sqlite' ? 4 : 3);
});
