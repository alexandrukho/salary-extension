import {
  periodIdOf, periodById, periodStats, periodHistory, forecast, tiersFor, withNewTiers, salaryOf,
} from '../core/calc.js';
import { shiftMonth, addDays } from '../core/dates.js';
import { fmt, fmtPct, fmtWhole, parseAmount, parsePct, centsToInput } from '../core/money.js';
import { toCSV, fromCSV, QUOTA_BYTES } from '../core/store.js';
import { h, icon, replace, toast, ask, dayMonth, dayMonthShort, relativeDay, periodTitle, plural } from '../ui/dom.js';
import { connect, entryForm, entryRow, money, reportError } from '../ui/shared.js';
import { dailyChart } from '../ui/chart.js';

const view = document.getElementById('view');
const tabs = [...document.querySelectorAll('[data-tab]')];
let app;
let route = { tab: 'overview', period: null };
let entriesForm;

/* ---------------------------------------------------------------- routing */

function parseHash() {
  const [tab, period] = location.hash.slice(1).split('/');
  return {
    tab: ['overview', 'entries', 'settings'].includes(tab) ? tab : 'overview',
    period: /^\d{4}-\d{2}$/.test(period ?? '') ? period : null,
  };
}
function go(tab, period = route.period) {
  const current = periodIdOf(app.state.today, app.state.settings.periodStartDay);
  const p = period && period !== current && tab !== 'settings' ? `/${period}` : '';
  location.hash = `${tab}${p}`;
}
window.addEventListener('hashchange', () => {
  route = parseHash();
  render(true);
});
tabs.forEach((t) => t.addEventListener('click', () => go(t.dataset.tab)));
document.addEventListener('keydown', (ev) => {
  if (ev.target.closest('input, textarea, [contenteditable]') || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.key === '1') go('overview');
  if (ev.key === '2') go('entries');
  if (ev.key === '3') go('settings');
  if (route.tab !== 'settings' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
    go(route.tab, shiftMonth(currentPeriod(), ev.key === 'ArrowLeft' ? -1 : 1));
  }
});

const currentPeriod = () => route.period ?? periodIdOf(app.state.today, app.state.settings.periodStartDay);

/* ----------------------------------------------------------------- render */

let settingsDirty = false;

function render(navigated = false) {
  tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === route.tab)));
  document.title = { overview: 'Огляд', entries: 'Записи', settings: 'Налаштування' }[route.tab] + ' — Зарплата';
  if (route.tab === 'settings') {
    if (navigated || !settingsDirty) replace(view, settingsView());
  } else if (route.tab === 'entries') {
    replace(view, entriesView());
  } else {
    replace(view, overviewView());
  }
  view.removeAttribute('aria-busy');
  if (navigated) window.scrollTo({ top: 0 });
}

function periodNav(pid) {
  const { state } = app;
  const p = periodById(pid, state.settings.periodStartDay);
  const current = periodIdOf(state.today, state.settings.periodStartDay);
  return h(
    'div.period-nav',
    h(
      'div',
      h('h1', periodTitle(pid)),
      h('div.sub', `${dayMonthShort(p.start)} – ${dayMonthShort(p.end)}`, pid === current ? ' · поточний період' : ''),
    ),
    h(
      'div.ctrls',
      pid !== current && h('button.btn.small.secondary', { type: 'button', onclick: () => go(route.tab, null) }, 'Поточний'),
      h('button.icon-btn', { type: 'button', 'aria-label': 'Попередній період', title: 'Попередній період (←)', onclick: () => go(route.tab, shiftMonth(pid, -1)) }, icon('left', 18)),
      h('button.icon-btn', { type: 'button', 'aria-label': 'Наступний період', title: 'Наступний період (→)', onclick: () => go(route.tab, shiftMonth(pid, 1)) }, icon('right', 18)),
    ),
  );
}

/* --------------------------------------------------------------- overview */

function overviewView() {
  const { state } = app;
  const pid = currentPeriod();
  const current = periodIdOf(state.today, state.settings.periodStartDay);
  const st = periodStats(state.entries, pid, state.settings, state.today);
  const isCurrent = pid === current;
  const isPast = pid < current;
  const f = isCurrent ? forecast(state.entries, state.today, state.settings) : null;

  const kpi = (label, value, foot, primary = false) => h('section.card.kpi', { class: primary ? 'primary' : '' }, h('div.eyebrow', label), value, h('div.foot', foot));
  const rateBadge = h('span.badge', { class: st.overridden ? 'orange' : 'accent' }, fmtPct(st.pct), st.overridden ? ' вручну' : '');

  const kpis = h(
    'div.kpis',
    kpi(isPast ? 'Зарплата' : 'Зарплата на сьогодні', money(st.salary, 'l'), [rateBadge, isPast ? `виплата ${dayMonth(st.payout)}` : `від ${fmt(st.gross)}`], true),
    kpi('Брудними', money(st.gross, 'l'), `${st.workedDays} ${plural(st.workedDays, ['робочий день', 'робочі дні', 'робочих днів'])}`),
    f
      ? kpi('Прогноз зарплати', money(f.projectedSalary, 'l'), [
          `≈ ${fmt(f.projectedGross)} брудними`,
          f.projectedPct !== st.pct && h('span.badge.green', icon('arrowUp', 12), fmtPct(f.projectedPct)),
        ])
      : kpi(isPast ? 'Середнє за робочий день' : 'Прогноз', isPast ? money(st.avgPerWorkedDay, 'l') : h('span.figure.figure-l.faint', '—'), isPast ? 'брудними' : 'для майбутніх періодів немає'),
    f
      ? kpi('Середнє за 7 днів', money(f.avgDaily, 'l'), f.lowData ? `за ${f.windowDays} ${plural(f.windowDays, ['день', 'дні', 'днів'])}, мало даних` : `≈ ${fmt(f.weekGross)} за тиждень`)
      : kpi('Найкращий день', money(st.best?.gross ?? 0, 'l'), st.best ? relativeDay(st.best.date, state.today) : 'немає записів'),
  );

  const parts = [periodNav(pid), kpis];

  if (isCurrent && st.next) {
    const jump = salaryOf(st.next.above + 1, st.next.pct) - salaryOf(st.next.above + 1, st.pct);
    parts.push(
      h(
        'section.card.threshold-card',
        h('div.row', h('strong', `Ще ${fmt(st.next.remaining)} до ставки ${fmtPct(st.next.pct)}`), h('span.muted', `після ${fmtWhole(st.next.above)} брудними зарплата зросте на ~${fmtWhole(jump)}`)),
        h('div.progress', { role: 'progressbar', 'aria-valuenow': Math.round((st.gross / st.next.above) * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: { width: `${Math.min(100, (st.gross / st.next.above) * 100)}%` } })),
        f && f.projectedGross > st.next.above
          ? h('div.muted', { style: { fontSize: '12px' } }, `За поточного темпу ви перетнете поріг приблизно ${dayMonth(crossDate(st, f))}.`)
          : f && f.avgDaily > 0
            ? h('div.muted', { style: { fontSize: '12px' } }, `Для порогу потрібно в середньому ${fmt(Math.ceil(st.next.remaining / Math.max(1, f.remainingDays)))} на день до кінця періоду.`)
            : null,
      ),
    );
  }

  parts.push(
    h(
      'section.card.chart-card',
      h(
        'div.head',
        h('h2.card-title', { style: { margin: 0 } }, 'По днях'),
        h('div.legend', h('span', h('i.l-share'), 'Ваша частка'), h('span', h('i.l-gross'), 'Брудними'), f?.avgDaily ? h('span', h('i.l-avg'), 'Середнє за 7 днів') : null),
      ),
      st.entries.length
        ? dailyChart({ days: st.days, pct: st.pct, today: state.today, avg: f?.avgDaily ?? 0 })
        : emptyState('chart', 'Немає записів за цей період', 'Додайте заробіток у popup розширення або на вкладці «Записи».'),
    ),
  );

  if (st.entries.length) {
    parts.push(
      h(
        'section.card.facts',
        fact(`${st.workedDays}`, plural(st.workedDays, ['робочий день', 'робочі дні', 'робочих днів'])),
        fact(`${st.daysOff}`, plural(st.daysOff, ['вихідний', 'вихідні', 'вихідних'])),
        fact(fmt(st.avgPerWorkedDay), 'середнє за робочий день'),
        fact(st.best ? fmt(st.best.gross) : '—', st.best ? `найкращий день · ${dayMonth(st.best.date)}` : 'найкращий день'),
      ),
    );
  }

  const history = periodHistory(state.entries, state.settings).slice(0, 12);
  if (history.length) {
    parts.push(
      h(
        'section.card',
        h('h2.card-title', 'Історія періодів'),
        h(
          'table.history',
          h('thead', h('tr', h('th', 'Період'), h('th', 'Брудними'), h('th', 'Ставка'), h('th', 'Зарплата'))),
          h(
            'tbody',
            history.map((s) =>
              h(
                'tr.link',
                { class: s.period.id === pid ? 'current' : '', tabindex: 0, onclick: () => go('overview', s.period.id), onkeydown: (ev) => ev.key === 'Enter' && go('overview', s.period.id) },
                h('td', periodTitle(s.period.id), s.period.id === current ? h('span.badge', { style: { marginLeft: '8px' } }, 'зараз') : null),
                h('td', fmt(s.gross)),
                h('td', fmtPct(s.pct)),
                h('td.salary', fmt(s.salary)),
              ),
            ),
          ),
        ),
      ),
    );
  }
  return parts;
}

/** Day on which, at the 7-day average pace, the period gross passes the next threshold. */
function crossDate(st, f) {
  const { today } = app.state;
  const doneToday = st.entries.some((e) => e.date === today);
  const from = doneToday ? today : addDays(today, -1);
  const date = addDays(from, Math.ceil(st.next.remaining / Math.max(1, f.avgDaily)));
  return date > st.period.end ? st.period.end : date;
}

const fact = (v, k) => h('div.fact', h('div.v', v), h('div.k', k));

function emptyState(iconName, title, text) {
  return h('div.empty', icon(iconName, 36), h('strong', title), h('div', text));
}

/* ---------------------------------------------------------------- entries */

function entriesView() {
  const { state } = app;
  const pid = currentPeriod();
  const st = periodStats(state.entries, pid, state.settings, state.today);

  entriesForm ??= entryForm(app);
  entriesForm.sync();

  const groups = new Map();
  for (const e of [...st.entries].reverse()) {
    if (!groups.has(e.date)) groups.set(e.date, []);
    groups.get(e.date).push(e);
  }

  const list = groups.size
    ? [...groups].map(([date, items]) => {
        const total = items.reduce((s, e) => s + e.amount, 0);
        return [
          h('div.day-head', h('span', relativeDay(date, state.today)), items.length > 1 && h('span.num', `разом ${fmt(total)} · ваша частка ${fmt(salaryOf(total, st.pct))}`)),
          h('ul.list', items.map((e) => entryRow(app, e, { pct: st.pct }))),
        ];
      })
    : h('section.card', emptyState('tray', 'Записів поки немає', 'Додайте перший заробіток у формі ліворуч.'));

  return [
    periodNav(pid),
    h(
      'div.entries-layout',
      h(
        'aside',
        h('section.card', h('h2.card-title', 'Додати заробіток'), entriesForm),
        h(
          'section.card.mini-summary',
          h('div', h('div.eyebrow', 'Брудними'), money(st.gross, 'm')),
          h('div', h('div.eyebrow', `Зарплата · ${fmtPct(st.pct)}`), money(st.salary, 'm')),
        ),
        h('p.tip-text', 'Двічі клацніть запис, щоб змінити. ', h('kbd', 'Enter'), ' — зберегти, ', h('kbd', 'Esc'), ' — скасувати. ', h('kbd', '←'), ' ', h('kbd', '→'), ' — періоди.'),
      ),
      h('div', list),
    ),
  ];
}

/* --------------------------------------------------------------- settings */

function settingsView() {
  const { state, store } = app;
  const current = periodIdOf(state.today, state.settings.periodStartDay);
  const tiers = tiersFor(current, state.settings).map((t) => ({ ...t }));
  settingsDirty = false;

  /* rate tiers ------------------------------------------------------------ */
  const tierList = h('ul.list');
  const saveBar = h('div.save-bar', { hidden: true });
  const markDirty = () => {
    settingsDirty = true;
    saveBar.hidden = false;
  };

  function renderTiers() {
    replace(
      tierList,
      tiers.map((t, i) => {
        const pct = h('input.field.small', { type: 'text', inputmode: 'decimal', value: String(t.pct).replace('.', ','), 'aria-label': i ? 'Ставка після порогу, %' : 'Базова ставка, %' });
        pct.oninput = () => {
          const v = parsePct(pct.value);
          pct.classList.toggle('invalid', v == null);
          if (v != null) t.pct = v;
          markDirty();
        };
        if (i === 0) {
          return h('li', h('div.row-label', 'Базова ставка', h('small', 'Діє, поки брудними не більше першого порогу')), h('span.unit', pct, '%'));
        }
        const above = h('input.field.small', { type: 'text', inputmode: 'decimal', value: centsToInput(t.above), 'aria-label': 'Поріг брудними, $' });
        above.oninput = () => {
          const v = parseAmount(above.value);
          above.classList.toggle('invalid', v == null);
          if (v != null) t.above = v;
          markDirty();
        };
        return h(
          'li',
          h('div.row-label', 'Якщо брудними більше'),
          h('span.unit', above, '$', h('span.tier-arrow', '→'), pct, '%'),
          h('button.icon-btn.danger', { type: 'button', 'aria-label': 'Видалити поріг', title: 'Видалити поріг', onclick: () => { tiers.splice(i, 1); markDirty(); renderTiers(); } }, icon('trash')),
        );
      }),
      h('li', h('button.btn-plain', { type: 'button', onclick: () => {
        const last = tiers[tiers.length - 1];
        tiers.push({ above: (tiers.length > 1 ? last.above : 0) + 100000, pct: Math.min(100, last.pct + 5) });
        markDirty();
        renderTiers();
        tierList.querySelector('li:nth-last-child(2) input')?.focus();
      } }, icon('plus'), ' Додати поріг')),
    );
  }
  renderTiers();

  replace(
    saveBar,
    h('button.btn.secondary', { type: 'button', onclick: () => { settingsDirty = false; render(true); } }, 'Скасувати'),
    h('button.btn', { type: 'button', onclick: async () => {
      if (tierList.querySelector('.invalid')) return toast('Виправте поля, позначені червоним', { error: true });
      const sorted = [...tiers].sort((a, b) => a.above - b.above);
      const unique = new Set(sorted.map((t) => t.above));
      if (unique.size !== sorted.length) return toast('Два пороги не можуть мати однакову суму', { error: true });
      try {
        await store.saveSettings(withNewTiers(state.settings, current, sorted));
        settingsDirty = false;
        toast(`Ставки збережено — діють з періоду «${periodTitle(current)}»`);
      } catch (err) {
        reportError(err);
      }
    } }, 'Зберегти ставки'),
  );

  /* override ---------------------------------------------------------------- */
  const ov = state.settings.overrides[current];
  const ovInput = h('input.field.small', { type: 'text', inputmode: 'decimal', value: ov != null ? String(ov).replace('.', ',') : '', placeholder: '45', disabled: ov == null, 'aria-label': 'Ставка вручну, %' });
  const ovSwitch = h('input', { type: 'checkbox', role: 'switch', checked: ov != null, 'aria-label': 'Задати ставку вручну' });
  async function saveOverride() {
    const overrides = { ...state.settings.overrides };
    if (ovSwitch.checked) {
      const v = parsePct(ovInput.value);
      ovInput.classList.toggle('invalid', v == null);
      if (v == null) return;
      overrides[current] = v;
    } else {
      delete overrides[current];
    }
    try {
      await store.saveSettings({ ...state.settings, overrides });
      toast(ovSwitch.checked ? `Ставка ${fmtPct(overrides[current])} для періоду «${periodTitle(current)}»` : 'Повернуто ставку за порогами');
    } catch (err) {
      reportError(err);
    }
  }
  ovSwitch.onchange = () => {
    ovInput.disabled = !ovSwitch.checked;
    if (ovSwitch.checked) {
      if (!ovInput.value) ovInput.value = String(tiers[0].pct).replace('.', ',');
      ovInput.focus();
    }
    saveOverride();
  };
  ovInput.onchange = saveOverride;

  /* period ----------------------------------------------------------------- */
  const startDay = h('input.field.small', { type: 'number', min: 1, max: 28, value: state.settings.periodStartDay, 'aria-label': 'День початку періоду' });
  const payDay = h('input.field.small', { type: 'number', min: 1, max: 31, value: state.settings.payDay, 'aria-label': 'День виплати' });
  async function savePeriod() {
    const sd = Number(startDay.value);
    const pd = Number(payDay.value);
    const okS = Number.isInteger(sd) && sd >= 1 && sd <= 28;
    const okP = Number.isInteger(pd) && pd >= 1 && pd <= 31;
    startDay.classList.toggle('invalid', !okS);
    payDay.classList.toggle('invalid', !okP);
    if (!okS || !okP) return;
    try {
      await store.saveSettings({ ...state.settings, periodStartDay: sd, payDay: pd });
      toast('Період оновлено');
    } catch (err) {
      reportError(err);
    }
  }
  startDay.onchange = savePeriod;
  payDay.onchange = savePeriod;
  const p = periodById(current, state.settings.periodStartDay);

  /* reminder --------------------------------------------------------------- */
  const rem = state.settings.reminder;
  const remSwitch = h('input', { type: 'checkbox', role: 'switch', checked: rem.enabled, 'aria-label': 'Нагадувати ввечері' });
  const remTime = h('input.field.small.time-field', { type: 'time', value: rem.time, disabled: !rem.enabled, 'aria-label': 'Час нагадування' });
  async function saveReminder() {
    remTime.disabled = !remSwitch.checked;
    if (!remTime.value) return remTime.classList.add('invalid');
    remTime.classList.remove('invalid');
    try {
      await store.saveSettings({ ...state.settings, reminder: { enabled: remSwitch.checked, time: remTime.value } });
      toast(remSwitch.checked ? `Нагадування щодня о ${remTime.value}` : 'Нагадування вимкнено');
    } catch (err) {
      reportError(err);
    }
  }
  remSwitch.onchange = saveReminder;
  remTime.onchange = saveReminder;
  async function testReminder() {
    const res = await chrome.runtime.sendMessage({ type: 'test-reminder' }).catch((err) => ({ error: String(err) }));
    if (res?.error) reportError(new Error(res.error));
    else toast('Пробне нагадування надіслано. Якщо його не видно — дозвольте сповіщення для Chrome у системі.');
  }

  /* sync & data -------------------------------------------------------------- */
  const usage = h('div.usage', h('div.row', h('span', 'Використано'), h('span.muted', '…')), h('div.progress', h('span', { style: { width: '0%' } })));
  store.usage().then((bytes) => {
    const pct = Math.min(100, (bytes / QUOTA_BYTES) * 100);
    replace(usage,
      h('div.row', h('span', 'Сховище синхронізації'), h('span.muted.num', `${(bytes / 1024).toFixed(1).replace('.', ',')} КБ з ${QUOTA_BYTES / 1024} КБ`)),
      h('div.progress', h('span', { style: { width: `${Math.max(1, pct)}%`, background: pct > 80 ? 'var(--orange)' : '' } })));
  });

  const fileInput = h('input', { type: 'file', accept: '.json,.csv,application/json,text/csv', hidden: true, onchange: () => importFile(fileInput) });

  return h(
    'div.settings',
    h('h1', 'Налаштування'),

    h('section',
      h('h2.list-header', 'Ставка'),
      tierList,
      h('p.list-footer', `Ставка залежить від загальної суми брудними за період і діє на всю суму. Зміни діють з періоду «${periodTitle(current)}», минулі періоди зберігають свої ставки.`),
      saveBar),

    h('section',
      h('h2.list-header', 'Ставка вручну'),
      h('ul.list',
        h('li', h('div.row-label', `Інша ставка для «${periodTitle(current)}»`, h('small', 'Замість порогів, лише для цього періоду')), h('label.switch', ovSwitch, h('span'))),
        h('li', h('div.row-label', 'Ставка'), h('span.unit', ovInput, '%')))),

    h('section',
      h('h2.list-header', 'Період і виплата'),
      h('ul.list',
        h('li', h('div.row-label', 'Період починається', h('small', 'з цього числа попереднього місяця')), h('span.unit', startDay, 'числа')),
        h('li', h('div.row-label', 'День виплати'), h('span.unit', payDay, 'числа'))),
      h('p.list-footer', `Зараз: ${dayMonth(p.start)} – ${dayMonth(p.end)}, виплата ${dayMonth(periodStats([], current, state.settings, state.today).payout)}. Якщо вказати 1 — період буде календарним місяцем.`)),

    h('section',
      h('h2.list-header', 'Нагадування'),
      h('ul.list',
        h('li', h('div.row-label', 'Нагадувати ввечері', h('small', 'Лише якщо за сьогодні ще немає жодного запису')), h('label.switch', remSwitch, h('span'))),
        h('li', h('div.row-label', 'Час'), remTime),
        h('li', h('div.row-label', 'Перевірити', h('small', 'Надіслати нагадування зараз')), h('button.btn.small.secondary', { type: 'button', onclick: testReminder }, 'Надіслати'))),
      h('p.list-footer', 'Нагадування приходить, коли Chrome відкритий. Якщо ви внесли заробіток на іншому пристрої, нагадування не буде. На Mac сповіщення Chrome мають бути дозволені в Системних параметрах → Сповіщення.')),

    h('section',
      h('h2.list-header', 'Синхронізація'),
      h('ul.list',
        h('li', icon('cloud', 20), h('div.row-label', 'Через Google-акаунт у Chrome', h('small', 'Увійдіть у Chrome тим самим акаунтом на кожному пристрої та ввімкніть синхронізацію розширень.'))),
        h('li', usage))),

    h('section',
      h('h2.list-header', 'Резервна копія'),
      h('ul.list',
        h('li', h('div.row-label', 'Експорт', h('small', 'JSON — повна копія з налаштуваннями, CSV — записи для Excel чи Numbers')),
          h('button.btn.small.secondary', { type: 'button', onclick: () => exportFile('json') }, icon('download'), 'JSON'),
          h('button.btn.small.secondary', { type: 'button', onclick: () => exportFile('csv') }, icon('download'), 'CSV')),
        h('li', h('div.row-label', 'Імпорт', h('small', 'З файлу JSON або CSV (колонки date, amount, note)')),
          h('button.btn.small.secondary', { type: 'button', onclick: () => fileInput.click() }, icon('upload'), 'Обрати файл'), fileInput))),

    h('section',
      h('ul.list',
        h('li', h('div.row-label', 'Видалити всі дані', h('small', 'Записи та налаштування на всіх синхронізованих пристроях')),
          h('button.btn-plain.danger', { type: 'button', onclick: clearAll }, 'Видалити…')))),
  );
}

async function exportFile(kind) {
  try {
    const data = await app.store.exportData();
    const stamp = app.state.today;
    const [content, type, name] =
      kind === 'csv'
        ? ['﻿' + toCSV(data.entries), 'text/csv', `zarplata-${stamp}.csv`]
        : [JSON.stringify(data, null, 2), 'application/json', `zarplata-${stamp}.json`];
    const url = URL.createObjectURL(new Blob([content], { type }));
    h('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`Експортовано ${data.entries.length} ${plural(data.entries.length, ['запис', 'записи', 'записів'])}`);
  } catch (err) {
    reportError(err);
  }
}

async function importFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const data = /\.csv$/i.test(file.name) ? { entries: fromCSV(text) } : JSON.parse(text);
    if (!Array.isArray(data?.entries)) throw Object.assign(new Error('Файл не схожий на резервну копію'), { code: 'bad_file' });
    const mode = await ask({
      title: `Імпортувати ${data.entries.length} ${plural(data.entries.length, ['запис', 'записи', 'записів'])}?`,
      text: '«Додати» збереже поточні записи. «Замінити все» видалить їх і залишить лише записи з файлу.',
      buttons: [
        { label: 'Додати', value: 'merge' },
        { label: 'Замінити все', value: 'replace', kind: 'danger' },
        { label: 'Скасувати', value: null, kind: 'secondary' },
      ],
      stack: true,
    });
    if (!mode) return;
    const n = await app.store.importData(data, mode);
    toast(`Імпортовано ${n} ${plural(n, ['запис', 'записи', 'записів'])}`);
  } catch (err) {
    reportError(err instanceof SyntaxError ? Object.assign(new Error('Не вдалося прочитати файл'), { code: 'bad_file' }) : err);
  }
}

async function clearAll() {
  const ok = await ask({
    title: 'Видалити всі дані?',
    text: 'Записи та налаштування зникнуть на всіх пристроях. Перед цим варто зробити експорт.',
    buttons: [
      { label: 'Скасувати', value: false, kind: 'secondary' },
      { label: 'Видалити', value: true, kind: 'danger' },
    ],
  });
  if (!ok) return;
  try {
    await app.store.clearAll();
    toast('Усі дані видалено');
  } catch (err) {
    reportError(err);
  }
}

/* ---------------------------------------------------------------- start */

(async () => {
  try {
    route = parseHash();
    app = await connect(() => render(false));
    replace(document.getElementById('sync'), icon('cloud'), 'Синхронізація Chrome');
    render(true);
  } catch (err) {
    reportError(err);
  }
})();
