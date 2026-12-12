// Persistence on top of chrome.storage.sync (or any area with the same API).
//
// Layout (kept small for the sync quota: 100 KB total, 8 KB per key):
//   settings      → settings object
//   e:YYYY-MM     → entries of one calendar month: [[id, day, cents, note?], …]
//
// Every operation reads the latest value of the affected keys right before
// writing, so changes made on another device in the meantime are not lost.

import { DEFAULT_SETTINGS } from './calc.js';
import { isValidISO, monthKey, pad } from './dates.js';
import { normalizeReminder } from './reminder.js';

export const QUOTA_BYTES = 102400;
export const QUOTA_BYTES_PER_ITEM = 8192;
export const NOTE_MAX = 140;
const PREFIX = 'e:';

export class StoreError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/* ------------------------------------------------------------- encoding */

function encode(list) {
  return list
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .map((e) => {
      const row = [e.id, Number(e.date.slice(8)), e.amount];
      if (e.note) row.push(e.note);
      return row;
    });
}

function decode(key, rows) {
  const ym = key.slice(PREFIX.length);
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((r) => Array.isArray(r) && typeof r[0] === 'string' && Number.isInteger(r[2]))
    .map(([id, day, amount, note = '']) => ({ id, date: `${ym}-${pad(day)}`, amount, note }));
}

export function normalizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  const day = (v, def) => (Number.isInteger(v) && v >= 1 && v <= 28 ? v : def);
  s.periodStartDay = day(s.periodStartDay, DEFAULT_SETTINGS.periodStartDay);
  s.payDay = Number.isInteger(s.payDay) && s.payDay >= 1 && s.payDay <= 31 ? s.payDay : DEFAULT_SETTINGS.payDay;
  const validTiers = (t) =>
    Array.isArray(t) && t.length > 0 && t.every((x) => Number.isInteger(x.above) && x.above >= 0 && typeof x.pct === 'number' && x.pct >= 0 && x.pct <= 100);
  s.rateHistory = Array.isArray(s.rateHistory)
    ? s.rateHistory.filter((h) => h && /^\d{4}-\d{2}$/.test(h.from) && validTiers(h.tiers))
    : [];
  if (!s.rateHistory.length) s.rateHistory = structuredClone(DEFAULT_SETTINGS.rateHistory);
  s.overrides = s.overrides && typeof s.overrides === 'object' ? { ...s.overrides } : {};
  for (const [k, v] of Object.entries(s.overrides)) {
    if (!/^\d{4}-\d{2}$/.test(k) || typeof v !== 'number' || v < 0 || v > 100) delete s.overrides[k];
  }
  s.reminder = normalizeReminder(s.reminder);
  return s;
}

function validateEntry({ date, amount, note = '' }) {
  if (!isValidISO(date)) throw new StoreError('bad_date', 'Невірна дата');
  if (!Number.isInteger(amount) || amount <= 0) throw new StoreError('bad_amount', 'Сума має бути більшою за нуль');
  note = String(note ?? '').trim().slice(0, NOTE_MAX);
  return { date, amount, note };
}

export function newId() {
  const b = new Uint8Array(5);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const byteSize = (key, value) => new TextEncoder().encode(key + JSON.stringify(value)).length;

/* ---------------------------------------------------------------- store */

export function createStore(area) {
  let queue = Promise.resolve();
  // Serialize writes made from this page so read-modify-write never interleaves.
  const exclusive = (fn) => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  async function readMonth(ym) {
    const key = PREFIX + ym;
    const got = await area.get(key);
    return decode(key, got[key]);
  }

  async function writeMonths(months /* Map ym → list */) {
    const toSet = {};
    const toRemove = [];
    for (const [ym, list] of months) {
      const key = PREFIX + ym;
      if (!list.length) {
        toRemove.push(key);
        continue;
      }
      const value = encode(list);
      if (byteSize(key, value) > QUOTA_BYTES_PER_ITEM) {
        throw new StoreError('month_full', 'Забагато записів за цей місяць для синхронізації. Об’єднайте кілька записів за день в один.');
      }
      toSet[key] = value;
    }
    try {
      if (Object.keys(toSet).length) await area.set(toSet);
      if (toRemove.length) await area.remove(toRemove);
    } catch (err) {
      throw translateError(err);
    }
  }

  async function findEntry(id) {
    const { entries } = await load();
    const entry = entries.find((e) => e.id === id);
    if (!entry) throw new StoreError('not_found', 'Запис не знайдено — можливо, його видалили на іншому пристрої');
    return entry;
  }

  async function load() {
    const all = await area.get(null);
    const entries = [];
    for (const [key, value] of Object.entries(all)) {
      if (key.startsWith(PREFIX)) entries.push(...decode(key, value));
    }
    entries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return { settings: normalizeSettings(all.settings), entries };
  }

  return {
    load,

    addEntry: (input) =>
      exclusive(async () => {
        const entry = { id: newId(), ...validateEntry(input) };
        const ym = monthKey(entry.date);
        const list = await readMonth(ym);
        list.push(entry);
        await writeMonths(new Map([[ym, list]]));
        return entry;
      }),

    updateEntry: (id, patch) =>
      exclusive(async () => {
        const old = await findEntry(id);
        const next = { id, ...validateEntry({ ...old, ...patch }) };
        const oldYm = monthKey(old.date);
        const newYm = monthKey(next.date);
        const months = new Map();
        months.set(oldYm, (await readMonth(oldYm)).filter((e) => e.id !== id));
        const target = months.get(newYm) ?? (await readMonth(newYm));
        target.push(next);
        months.set(newYm, target);
        await writeMonths(months);
        return next;
      }),

    deleteEntry: (id) =>
      exclusive(async () => {
        const old = await findEntry(id);
        const ym = monthKey(old.date);
        await writeMonths(new Map([[ym, (await readMonth(ym)).filter((e) => e.id !== id)]]));
        return old;
      }),

    /** Puts back a deleted entry with its original id (undo). */
    restoreEntry: (entry) =>
      exclusive(async () => {
        const e = { id: entry.id, ...validateEntry(entry) };
        const ym = monthKey(e.date);
        const list = (await readMonth(ym)).filter((x) => x.id !== e.id);
        list.push(e);
        await writeMonths(new Map([[ym, list]]));
        return e;
      }),

    saveSettings: (settings) =>
      exclusive(async () => {
        const s = normalizeSettings(settings);
        try {
          await area.set({ settings: s });
        } catch (err) {
          throw translateError(err);
        }
        return s;
      }),

    exportData: async () => {
      const { settings, entries } = await load();
      return { app: 'salary-extension', format: 1, exportedAt: new Date().toISOString(), settings, entries };
    },

    /**
     * Imports a backup. 'merge' adds entries and overwrites ones with the same id;
     * 'replace' deletes everything first. Returns the number of imported entries.
     */
    importData: (data, mode = 'merge') =>
      exclusive(async () => {
        if (!data || !Array.isArray(data.entries)) throw new StoreError('bad_file', 'Файл не схожий на резервну копію');
        const incoming = data.entries.map((e) => ({ id: typeof e.id === 'string' && e.id ? e.id : newId(), ...validateEntry(e) }));
        const all = await area.get(null);
        const months = new Map();
        if (mode === 'replace') {
          for (const key of Object.keys(all)) if (key.startsWith(PREFIX)) months.set(key.slice(PREFIX.length), []);
        } else {
          for (const [key, value] of Object.entries(all)) if (key.startsWith(PREFIX)) months.set(key.slice(PREFIX.length), decode(key, value));
        }
        const ids = new Set(incoming.map((e) => e.id));
        for (const [ym, list] of months) months.set(ym, list.filter((e) => !ids.has(e.id)));
        for (const e of incoming) {
          const ym = monthKey(e.date);
          if (!months.has(ym)) months.set(ym, []);
          months.get(ym).push(e);
        }
        await writeMonths(months);
        if (data.settings) {
          try {
            await area.set({ settings: normalizeSettings(data.settings) });
          } catch (err) {
            throw translateError(err);
          }
        }
        return incoming.length;
      }),

    clearAll: () => exclusive(() => area.clear()),

    usage: async () => {
      if (typeof area.getBytesInUse === 'function') return area.getBytesInUse(null);
      const all = await area.get(null);
      return Object.entries(all).reduce((s, [k, v]) => s + byteSize(k, v), 0);
    },
  };
}

function translateError(err) {
  const msg = String(err?.message ?? err);
  if (/QUOTA_BYTES_PER_ITEM/.test(msg)) return new StoreError('month_full', 'Забагато записів за місяць для синхронізації');
  if (/QUOTA_BYTES/.test(msg)) return new StoreError('quota', 'Сховище синхронізації заповнене. Експортуйте дані та видаліть старі записи.');
  if (/MAX_WRITE_OPERATIONS/.test(msg)) return new StoreError('rate_limit', 'Забагато змін за короткий час. Спробуйте за хвилину.');
  return new StoreError('storage', `Не вдалося зберегти: ${msg}`);
}

/* ------------------------------------------------------------------ CSV */

export function toCSV(entries) {
  const esc = (s) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = ['date,amount,note'];
  for (const e of entries) lines.push(`${e.date},${(e.amount / 100).toFixed(2)},${esc(e.note ?? '')}`);
  return lines.join('\n') + '\n';
}

export function fromCSV(text) {
  const rows = parseCSV(text.replace(/^﻿/, ''));
  const header = rows.shift()?.map((h) => h.trim().toLowerCase()) ?? [];
  const di = header.indexOf('date');
  const ai = header.indexOf('amount');
  const ni = header.indexOf('note');
  if (di < 0 || ai < 0) throw new StoreError('bad_file', 'У CSV мають бути колонки date та amount');
  return rows
    .filter((r) => r.some((c) => c.trim()))
    .map((r, i) => {
      const amount = Math.round(parseFloat(String(r[ai]).replace(',', '.')) * 100);
      if (!isValidISO(r[di]?.trim()) || !(amount > 0)) throw new StoreError('bad_file', `Помилка в рядку ${i + 2} CSV`);
      return { date: r[di].trim(), amount, note: ni >= 0 ? r[ni] ?? '' : '' };
    });
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
