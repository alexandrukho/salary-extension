// Tiny DOM toolkit: element builder, icons, toasts, dialogs, tooltip, date labels.

import { addDays, parse } from '../core/dates.js';

/** h('div.card#id', {onclick, …}, children…) */
export function h(tag, props, ...children) {
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    if (props != null) children.unshift(props);
    props = {};
  }
  const [, name = 'div', rest = ''] = /^([a-z0-9-]*)(.*)$/i.exec(tag);
  const el = name === 'svg' ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : document.createElement(name);
  for (const part of rest.match(/[.#][^.#]+/g) ?? []) {
    if (part[0] === '.') el.classList.add(part.slice(1));
    else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && !k.includes('-') && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function replace(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

/* ------------------------------------------------------------- icons */
// Hand-drawn 24×24 stroke icons in the spirit of SF Symbols.
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  pencil: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  left: 'M15 18l-6-6 6-6',
  right: 'M9 18l6-6-6-6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  cloud: 'M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5Z',
  tray: 'M3 13h5l1.5 3h5l1.5-3h5M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5Z',
  calendar: 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5ZM4 10h16M8 3v4M16 3v4',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 10l5-5 5 5M5 20h14',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4',
};

export function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

/* ------------------------------------------------------------- toasts */
let toastHost;
let toastTimer;

/** Shows a toast; `action` = { label, run } adds a button (e.g. Undo). */
export function toast(message, { action, error = false, duration = action ? 5000 : 2600 } = {}) {
  toastHost ??= document.body.appendChild(h('div.toast-host', { role: 'status', 'aria-live': 'polite' }));
  clearTimeout(toastTimer);
  const close = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 200);
  };
  const el = h(
    'div.toast',
    { class: error ? 'error' : '' },
    h('span', message),
    action && h('button', { type: 'button', onclick: () => { close(); action.run(); } }, action.label),
  );
  replace(toastHost, el);
  toastTimer = setTimeout(close, duration);
}

/* ------------------------------------------------------------- dialog */

/**
 * Promise-based modal. buttons: [{ label, value, kind: 'secondary'|'danger' }].
 * Resolves with the chosen value, or null when dismissed with Esc.
 */
export function ask({ title, text, buttons, stack = false }) {
  return new Promise((resolve) => {
    const dlg = h(
      'dialog',
      h('div.dialog-body', h('h2', title), text && h('p', text)),
      h(
        'div.dialog-actions',
        { class: stack ? 'stack' : '' },
        buttons.map((b) =>
          h('button.btn', { type: 'button', class: b.kind ?? '', onclick: () => { dlg.close(); resolve(b.value); } }, b.label),
        ),
      ),
    );
    dlg.addEventListener('cancel', () => resolve(null));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  });
}

/* ------------------------------------------------------------- tooltip */
let tip;
export function showTip(x, y, content) {
  tip ??= document.body.appendChild(h('div.tooltip', { role: 'tooltip' }));
  replace(tip, content);
  tip.style.opacity = '1';
  const r = tip.getBoundingClientRect();
  const left = Math.min(Math.max(8, x - r.width / 2), innerWidth - r.width - 8);
  const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
export function hideTip() {
  if (tip) tip.style.opacity = '0';
}

/* --------------------------------------------------------- date labels */
const fmtDayMonth = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const fmtDayMonthShort = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtMonth = new Intl.DateTimeFormat('uk-UA', { month: 'long', timeZone: 'UTC' });
const fmtWeekday = new Intl.DateTimeFormat('uk-UA', { weekday: 'long', timeZone: 'UTC' });

const toDate = (iso) => {
  const { y, m, d } = parse(iso);
  return new Date(Date.UTC(y, m - 1, d));
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "12 грудня" */
export const dayMonth = (iso) => fmtDayMonth.format(toDate(iso));
/** "26 лист." */
export const dayMonthShort = (iso) => fmtDayMonthShort.format(toDate(iso));

/** "Сьогодні", "Вчора", or "Середа, 10 грудня". */
export function relativeDay(iso, today) {
  if (iso === today) return 'Сьогодні';
  if (iso === addDays(today, -1)) return 'Вчора';
  return `${cap(fmtWeekday.format(toDate(iso)))}, ${dayMonth(iso)}`;
}

/** Period title from its id: "Грудень 2026". */
export function periodTitle(id) {
  const [y, m] = id.split('-').map(Number);
  return `${cap(fmtMonth.format(new Date(Date.UTC(y, m - 1, 1))))} ${y}`;
}

/** Ukrainian plural: plural(5, ['день', 'дні', 'днів']) */
export function plural(n, [one, few, many]) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
