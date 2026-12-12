// Date helpers working on local calendar dates as 'YYYY-MM-DD' strings.
// All arithmetic goes through UTC day numbers, so DST shifts never break it.

const DAY_MS = 86400000;

export const pad = (n) => String(n).padStart(2, '0');

/** Builds an ISO date; out-of-range month/day values are normalized (e.g. month 0 → December of previous year). */
export function iso(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function parse(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export function isValidISO(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parse(s);
  return iso(y, m, d) === s;
}

export const dayNum = (s) => {
  const { y, m, d } = parse(s);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};

export function fromDayNum(n) {
  const dt = new Date(n * DAY_MS);
  return iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export const addDays = (s, k) => fromDayNum(dayNum(s) + k);
/** Number of days from a to b (b - a). */
export const diffDays = (a, b) => dayNum(b) - dayNum(a);
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthKey = (s) => s.slice(0, 7);

/** Today in the user's local time zone. */
export function todayISO(now = new Date()) {
  return iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Shifts a 'YYYY-MM' month id by k months. */
export function shiftMonth(id, k) {
  const [y, m] = id.split('-').map(Number);
  return iso(y, m + k, 1).slice(0, 7);
}

/** Day of week, 0 = Monday … 6 = Sunday. */
export const weekday = (s) => (new Date(dayNum(s) * DAY_MS).getUTCDay() + 6) % 7;
