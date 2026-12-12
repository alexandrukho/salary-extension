// Pieces shared by the popup and the full page: data connection,
// the "add earnings" form, entry rows with inline editing, money display.

import { createStore } from '../core/store.js';
import { periodIdOf, periodSummary, rateInfo, salaryOf } from '../core/calc.js';
import { addDays, todayISO } from '../core/dates.js';
import { fmt, fmtPct, parseAmount, centsToInput } from '../core/money.js';
import { h, icon, toast, replace, relativeDay } from './dom.js';

/* ------------------------------------------------------------ connection */

/**
 * Loads data from chrome.storage.sync and calls render() on every later change,
 * including changes synced in from other devices. The first render is the caller's.
 */
export async function connect(render) {
  const area = chrome.storage.sync;
  const store = createStore(area);
  const state = { settings: null, entries: [], today: todayISO() };
  let pending = false;
  let holds = 0;

  async function load() {
    Object.assign(state, await store.load(), { today: todayISO() });
  }
  async function refresh() {
    await load();
    if (holds > 0) pending = true; // an inline edit is open: render after it closes
    else render(state);
  }

  chrome.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName === 'sync') refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && todayISO() !== state.today) refresh();
  });

  await load();
  return {
    store,
    state,
    refresh,
    /** Defers re-renders while the user is editing something in place. */
    hold() {
      holds++;
      return () => {
        holds = Math.max(0, holds - 1);
        if (!holds && pending) {
          pending = false;
          render(state);
        }
      };
    },
  };
}

export function reportError(err) {
  console.error(err);
  toast(err?.code ? err.message : 'Щось пішло не так. Спробуйте ще раз.', { error: true });
}

/* --------------------------------------------------------------- money */

/** Big number with smaller cents: 1 250,50 $ → "1 250" + ",50 $". */
export function money(cents, size = 'l') {
  const text = fmt(cents);
  const m = /^(.*?)([,.]\d{2})(\s?\$)$/.exec(text);
  return h(`span.figure.figure-${size}`, m ? [m[1], h('span.cents', m[2] + m[3])] : text);
}

/* ---------------------------------------------------------- entry form */

export function entryForm(app, { autofocus = false, compact = false, onAdded } = {}) {
  let date = app.state.today;

  const amount = h('input.field#amount', {
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    placeholder: '0',
    'aria-label': 'Сума брудними, долари',
    'aria-describedby': 'amount-hint',
  });
  const hint = h('div.form-hint#amount-hint', { 'aria-live': 'polite' });
  const note = h('input.field.note-field', { type: 'text', placeholder: 'Примітка (необов’язково)', maxLength: 140, 'aria-label': 'Примітка', hidden: compact });
  const noteToggle = compact
    ? h('button.btn-plain.note-toggle', { type: 'button', 'aria-expanded': 'false', onclick: () => {
        note.hidden = false;
        noteToggle.hidden = true;
        note.focus();
      } }, icon('plus', 12), 'Примітка')
    : null;
  const picker = h('input.field.date-field', { type: 'date', 'aria-label': 'Інша дата', hidden: true });
  const submit = h('button.btn', { type: 'submit', disabled: true }, icon('plus'), 'Додати');

  const chips = h('div.segmented.small', { role: 'group', 'aria-label': 'Дата' });
  function renderChips() {
    const { today } = app.state;
    const yesterday = addDays(today, -1);
    const isOther = date !== today && date !== yesterday;
    const chip = (label, value) =>
      h('button', { type: 'button', 'aria-pressed': String(value === date || (value === 'other' && isOther)), onclick: () => pick(value) }, label);
    replace(chips, chip('Сьогодні', today), chip('Вчора', yesterday), chip(isOther ? relativeDay(date, today).replace(/^.*?, /, '') : 'Інша…', 'other'));
    picker.hidden = !isOther;
    picker.max = today;
    picker.value = date;
  }
  function pick(value) {
    if (value === 'other') {
      if (date === app.state.today || date === addDays(app.state.today, -1)) date = addDays(app.state.today, -2);
      renderChips();
      picker.focus();
      try { picker.showPicker(); } catch { /* not all contexts allow it */ }
    } else {
      date = value;
      renderChips();
      amount.focus();
    }
    update();
  }
  picker.addEventListener('change', () => {
    if (picker.value) date = picker.value > app.state.today ? app.state.today : picker.value;
    renderChips();
    update();
  });

  function update() {
    const cents = parseAmount(amount.value);
    const typed = amount.value.trim() !== '';
    amount.classList.toggle('invalid', typed && cents == null);
    submit.disabled = cents == null;
    hint.hidden = compact && !typed;
    if (!typed) {
      replace(hint, h('span.faint', 'Можна ввести кілька сум: 20+25'));
      return;
    }
    if (cents == null) {
      replace(hint, h('span', { style: { color: 'var(--red)' } }, 'Введіть суму, наприклад 45 або 45,50'));
      return;
    }
    const pid = periodIdOf(date, app.state.settings.periodStartDay);
    const before = periodSummary(app.state.entries, pid, app.state.settings);
    const after = rateInfo(pid, before.gross + cents, app.state.settings);
    const gain = salaryOf(before.gross + cents, after.pct) - before.salary;
    replace(
      hint,
      h('span', 'Ваша частка ', h('b.num', fmt(salaryOf(cents, after.pct))), ` (${fmtPct(after.pct)})`),
      after.pct > before.pct &&
        h('span.badge.green', { style: { marginLeft: '6px' } }, icon('arrowUp', 12), `${fmtPct(after.pct)} на весь період · +${fmt(gain)}`),
    );
  }
  amount.addEventListener('input', update);

  const form = h(
    'form.entry-form',
    {
      async onsubmit(ev) {
        ev.preventDefault();
        const cents = parseAmount(amount.value);
        if (cents == null) return;
        submit.disabled = true;
        try {
          const entry = await app.store.addEntry({ date, amount: cents, note: note.value });
          amount.value = '';
          note.value = '';
          if (compact) {
            note.hidden = true;
            noteToggle.hidden = false;
          }
          update();
          amount.focus();
          toast(`Додано ${fmt(entry.amount)} · ${relativeDay(entry.date, app.state.today).toLowerCase()}`, {
            action: { label: 'Скасувати', run: () => app.store.deleteEntry(entry.id).catch(reportError) },
          });
          onAdded?.(entry);
        } catch (err) {
          reportError(err);
        } finally {
          update();
        }
      },
    },
    h('div.form-top', h('label.amount-field', h('span.currency', '$'), amount), submit),
    hint,
    h('div.form-bottom', chips, picker, noteToggle, note),
  );

  renderChips();
  update();
  if (autofocus) requestAnimationFrame(() => amount.focus());

  // keep chips correct after midnight or a data refresh
  form.sync = () => {
    renderChips();
    update();
  };
  return form;
}

/* ----------------------------------------------------------- entry row */

/** One entry in a list, with hover actions and in-place editing. */
export function entryRow(app, entry, { pct, showDate = false } = {}) {
  const li = h('li.entry', { 'data-id': entry.id });

  function view() {
    li.classList.remove('editing');
    replace(
      li,
      h(
        'div.grow',
        h('div.amount', fmt(entry.amount)),
        (entry.note || showDate) &&
          h('div.note', [showDate && relativeDay(entry.date, app.state.today), entry.note].filter(Boolean).join(' · ')),
      ),
      pct != null && h('span.share', { title: `Ваша частка при ставці ${fmtPct(pct)}` }, fmt(salaryOf(entry.amount, pct))),
      h(
        'div.actions',
        h('button.icon-btn', { type: 'button', title: 'Редагувати', 'aria-label': 'Редагувати запис', onclick: edit }, icon('pencil')),
        h('button.icon-btn.danger', { type: 'button', title: 'Видалити', 'aria-label': 'Видалити запис', onclick: remove }, icon('trash')),
      ),
    );
  }

  function edit() {
    const release = app.hold();
    li.classList.add('editing');
    const amount = h('input.field', { type: 'text', inputmode: 'decimal', value: centsToInput(entry.amount), 'aria-label': 'Сума' });
    const date = h('input.field', { type: 'date', value: entry.date, max: app.state.today, 'aria-label': 'Дата' });
    const note = h('input.field', { type: 'text', value: entry.note, placeholder: 'Примітка', maxLength: 140, 'aria-label': 'Примітка' });
    const save = h('button.btn.small', { type: 'button' }, 'Зберегти');
    const cancel = h('button.btn.small.secondary', { type: 'button' }, 'Скасувати');

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      li.onkeydown = null;
      view();
      release();
    };
    async function commit() {
      const cents = parseAmount(amount.value);
      amount.classList.toggle('invalid', cents == null);
      if (cents == null || !date.value) return amount.focus();
      save.disabled = true;
      try {
        await app.store.updateEntry(entry.id, { amount: cents, date: date.value, note: note.value });
        toast('Зміни збережено');
        finish();
      } catch (err) {
        save.disabled = false;
        reportError(err);
      }
    }
    save.onclick = commit;
    cancel.onclick = finish;
    li.onkeydown = (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(); }
    };
    replace(li, h('div.edit-grid', amount, date, note), h('div.edit-actions', cancel, save));
    amount.focus();
    amount.select();
  }

  async function remove() {
    try {
      const removed = await app.store.deleteEntry(entry.id);
      toast(`Запис ${fmt(removed.amount)} видалено`, {
        action: { label: 'Повернути', run: () => app.store.restoreEntry(removed).catch(reportError) },
      });
    } catch (err) {
      reportError(err);
    }
  }

  li.addEventListener('dblclick', (ev) => {
    if (!li.classList.contains('editing') && !ev.target.closest('button')) edit();
  });
  view();
  return li;
}
