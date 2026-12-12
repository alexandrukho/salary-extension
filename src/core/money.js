// Money is always stored as integer cents to avoid floating-point drift.

const nf = new Intl.NumberFormat('uk-UA', {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const nfWhole = new Intl.NumberFormat('uk-UA', {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const pf = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });

/** 125050 → "1 250,50 $" */
export const fmt = (cents) => nf.format(cents / 100);
/** Rounded to whole dollars: 125050 → "1 251 $" */
export const fmtWhole = (cents) => nfWhole.format(Math.round(cents / 100));
/** 42.5 → "42,5%" */
export const fmtPct = (pct) => `${pf.format(pct)}%`;
/** Plain number for inputs: 125050 → "1250.5" */
export const centsToInput = (cents) => String(cents / 100);

/**
 * Parses user input into cents. Accepts "45", "45.5", "45,50", "1 250", "$45"
 * and sums like "20+25.5". Returns null for invalid or non-positive input.
 */
export function parseAmount(input) {
  if (input == null) return null;
  const parts = String(input).split('+');
  let total = 0;
  for (const raw of parts) {
    const s = raw.replace(/[\s $]/g, '').replace(',', '.');
    if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
    total += Math.round(parseFloat(s) * 100);
  }
  return total > 0 && total <= 100_000_000 ? total : null; // cap at $1M per entry
}

/** Parses a percentage like "40", "42,5" → 42.5, or null. */
export function parsePct(input) {
  const s = String(input ?? '').trim().replace(',', '.').replace('%', '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const v = parseFloat(s);
  return v >= 0 && v <= 100 ? v : null;
}
