// Daily bar chart in plain SVG: gross bar with the user's share filled in.

import { fmt, fmtWhole, fmtPct } from '../core/money.js';
import { h, showTip, hideTip, relativeDay } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

/** Rounds the axis maximum up to a "nice" number: 37 → 40, 230 → 250. */
export function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

export function dailyChart({ days, pct, today, avg }) {
  const W = 720;
  const H = 200;
  const pad = { top: 12, right: 8, bottom: 26, left: 44 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const max = niceMax(Math.max(...days.map((d) => d.gross), avg || 0) / 100) * 100;
  const step = innerW / days.length;
  const barW = Math.max(4, Math.min(18, step * 0.62));
  const y = (v) => pad.top + innerH - (v / max) * innerH;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Заробіток по днях' });

  // grid + y labels
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    svg.append(svgEl('line', { x1: pad.left, x2: W - pad.right, y1: y(v), y2: y(v), class: i ? 'grid' : 'axis' }));
    if (i) {
      const t = svgEl('text', { x: pad.left - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' });
      t.textContent = fmtWhole(v);
      svg.append(t);
    }
  }

  // average line
  if (avg > 0) {
    svg.append(svgEl('line', { x1: pad.left, x2: W - pad.right, y1: y(avg), y2: y(avg), class: 'avg' }));
  }

  days.forEach((d, i) => {
    const cx = pad.left + step * i + step / 2;
    const x = cx - barW / 2;
    const g = svgEl('g', { class: `day${d.future ? ' future' : ''}${d.date === today ? ' today' : ''}` });
    if (d.gross > 0) {
      const r = Math.min(4, barW / 2);
      g.append(svgEl('rect', { x, y: y(d.gross), width: barW, height: Math.max(2, y(0) - y(d.gross)), rx: r, class: 'gross' }));
      g.append(svgEl('rect', { x, y: y(d.salary), width: barW, height: Math.max(1, y(0) - y(d.salary)), rx: r, class: 'share' }));
    } else if (!d.future) {
      g.append(svgEl('circle', { cx, cy: y(0) - 3, r: 1.8, class: 'off' }));
    }
    const dayNum = Number(d.date.slice(8));
    if (i === 0 || d.date === today || dayNum === 1 || (i % 5 === 0 && i < days.length - 2) || i === days.length - 1) {
      const t = svgEl('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: `tick${d.date === today ? ' strong' : ''}` });
      t.textContent = dayNum;
      g.append(t);
    }
    const hit = svgEl('rect', { x: pad.left + step * i, y: pad.top, width: step, height: innerH, class: 'hit' });
    hit.addEventListener('mousemove', (ev) =>
      showTip(
        ev.clientX,
        ev.clientY,
        h(
          'div',
          h('div', h('b', relativeDay(d.date, today))),
          d.future
            ? h('div.muted', 'Ще попереду')
            : d.gross
              ? [h('div', 'Брудними ', h('b', fmt(d.gross))), h('div', `Ваша частка (${fmtPct(pct)}) `, h('b', fmt(d.salary)))]
              : h('div.muted', 'Вихідний'),
        ),
      ),
    );
    hit.addEventListener('mouseleave', hideTip);
    g.append(hit);
    svg.append(g);
  });

  return svg;
}
