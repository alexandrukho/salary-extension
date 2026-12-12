import { forecast, salaryOf } from '../core/calc.js';
import { diffDays } from '../core/dates.js';
import { fmt, fmtPct, fmtWhole } from '../core/money.js';
import { h, icon, replace, dayMonth, dayMonthShort, periodTitle, plural } from '../ui/dom.js';
import { connect, entryForm, entryRow, money, reportError } from '../ui/shared.js';

const root = document.getElementById('root');
const openApp = (hash = '') => {
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/app/app.html${hash}`) });
  window.close();
};

let app;
let form;
const slots = { header: h('div'), hero: h('div'), recent: h('div') };
const plDays = (n) => plural(n, ['день', 'дні', 'днів']);

function render(state) {
  const f = forecast(state.entries, state.today, state.settings);
  const s = f.summary;
  const untilPay = diffDays(state.today, s.payout);

  replace(
    slots.header,
    h(
      'header.top',
      h(
        'div',
        h('h1', periodTitle(s.period.id)),
        h('div.sub', untilPay === 0 ? 'Виплата сьогодні' : `Виплата ${dayMonth(s.payout)} · через ${untilPay} ${plDays(untilPay)}`),
      ),
      h(
        'div.tools',
        h('button.icon-btn', { type: 'button', title: 'Статистика', 'aria-label': 'Відкрити статистику', onclick: () => openApp('#overview') }, icon('chart', 18)),
        h('button.icon-btn', { type: 'button', title: 'Налаштування', 'aria-label': 'Відкрити налаштування', onclick: () => openApp('#settings') }, icon('gear', 18)),
      ),
    ),
  );

  const progress = s.next && Math.min(100, (s.gross / s.next.above) * 100);
  const jump = s.next && salaryOf(s.next.above + 1, s.next.pct) - salaryOf(s.next.above + 1, s.pct);
  replace(
    slots.hero,
    h(
      'section.card.hero',
      { 'aria-label': 'Зарплата за період' },
      h('div.eyebrow', `Зарплата на сьогодні · ${dayMonthShort(s.period.start)} – ${dayMonthShort(s.period.end)}`),
      money(s.salary, 'xl'),
      h(
        'div.meta',
        h('span.num', `${fmt(s.gross)} брудними`),
        h('span.badge', { class: s.overridden ? 'orange' : 'accent', title: s.overridden ? 'Ставку задано вручну для цього періоду' : '' }, fmtPct(s.pct)),
      ),
      s.next &&
        h(
          'div.threshold',
          h('div.progress', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(progress), 'aria-label': `Прогрес до ставки ${fmtPct(s.next.pct)}` }, h('span', { style: { width: `${progress}%` } })),
          h('div.label', h('span', `Ще ${fmt(s.next.remaining)} до ставки ${fmtPct(s.next.pct)}`), h('span.num', `+${fmtWhole(jump)} до зарплати`)),
        ),
      h(
        'div.forecast',
        h('div', h('div.eyebrow', `Прогноз на ${dayMonth(s.period.end)}`), money(f.projectedSalary, 'm')),
        h(
          'div.side',
          h('div', `≈ ${fmt(f.projectedGross)} брудними`),
          f.projectedPct !== s.pct ? h('span.badge.green', icon('arrowUp', 12), `ставка ${fmtPct(f.projectedPct)}`) : h('div', `ставка ${fmtPct(f.projectedPct)}`),
        ),
        h(
          'div.note',
          f.windowDays === 0
            ? 'Додайте заробіток, щоб побачити прогноз'
            : `Середнє ${fmt(f.avgDaily)} на день за ${f.windowDays} ${plDays(f.windowDays)}${f.lowData ? ' (поки мало даних)' : ''}`,
        ),
      ),
    ),
  );

  const recent = state.entries.slice(-2).reverse();
  replace(
    slots.recent,
    recent.length
      ? h(
          'section.recent',
          h('div.recent-head', h('span', 'Останні записи'), h('button.btn-plain', { type: 'button', onclick: () => openApp('#entries') }, 'Усі записи')),
          h('ul.list', recent.map((e) => entryRow(app, e, { showDate: true }))),
        )
      : null,
  );

  form?.sync();
  root.removeAttribute('aria-busy');
}

(async () => {
  try {
    app = await connect(render);
    form = entryForm(app, { autofocus: true, compact: true });
    replace(
      root,
      slots.header,
      slots.hero,
      h('section.card', { 'aria-label': 'Додати заробіток' }, form),
      slots.recent,
    );
    render(app.state);
  } catch (err) {
    reportError(err);
  }
})();
