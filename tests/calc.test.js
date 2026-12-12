import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS as S, periodById, periodIdOf, payoutDate, rateForGross, nextTier,
  periodSummary, forecast, periodStats, periodHistory, withNewTiers, tiersFor,
} from '../src/core/calc.js';

const e = (date, dollars, id = date + dollars) => ({ id, date, amount: Math.round(dollars * 100), note: '' });

test('period 26→25: boundaries and ids', () => {
  assert.deepEqual(periodById('2026-12', 26), { id: '2026-12', start: '2026-11-26', end: '2026-12-25', days: 30 });
  assert.deepEqual(periodById('2026-01', 26), { id: '2026-01', start: '2025-12-26', end: '2026-01-25', days: 31 });
  assert.equal(periodIdOf('2026-12-25', 26), '2026-12');
  assert.equal(periodIdOf('2026-12-26', 26), '2027-01'); // year rollover
  assert.equal(periodIdOf('2026-11-26', 26), '2026-12');
  assert.equal(periodById('2027-03', 26).start, '2027-02-26'); // short February
});

test('calendar-month periods when startDay = 1', () => {
  assert.deepEqual(periodById('2028-02', 1), { id: '2028-02', start: '2028-02-01', end: '2028-02-29', days: 29 });
  assert.equal(periodIdOf('2026-12-31', 1), '2026-12');
});

test('payout date is the first payDay on or after the period end', () => {
  assert.equal(payoutDate(periodById('2026-12', 26), 25), '2026-12-25');
  assert.equal(payoutDate(periodById('2026-12', 1), 25), '2027-01-25');
  assert.equal(payoutDate(periodById('2026-02', 1), 31), '2026-02-28');
});

test('rate tiers: strictly greater than threshold', () => {
  const tiers = S.rateHistory[0].tiers;
  assert.equal(rateForGross(0, tiers), 40);
  assert.equal(rateForGross(200000, tiers), 40); // exactly $2000 → 40%
  assert.equal(rateForGross(200001, tiers), 50);
  assert.deepEqual(nextTier(190000, tiers), { above: 200000, pct: 50, remaining: 10001 });
  assert.equal(nextTier(250000, tiers), null);
});

test('salary applies the tier rate to the whole period gross', () => {
  const entries = [e('2026-12-01', 1500), e('2026-12-02', 1000)];
  const s = periodSummary(entries, '2026-12', S);
  assert.equal(s.gross, 250000);
  assert.equal(s.pct, 50);
  assert.equal(s.salary, 125000);
  const low = periodSummary([e('2026-12-01', 1900)], '2026-12', S);
  assert.equal(low.salary, 76000);
});

test('entries outside the period are ignored', () => {
  const entries = [e('2026-11-25', 100), e('2026-11-26', 10), e('2026-12-25', 20), e('2026-12-26', 1000)];
  assert.equal(periodSummary(entries, '2026-12', S).gross, 3000);
});

test('manual override wins over tiers', () => {
  const settings = { ...S, overrides: { '2026-12': 45 } };
  const s = periodSummary([e('2026-12-01', 3000)], '2026-12', settings);
  assert.equal(s.pct, 45);
  assert.equal(s.overridden, true);
  assert.equal(s.salary, 135000);
});

test('rate history: new tiers do not rewrite past periods', () => {
  const settings = withNewTiers(S, '2027-01', [{ above: 0, pct: 30 }]);
  assert.equal(tiersFor('2026-12', settings)[0].pct, 40);
  assert.equal(tiersFor('2027-01', settings)[0].pct, 30);
  assert.equal(tiersFor('2027-05', settings)[0].pct, 30);
  // replacing the tiers for the same period does not duplicate history
  const again = withNewTiers(settings, '2027-01', [{ above: 0, pct: 35 }]);
  assert.equal(again.rateHistory.length, 2);
  assert.equal(tiersFor('2027-01', again)[0].pct, 35);
});

test('forecast: 7 calendar days, today already worked', () => {
  // period 2026-11-26 … 2026-12-25, today 2026-12-12
  const entries = [];
  for (let d = 26; d <= 30; d++) entries.push(e(`2026-11-${d}`, 30));
  for (let d = 1; d <= 12; d++) entries.push(e(`2026-12-${String(d).padStart(2, '0')}`, 40));
  const f = forecast(entries, '2026-12-12', S);
  assert.equal(f.summary.gross, 5 * 3000 + 12 * 4000); // 630 $
  assert.equal(f.avgDaily, 4000);
  assert.equal(f.windowDays, 7);
  assert.equal(f.lowData, false);
  assert.equal(f.remainingDays, 13); // 13 … 25
  assert.equal(f.projectedGross, 63000 + 13 * 4000); // 1150 $
  assert.equal(f.projectedPct, 40);
  assert.equal(f.projectedSalary, 46000);
  assert.equal(f.weekGross, 28000);
});

test('forecast: today not yet entered counts as remaining; day off counts as 0', () => {
  const entries = [];
  for (let d = 5; d <= 11; d++) if (d !== 8) entries.push(e(`2026-12-${String(d).padStart(2, '0')}`, 70));
  const f = forecast(entries, '2026-12-12', S);
  assert.equal(f.windowDays, 7); // 5 … 11, the 8th is a day off
  assert.equal(f.avgDaily, Math.round((6 * 7000) / 7)); // 60 $
  assert.equal(f.remainingDays, 14); // 12 … 25
  assert.equal(f.projectedGross, 42000 + 14 * 6000);
});

test('forecast crosses the 2000 $ threshold → projected rate 50%', () => {
  const entries = [];
  for (let d = 1; d <= 10; d++) entries.push(e(`2026-12-${String(d).padStart(2, '0')}`, 100));
  const f = forecast(entries, '2026-12-10', S);
  assert.equal(f.summary.pct, 40);
  assert.equal(f.projectedGross, 100000 + 15 * 10000);
  assert.equal(f.projectedPct, 50);
  assert.equal(f.projectedSalary, 125000);
});

test('forecast with little data uses days since the first entry', () => {
  const f = forecast([e('2026-12-10', 50), e('2026-12-12', 40)], '2026-12-12', S);
  assert.equal(f.windowDays, 3);
  assert.equal(f.lowData, true);
  assert.equal(f.avgDaily, 3000);
});

test('forecast with no data at all', () => {
  const f = forecast([], '2026-12-12', S);
  assert.equal(f.avgDaily, 0);
  assert.equal(f.projectedGross, 0);
  assert.equal(f.lowData, true);
});

test('forecast on the first day of a new period, before entering anything', () => {
  const entries = [];
  for (let d = 19; d <= 25; d++) entries.push(e(`2026-12-${d}`, 50));
  const f = forecast(entries, '2026-12-26', S);
  assert.equal(f.summary.period.id, '2027-01');
  assert.equal(f.summary.gross, 0);
  assert.equal(f.remainingDays, 31); // 26 Dec … 25 Jan
  assert.equal(f.projectedGross, 31 * 5000);
});

test('period stats: worked days, days off, best day, future days', () => {
  const entries = [e('2026-11-26', 20), e('2026-11-27', 45), e('2026-11-27', 5), e('2026-11-29', 30)];
  const st = periodStats(entries, '2026-12', S, '2026-11-29');
  assert.equal(st.days.length, 30);
  assert.equal(st.elapsedDays, 4);
  assert.equal(st.workedDays, 3);
  assert.equal(st.daysOff, 1);
  assert.equal(st.best.date, '2026-11-27');
  assert.equal(st.best.gross, 5000);
  assert.equal(st.avgPerWorkedDay, Math.round(10000 / 3));
  assert.equal(st.days.filter((d) => d.future).length, 26);
});

test('period history is newest first', () => {
  const h = periodHistory([e('2026-10-01', 10), e('2026-12-01', 10), e('2026-11-30', 10)], S);
  assert.deepEqual(h.map((x) => x.period.id), ['2026-12', '2026-10']);
});
