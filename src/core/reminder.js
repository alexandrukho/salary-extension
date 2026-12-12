// Evening reminder logic, kept pure for unit tests.

export const DEFAULT_REMINDER = Object.freeze({ enabled: true, time: '20:00' });
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A reminder fired this late (e.g. Chrome was closed all evening) is skipped. */
export const STALE_AFTER_MS = 3 * 60 * 60 * 1000;

export function normalizeReminder(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : DEFAULT_REMINDER.enabled,
    time: typeof r.time === 'string' && TIME_RE.test(r.time) ? r.time : DEFAULT_REMINDER.time,
  };
}

/** Next local moment at "HH:MM" strictly after `now`, as epoch ms. */
export function nextReminderAt(now, time) {
  const [hh, mm] = time.split(':').map(Number);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
  if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/**
 * Decides whether a fired alarm should show a notification:
 * only if it is not stale and nothing has been entered for today yet.
 */
export function shouldRemind({ entries, today, scheduledTime, now }) {
  if (now - scheduledTime > STALE_AFTER_MS) return false;
  return !entries.some((e) => e.date === today);
}
