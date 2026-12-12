// End-to-end checks: loads the real unpacked extension into Chromium and drives
// the popup and the full page like a user would. Screenshots go to $SHOTS.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const shots = process.env.SHOTS ?? join(root, 'screenshots');
mkdirSync(shots, { recursive: true });

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const extId = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32).replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
const base = `chrome-extension://${extId}/src`;
const TODAY = new Date('2026-12-12T14:00:00');

let passed = 0;
const failures = [];
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  ✗ ${name}\n    ${String(err.stack ?? err).split('\n').slice(0, 4).join('\n    ')}`);
  }
}

async function launch(colorScheme = 'light') {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'ext-')), {
    channel: 'chromium',
    headless: true,
    colorScheme,
    locale: 'uk-UA',
    deviceScaleFactor: Number(process.env.DSF ?? 1),
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
  });
  await ctx.clock?.setFixedTime?.(TODAY).catch?.(() => {});
  return ctx;
}

const errors = [];
async function open(ctx, path, viewport) {
  const page = await ctx.newPage();
  if (viewport) await page.setViewportSize(viewport);
  await page.clock.setFixedTime(TODAY);
  page.on('console', (m) => m.type() === 'error' && errors.push(`${path}: ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
  await page.goto(`${base}/${path}`);
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  return page;
}

/** Realistic history: Nov period (some days) + current period 26 Nov … 12 Dec. */
function seedData() {
  const rows = {};
  const add = (date, cents, note) => {
    const key = `e:${date.slice(0, 7)}`;
    (rows[key] ??= []).push([Math.random().toString(16).slice(2, 12), Number(date.slice(8)), cents, ...(note ? [note] : [])]);
  };
  const daily = [3500, 4200, 2000, 4500, 3800, 0, 5100, 4000, 3300, 4700, 2600, 5200, 4100, 0, 3900, 4400, 4800];
  let d = new Date(Date.UTC(2026, 10, 26));
  for (const cents of daily) {
    const iso = d.toISOString().slice(0, 10);
    if (cents) add(iso, cents, iso === '2026-12-03' ? 'Нічна зміна' : '');
    d.setUTCDate(d.getUTCDate() + 1);
  }
  for (let day = 1; day <= 25; day++) if (day % 7) add(`2026-11-${String(day).padStart(2, '0')}`, 7000 + day * 150);
  for (let day = 26; day <= 31; day++) add(`2026-10-${day}`, 3000);
  for (let day = 1; day <= 25; day++) add(`2026-10-${String(day).padStart(2, '0')}`, 3500);
  return rows;
}
const seedGross = [3500, 4200, 2000, 4500, 3800, 0, 5100, 4000, 3300, 4700, 2600, 5200, 4100, 0, 3900, 4400, 4800].reduce((a, b) => a + b, 0);

console.log(`Extension id ${extId}`);
const ctx = await launch();

await step('manifest is valid and the extension loads', async () => {
  const page = await open(ctx, 'popup/popup.html', { width: 368, height: 600 });
  assert.match(await page.locator('h1').innerText(), /Грудень 2026/);
  await page.close();
});

await step('empty state: popup shows zero salary and no forecast yet', async () => {
  const page = await open(ctx, 'popup/popup.html', { width: 368, height: 600 });
  assert.match(await page.locator('.hero .figure-xl').innerText(), /^0,00\s\$$/);
  assert.match(await page.locator('.forecast .note').innerText(), /Додайте заробіток/);
  assert.match(await page.locator('.top .sub').innerText(), /Виплата 25 грудня · через 13 днів/);
  await page.screenshot({ path: join(shots, 'popup-empty.png') });
  await page.close();
});

await step('adding earnings: hint, sum input "20+25", salary 40%', async () => {
  const page = await open(ctx, 'popup/popup.html', { width: 368, height: 600 });
  const amount = page.locator('#amount');
  await expectFocused(page, '#amount');
  await amount.fill('abc');
  assert.match(await page.locator('#amount-hint').innerText(), /Введіть суму/);
  assert.equal(await page.locator('button[type=submit]').isDisabled(), true);
  await amount.fill('20+25');
  assert.match(await page.locator('#amount-hint').innerText(), /Ваша частка 18,00\s\$ \(40%\)/);
  await amount.press('Enter');
  await page.waitForFunction(() => document.querySelector('.hero .figure-xl')?.textContent.startsWith('18'));
  assert.equal(await amount.inputValue(), '');
  assert.match(await page.locator('.toast').innerText(), /Додано 45,00\s\$/);
  assert.equal(await page.locator('.recent .entry').count(), 1);
  await page.close();
});

await step('undo from the toast removes the entry again', async () => {
  const page = await open(ctx, 'popup/popup.html', { width: 368, height: 600 });
  await page.fill('#amount', '10');
  await page.press('#amount', 'Enter');
  await page.locator('.toast button').click();
  await page.waitForFunction(() => document.querySelectorAll('.recent .entry').length === 1);
  await page.close();
});

await step('yesterday chip records the entry on 11 Dec', async () => {
  const page = await open(ctx, 'popup/popup.html', { width: 368, height: 600 });
  await page.getByRole('button', { name: 'Вчора' }).click();
  await page.fill('#amount', '30');
  await page.press('#amount', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('.recent .entry').length === 2);
  const data = await page.evaluate(() => chrome.storage.sync.get('e:2026-12'));
  assert.ok(data['e:2026-12'].some((r) => r[1] === 11 && r[2] === 3000));
  await page.close();
});

await step('seeded month: popup figures match the business rules', async () => {
  const page = await open(ctx, 'popup/popup.html', { width: 368, height: 600 });
  await page.evaluate(async (rows) => { await chrome.storage.sync.clear(); await chrome.storage.sync.set(rows); }, seedData());
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  const salary = Math.round(seedGross * 0.4);
  const text = await page.locator('.hero > .figure-xl').innerText() + await page.locator('.hero .meta').innerText() + await page.locator('.hero .threshold').innerText();
  assert.ok(text.replace(/\s/g, '').includes(fmtPlain(salary)), `salary ${salary} in ${text}`);
  assert.match(text, /40%/);
  assert.match(text, /до ставки 50%/);
  // avg over 6–12 Dec (today has an entry): 5200+4100+0+3900+4400+4800 + 2600 / 7
  const avg = Math.round((2600 + 5200 + 4100 + 0 + 3900 + 4400 + 4800) / 7);
  const projected = seedGross + avg * 13;
  const fText = await page.locator('.forecast').innerText();
  assert.ok(fText.replace(/\s/g, '').includes(fmtPlain(avg)), `avg ${avg} in ${fText}`);
  assert.ok(fText.replace(/\s/g, '').includes(fmtPlain(projected)), `projected gross ${projected} in ${fText}`);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  assert.ok(height <= 600, `popup is ${height}px tall, Chrome caps popups at 600px`);
  await page.screenshot({ path: join(shots, 'popup.png'), clip: { x: 0, y: 0, width: 368, height } });
  await page.close();
});

await step('full page overview: KPIs, chart bars, history', async () => {
  const page = await open(ctx, 'app/app.html#overview', { width: 1200, height: 900 });
  assert.equal(await page.locator('.kpi').count(), 4);
  assert.equal(await page.locator('.chart .day').count(), 30);
  assert.equal(await page.locator('.chart rect.share').count(), 15);
  assert.equal(await page.locator('.history tbody tr').count(), 3);
  await page.locator('.chart .day').nth(7).locator('.hit').hover();
  assert.match(await page.locator('.tooltip').innerText(), /Брудними/);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, 'overview.png'), fullPage: true });
  await page.close();
});

await step('period navigation: previous period with arrow key, back to current', async () => {
  const page = await open(ctx, 'app/app.html#overview', { width: 1200, height: 900 });
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => location.hash === '#overview/2026-11');
  assert.match(await page.locator('.period-nav h1').innerText(), /Листопад 2026/);
  assert.match(await page.locator('.kpis').innerText(), /Зарплата\n/);
  // Nov period: 26–31 Oct 6×30 $ = 180 $ + 22 days of (70 $ + day×1,5 $) = 1964,50 $ → 2144,50 $ > 2000 $ → 50% = 1072,25 $
  const nov = (await page.locator('.kpi.primary').innerText()).replace(/\s/g, '');
  assert.ok(nov.includes('1072,25$') && nov.includes('50%'), nov);
  await page.getByRole('button', { name: 'Поточний' }).click();
  await page.waitForFunction(() => location.hash === '#overview');
  await page.close();
});

await step('entries: inline edit with Enter, delete and restore', async () => {
  const page = await open(ctx, 'app/app.html#entries', { width: 1200, height: 900 });
  const first = page.locator('.entry').first();
  await first.dblclick();
  const input = page.locator('.entry.editing input').first();
  await input.fill('60');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('.entry .amount')?.textContent.startsWith('60'));
  const count = await page.locator('.entry').count();
  await page.locator('.entry').first().hover();
  await page.locator('.entry').first().getByRole('button', { name: 'Видалити запис' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('.entry').length === n - 1, count);
  await page.locator('.toast button').click();
  await page.waitForFunction((n) => document.querySelectorAll('.entry').length === n, count);
  await page.screenshot({ path: join(shots, 'entries.png'), fullPage: true });
  await page.close();
});

await step('edit: Esc cancels without saving', async () => {
  const page = await open(ctx, 'app/app.html#entries', { width: 1200, height: 900 });
  await page.locator('.entry').first().dblclick();
  await page.locator('.entry.editing input').first().fill('999');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.entry.editing').count(), 0);
  assert.doesNotMatch(await page.locator('.entry .amount').first().innerText(), /999/);
  await page.close();
});

await step('live sync between open pages (popup ↔ full page)', async () => {
  const app = await open(ctx, 'app/app.html#overview', { width: 1200, height: 900 });
  const before = await app.locator('.kpi.primary .figure').innerText();
  const popup = await open(ctx, 'popup/popup.html', { width: 368, height: 760 });
  await popup.fill('#amount', '100');
  await popup.press('#amount', 'Enter');
  await app.waitForFunction((b) => document.querySelector('.kpi.primary .figure').innerText !== b, before);
  await popup.close();
  await app.close();
});

await step('settings: new tiers apply from the current period, past periods keep theirs', async () => {
  const page = await open(ctx, 'app/app.html#settings', { width: 1200, height: 900 });
  await page.screenshot({ path: join(shots, 'settings.png'), fullPage: true });
  await page.getByLabel('Поріг брудними, $').fill('500');
  await page.getByLabel('Ставка після порогу, %').fill('55');
  await page.getByRole('button', { name: 'Зберегти ставки' }).click();
  await page.waitForSelector('.toast');
  await page.goto(`${base}/app/app.html#overview`);
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  assert.match(await page.locator('.kpi.primary').innerText(), /55%/);
  // previous period keeps the old tiers: 2144,50 $ → 50%, not 55%
  await page.goto(`${base}/app/app.html#overview/2026-11`);
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  assert.match(await page.locator('.kpi.primary').innerText(), /50%/);
  await page.close();
});

await step('settings: manual override for the period', async () => {
  const page = await open(ctx, 'app/app.html#settings', { width: 1200, height: 900 });
  await page.getByRole('switch', { name: 'Задати ставку вручну' }).locator('..').click();
  await page.getByLabel('Ставка вручну, %').fill('45');
  await page.getByLabel('Ставка вручну, %').press('Tab');
  await page.waitForFunction(async () => (await chrome.storage.sync.get('settings')).settings.overrides['2026-12'] === 45);
  await page.goto(`${base}/app/app.html#overview`);
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  assert.match(await page.locator('.kpi.primary').innerText(), /45% вручну/);
  await page.close();
});

await step('export JSON, import back with "replace"', async () => {
  const page = await open(ctx, 'app/app.html#settings', { width: 1200, height: 900 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'JSON' }).click()]);
  const file = join(shots, 'backup.json');
  await download.saveAs(file);
  const backup = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(backup.app, 'salary-extension');
  const n = backup.entries.length;
  await page.evaluate(() => chrome.storage.sync.clear());
  await page.locator('input[type=file]').setInputFiles(file);
  await page.getByRole('button', { name: 'Замінити все' }).click();
  await page.waitForFunction((n) => document.querySelector('.toast')?.textContent.includes(`Імпортовано ${n}`), n);
  await page.close();
});

await step('settings: period start day 1 switches to calendar months', async () => {
  const page = await open(ctx, 'app/app.html#settings', { width: 1200, height: 900 });
  await page.getByLabel('День початку періоду').fill('1');
  await page.getByLabel('День початку періоду').press('Tab');
  await page.waitForFunction(() => document.querySelector('.list-footer:nth-of-type(1)') && document.body.innerText.includes('1 грудня – 31 грудня'));
  await page.getByLabel('День початку періоду').fill('26');
  await page.getByLabel('День початку періоду').press('Tab');
  await page.waitForFunction(() => document.body.innerText.includes('26 листопада – 25 грудня'));
  await page.close();
});

await step('reminder: alarm is scheduled for 20:00 by default', async () => {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  const alarm = await sw.evaluate(async () => { await self.__reminder.schedule(); return chrome.alarms.get(self.__reminder.ALARM); });
  const at = new Date(alarm.scheduledTime);
  assert.equal(`${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`, '20:00');
});

await step('reminder: silent when today has entries, shown when it has none', async () => {
  const sw = ctx.serviceWorkers()[0];
  assert.equal(await sw.evaluate(() => self.__reminder.notify()), false); // seeded data has an entry today
  const shown = await sw.evaluate(async () => {
    const today = new Date();
    const key = `e:${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const day = today.getDate();
    const { [key]: rows = [] } = await chrome.storage.sync.get(key);
    await chrome.storage.sync.set({ [key]: rows.filter((r) => r[1] !== day) });
    return self.__reminder.notify();
  });
  assert.equal(shown, true);
});

await step('reminder settings: turning it off clears the alarm', async () => {
  const page = await open(ctx, 'app/app.html#settings', { width: 1200, height: 1000 });
  await page.getByRole('switch', { name: 'Нагадувати ввечері' }).locator('..').click();
  const sw = ctx.serviceWorkers()[0];
  await sw.evaluate(() => new Promise((ok) => {
    const check = async () => ((await chrome.alarms.get(self.__reminder.ALARM)) ? setTimeout(check, 50) : ok());
    check();
  }));
  await page.getByRole('switch', { name: 'Нагадувати ввечері' }).locator('..').click();
  await page.getByLabel('Час нагадування').fill('21:30');
  await page.getByLabel('Час нагадування').press('Tab');
  await sw.evaluate(() => new Promise((ok) => {
    const check = async () => {
      const a = await chrome.alarms.get(self.__reminder.ALARM);
      a && new Date(a.scheduledTime).getHours() === 21 ? ok() : setTimeout(check, 50);
    };
    check();
  }));
  await page.screenshot({ path: join(shots, 'settings.png'), fullPage: true });
  await page.close();
});

await step('no console errors or CSP violations', async () => {
  assert.deepEqual(errors, []);
});
await ctx.close();

// Dark mode screenshots
const dark = await launch('dark');
{
  const p = await open(dark, 'popup/popup.html', { width: 368, height: 760 });
  await p.evaluate(async (rows) => chrome.storage.sync.set(rows), seedData());
  await p.reload();
  await p.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  await p.screenshot({ path: join(shots, 'popup-dark.png') });
  const a = await open(dark, 'app/app.html#overview', { width: 1200, height: 900 });
  await a.screenshot({ path: join(shots, 'overview-dark.png'), fullPage: true });
}
await dark.close();

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);

function fmtPlain(cents) {
  return new Intl.NumberFormat('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100).replace(/\s/g, '') ;
}
async function expectFocused(page, sel) {
  await page.waitForFunction((s) => document.activeElement === document.querySelector(s), sel);
}
