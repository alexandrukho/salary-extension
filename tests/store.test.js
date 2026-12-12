import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, toCSV, fromCSV, QUOTA_BYTES_PER_ITEM } from '../src/core/store.js';

/** In-memory stand-in for chrome.storage.sync, including the per-item quota. */
function memoryArea() {
  const data = {};
  return {
    data,
    async get(keys) {
      if (keys == null) return structuredClone(data);
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        if (new TextEncoder().encode(k + JSON.stringify(v)).length > QUOTA_BYTES_PER_ITEM) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
      }
      Object.assign(data, structuredClone(obj));
    },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
    async clear() { for (const k of Object.keys(data)) delete data[k]; },
  };
}

test('add, load, update across months, delete and restore', async () => {
  const area = memoryArea();
  const store = createStore(area);
  const a = await store.addEntry({ date: '2026-12-12', amount: 4500, note: '  Таксі  ' });
  await store.addEntry({ date: '2026-12-12', amount: 2000 });
  assert.equal(a.note, 'Таксі');
  assert.deepEqual(area.data['e:2026-12'].length, 2);

  let { entries } = await store.load();
  assert.equal(entries.length, 2);

  await store.updateEntry(a.id, { date: '2026-11-30', amount: 5000 });
  assert.equal(area.data['e:2026-12'].length, 1);
  assert.deepEqual(area.data['e:2026-11'], [[a.id, 30, 5000, 'Таксі']]);

  const removed = await store.deleteEntry(a.id);
  assert.equal(area.data['e:2026-11'], undefined); // empty month key is removed
  await store.restoreEntry(removed);
  ({ entries } = await store.load());
  assert.equal(entries.find((e) => e.id === a.id).amount, 5000);
});

test('rejects invalid entries', async () => {
  const store = createStore(memoryArea());
  await assert.rejects(store.addEntry({ date: '2026-02-30', amount: 100 }), { code: 'bad_date' });
  await assert.rejects(store.addEntry({ date: '2026-02-03', amount: 0 }), { code: 'bad_amount' });
  await assert.rejects(store.updateEntry('nope', { amount: 5 }), { code: 'not_found' });
});

test('concurrent adds from one page are serialized, nothing is lost', async () => {
  const store = createStore(memoryArea());
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.addEntry({ date: '2026-12-01', amount: 100 + i })));
  const { entries } = await store.load();
  assert.equal(entries.length, 20);
});

test('a change made on another device is kept (read-modify-write)', async () => {
  const area = memoryArea();
  const phone = createStore(area);
  const laptop = createStore(area);
  await phone.addEntry({ date: '2026-12-01', amount: 100 });
  await laptop.addEntry({ date: '2026-12-01', amount: 200 });
  assert.equal((await phone.load()).entries.length, 2);
});

test('one month fits the sync per-item quota with plenty of entries', async () => {
  const store = createStore(memoryArea());
  for (let d = 1; d <= 31; d++) {
    for (let k = 0; k < 4; k++) await store.addEntry({ date: `2026-12-${String(d).padStart(2, '0')}`, amount: 4599, note: 'замовлення' });
  }
  assert.equal((await store.load()).entries.length, 124);
});

test('settings are normalized and garbage is dropped', async () => {
  const store = createStore(memoryArea());
  const s = await store.saveSettings({ periodStartDay: 99, payDay: 25, rateHistory: 'x', overrides: { '2026-12': 45, bad: 3 } });
  assert.equal(s.periodStartDay, 26);
  assert.equal(s.rateHistory[0].tiers[0].pct, 40);
  assert.deepEqual(s.overrides, { '2026-12': 45 });
});

test('export → import (replace) round-trip', async () => {
  const src = createStore(memoryArea());
  await src.addEntry({ date: '2026-12-01', amount: 100, note: 'a' });
  await src.addEntry({ date: '2026-11-01', amount: 200 });
  const backup = await src.exportData();

  const dstArea = memoryArea();
  const dst = createStore(dstArea);
  await dst.addEntry({ date: '2025-01-01', amount: 999 });
  assert.equal(await dst.importData(JSON.parse(JSON.stringify(backup)), 'replace'), 2);
  const { entries } = await dst.load();
  assert.deepEqual(entries.map((e) => e.amount), [200, 100]);
  // merge does not duplicate entries with the same id
  await dst.importData(backup, 'merge');
  assert.equal((await dst.load()).entries.length, 2);
  await assert.rejects(dst.importData({ foo: 1 }), { code: 'bad_file' });
});

test('CSV round-trip with quotes and commas', () => {
  const csv = toCSV([{ date: '2026-12-01', amount: 4550, note: 'кава, "чай"' }]);
  assert.equal(csv, 'date,amount,note\n2026-12-01,45.50,"кава, ""чай"""\n');
  assert.deepEqual(fromCSV(csv), [{ date: '2026-12-01', amount: 4550, note: 'кава, "чай"' }]);
  assert.throws(() => fromCSV('foo,bar\n1,2'), { code: 'bad_file' });
});
