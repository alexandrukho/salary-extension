// Pure business logic: pay periods, rates, totals, forecast, statistics.
// No browser APIs here — everything is unit-tested in tests/calc.test.js.

import { iso, parse, addDays, diffDays, daysInMonth, shiftMonth, pad } from './dates.js';

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  periodStartDay: 26, // period = 26th of previous month … 25th of this month
  payDay: 25,
  // Rate tiers by history: each set applies from period `from` onwards.
  // A tier applies when the period's gross is strictly greater than `above` (cents).
  rateHistory: [
    {
      from: '2000-01',
      tiers: [
        { above: 0, pct: 40 },
        { above: 200000, pct: 50 },
      ],
    },
  ],
  overrides: {}, // { 'YYYY-MM': pct } – manual rate for one period
});

/* ---------------------------------------------------------------- periods */

/**
 * A period is identified by the month it ends in ('YYYY-MM').
 * With startDay = 26 the period '2026-12' runs 2026-11-26 … 2026-12-25.
 * With startDay = 1 it is simply the calendar month.
 */
export function periodById(id, startDay) {
  const [y, m] = id.split('-').map(Number);
  const start = startDay <= 1 ? iso(y, m, 1) : iso(y, m - 1, startDay);
  const end = startDay <= 1 ? iso(y, m, daysInMonth(y, m)) : iso(y, m, startDay - 1);
  return { id, start, end, days: diffDays(start, end) + 1 };
}

export function periodIdOf(date, startDay) {
  const { y, m, d } = parse(date);
  const id = `${y}-${pad(m)}`;
  return startDay > 1 && d >= startDay ? shiftMonth(id, 1) : id;
}

export const periodOf = (date, startDay) => periodById(periodIdOf(date, startDay), startDay);

/** Pay-out date: the first `payDay` on or after the period end. */
export function payoutDate(period, payDay) {
  let { y, m } = parse(period.end);
  for (let i = 0; i < 2; i++) {
    const candidate = iso(y, m, Math.min(payDay, daysInMonth(y, m)));
    if (candidate >= period.end) return candidate;
    ({ y, m } = parse(iso(y, m + 1, 1)));
  }
  return period.end;
}

/* ------------------------------------------------------------------ rates */

export function tiersFor(periodId, settings) {
  const history = [...settings.rateHistory].sort((a, b) => a.from.localeCompare(b.from));
  let found = history[0];
  for (const h of history) if (h.from <= periodId) found = h;
  return [...found.tiers].sort((a, b) => a.above - b.above);
}

/** Rate for a given gross: the highest tier whose threshold is strictly exceeded. */
export function rateForGross(grossCents, tiers) {
  let tier = tiers[0];
  for (const t of tiers) if (grossCents > t.above) tier = t;
  return tier.pct;
}

/** Next tier above the current gross, with the amount still needed to reach it. */
export function nextTier(grossCents, tiers) {
  const t = tiers.find((x) => x.above >= grossCents && x !== tiers[0]);
  if (!t) return null;
  return { ...t, remaining: t.above - grossCents + 1 };
}

export function rateInfo(periodId, grossCents, settings) {
  const override = settings.overrides?.[periodId];
  const tiers = tiersFor(periodId, settings);
  if (override != null) return { pct: override, overridden: true, tiers, next: null };
  return { pct: rateForGross(grossCents, tiers), overridden: false, tiers, next: nextTier(grossCents, tiers) };
}

export const salaryOf = (grossCents, pct) => Math.round((grossCents * pct) / 100);

/* --------------------------------------------------------------- totals */

export function inRange(entries, start, end) {
  return entries.filter((e) => e.date >= start && e.date <= end);
}

export function sumByDay(entries) {
  const map = new Map();
  for (const e of entries) map.set(e.date, (map.get(e.date) ?? 0) + e.amount);
  return map;
}

export const sum = (entries) => entries.reduce((s, e) => s + e.amount, 0);

/** Snapshot of one period: gross, rate, salary, threshold progress. */
export function periodSummary(entries, periodId, settings) {
  const period = periodById(periodId, settings.periodStartDay);
  const list = inRange(entries, period.start, period.end);
  const gross = sum(list);
  const rate = rateInfo(periodId, gross, settings);
  return {
    period,
    payout: payoutDate(period, settings.payDay),
    entries: list,
    gross,
    pct: rate.pct,
    overridden: rate.overridden,
    next: rate.next,
    salary: salaryOf(gross, rate.pct),
  };
}

/* ------------------------------------------------------------- forecast */

/**
 * Forecast for the period that contains `today`, based on the average of the
 * last 7 calendar days (days without entries count as 0).
 *
 * If today already has entries, the window ends today and today counts as done;
 * otherwise the window ends yesterday and today is still ahead.
 * Before 7 days of history exist, the average uses the days since the first entry.
 */
export function forecast(entries, today, settings) {
  const periodId = periodIdOf(today, settings.periodStartDay);
  const summary = periodSummary(entries, periodId, settings);
  const { period } = summary;

  const hasToday = entries.some((e) => e.date === today);
  const windowEnd = hasToday ? today : addDays(today, -1);
  let windowStart = addDays(windowEnd, -6);

  const first = entries.reduce((min, e) => (min && min < e.date ? min : e.date), null);
  let days = 7;
  let lowData = false;
  if (!first || first > windowEnd) {
    days = 0;
    lowData = true;
  } else if (first > windowStart) {
    windowStart = first;
    days = diffDays(first, windowEnd) + 1;
    lowData = true;
  }

  const windowGross = days ? sum(inRange(entries, windowStart, windowEnd)) : 0;
  const avgDaily = days ? Math.round(windowGross / days) : 0;
  const remainingDays = Math.max(0, diffDays(windowEnd < period.start ? addDays(period.start, -1) : windowEnd, period.end));
  const projectedGross = summary.gross + avgDaily * remainingDays;
  const rate = rateInfo(periodId, projectedGross, settings);

  return {
    summary,
    avgDaily,
    windowDays: days,
    lowData,
    remainingDays,
    weekGross: avgDaily * 7,
    projectedGross,
    projectedPct: rate.pct,
    projectedSalary: salaryOf(projectedGross, rate.pct),
  };
}

/* ----------------------------------------------------------- statistics */

/** Per-day series and key figures for one period, up to `today` for the elapsed part. */
export function periodStats(entries, periodId, settings, today) {
  const s = periodSummary(entries, periodId, settings);
  const byDay = sumByDay(s.entries);
  const days = [];
  for (let d = s.period.start; d <= s.period.end; d = addDays(d, 1)) {
    const gross = byDay.get(d) ?? 0;
    days.push({ date: d, gross, salary: salaryOf(gross, s.pct), future: d > today });
  }
  const elapsed = days.filter((d) => !d.future);
  const worked = elapsed.filter((d) => d.gross > 0);
  const best = worked.reduce((b, d) => (!b || d.gross > b.gross ? d : b), null);
  return {
    ...s,
    days,
    elapsedDays: elapsed.length,
    workedDays: worked.length,
    daysOff: elapsed.length - worked.length,
    avgPerElapsedDay: elapsed.length ? Math.round(s.gross / elapsed.length) : 0,
    avgPerWorkedDay: worked.length ? Math.round(s.gross / worked.length) : 0,
    best,
  };
}

/** Summaries for every period that has entries, newest first. */
export function periodHistory(entries, settings) {
  const ids = new Set(entries.map((e) => periodIdOf(e.date, settings.periodStartDay)));
  return [...ids].sort().reverse().map((id) => periodSummary(entries, id, settings));
}

/** Saves new tiers so they apply from `periodId` on; earlier periods keep their old rates. */
export function withNewTiers(settings, periodId, tiers) {
  const history = settings.rateHistory.filter((h) => h.from < periodId);
  history.push({ from: periodId, tiers: [...tiers].sort((a, b) => a.above - b.above) });
  return { ...settings, rateHistory: history };
}
