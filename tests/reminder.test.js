import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextReminderAt, shouldRemind, normalizeReminder, STALE_AFTER_MS } from '../src/core/reminder.js';

test('next reminder: later today, or tomorrow once the time has passed', () => {
  const morning = new Date(2026, 11, 12, 9, 0);
  assert.equal(nextReminderAt(morning, '20:00'), new Date(2026, 11, 12, 20, 0).getTime());
  const evening = new Date(2026, 11, 12, 20, 0);
  assert.equal(nextReminderAt(evening, '20:00'), new Date(2026, 11, 13, 20, 0).getTime());
  const nye = new Date(2026, 11, 31, 23, 0);
  assert.equal(nextReminderAt(nye, '20:30'), new Date(2027, 0, 1, 20, 30).getTime());
});

test('remind only when today has no entries and the alarm is not stale', () => {
  const now = new Date(2026, 11, 12, 20, 0).getTime();
  const base = { today: '2026-12-12', scheduledTime: now, now };
  assert.equal(shouldRemind({ ...base, entries: [] }), true);
  assert.equal(shouldRemind({ ...base, entries: [{ date: '2026-12-11' }] }), true);
  assert.equal(shouldRemind({ ...base, entries: [{ date: '2026-12-12' }] }), false);
  assert.equal(shouldRemind({ ...base, entries: [], now: now + STALE_AFTER_MS + 1 }), false);
});

test('reminder settings are validated', () => {
  assert.deepEqual(normalizeReminder(undefined), { enabled: true, time: '20:00' });
  assert.deepEqual(normalizeReminder({ enabled: false, time: '21:15' }), { enabled: false, time: '21:15' });
  assert.deepEqual(normalizeReminder({ enabled: 'yes', time: '25:00' }), { enabled: true, time: '20:00' });
});
