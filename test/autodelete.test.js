import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, applyOp, expiredItems } from '../public/shared/ops.js';

const H = 3600e3;
const setup = () => {
  const s = normalize({ items: [
    { id: 'milch1', tab: 'lebensmittel', group: 'Sonstiges', name: 'Milch', note: '', checked: true },
    { id: 'notiz1', tab: 'sonstiges', group: 'Sonstiges', name: 'Paket', note: '', checked: true },
    { id: 'brot01', tab: 'lebensmittel', group: 'Sonstiges', name: 'Brot', note: '', checked: false }] });
  const op = (o, now) => applyOp(s, o, { now, newId: () => 'neu123' });
  return { s, op, names: now => expiredItems(s, now).map(i => i.name) };
};

test('standardmäßig aus', () => {
  const { op, names } = setup();
  op({ type: 'toggle', id: 'brot01', checked: true }, H);
  assert.deepEqual(names(1e6 * H), []);
});
test('Frist beginnt mit dem Einschalten, Notizen bleiben', () => {
  const { op, names } = setup();
  assert.equal(op({ type: 'settings', autoDeleteHours: 5 }, 100 * H), true);
  assert.deepEqual(names(104 * H), []);
  assert.deepEqual(names(105 * H), ['Milch']);
});
test('wieder aktivieren und erneut abhaken setzt die Frist zurück', () => {
  const { op, names } = setup();
  op({ type: 'settings', autoDeleteHours: 5 }, 0 + H);
  op({ type: 'setChecked', ids: ['milch1'], checked: false }, 2 * H);
  assert.deepEqual(names(50 * H), []);
  op({ type: 'toggle', id: 'milch1', checked: true }, 50 * H);
  assert.deepEqual(names(54 * H), []);
  assert.deepEqual(names(55 * H), ['Milch']);
});
test('Portionen und Frist ändern sich unabhängig', () => {
  const { s, op } = setup();
  op({ type: 'settings', servings: 4 }, 1);
  op({ type: 'settings', autoDeleteHours: 48 }, 1);
  op({ type: 'settings', servings: 3 }, 1);
  assert.deepEqual(s.settings, { servings: 3, autoDeleteHours: 48 });
  op({ type: 'settings', autoDeleteHours: 0 }, 1);
  assert.equal(s.settings.autoDeleteHours, 0);
});
