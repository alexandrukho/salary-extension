// Service worker: the evening reminder.
// Fires once a day at the chosen time and shows a notification only if
// nothing has been entered for today yet — on any synced device.

import { createStore } from './core/store.js';
import { forecast } from './core/calc.js';
import { todayISO } from './core/dates.js';
import { fmt } from './core/money.js';
import { nextReminderAt, shouldRemind } from './core/reminder.js';

const ALARM = 'evening-reminder';
const NOTE = 'evening-reminder';
const store = createStore(chrome.storage.sync);

async function schedule() {
  const { settings } = await store.load();
  await chrome.alarms.clear(ALARM);
  if (settings.reminder.enabled) {
    // one-shot alarm, re-armed after each firing: stays exact across DST changes
    await chrome.alarms.create(ALARM, { when: nextReminderAt(new Date(), settings.reminder.time) });
  }
}

async function notify({ test = false, scheduledTime = Date.now() } = {}) {
  const { settings, entries } = await store.load();
  const today = todayISO();
  if (!test && !shouldRemind({ entries, today, scheduledTime, now: Date.now() })) return false;
  const f = forecast(entries, today, settings);
  await chrome.notifications.create(NOTE, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: 'Внесіть заробіток за сьогодні',
    message: `Зарплата за період зараз ${fmt(f.summary.salary)}. Сьогодні ще немає записів.`,
    buttons: [{ title: 'Внести' }, { title: 'Сьогодні вихідний' }],
    priority: 1,
  });
  return true;
}

function openEntries() {
  chrome.notifications.clear(NOTE);
  chrome.tabs.create({ url: chrome.runtime.getURL('src/app/app.html#entries') });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return;
  try {
    await notify({ scheduledTime: alarm.scheduledTime });
  } finally {
    await schedule();
  }
});

chrome.notifications.onClicked.addListener((id) => id === NOTE && openEntries());
chrome.notifications.onButtonClicked.addListener((id, button) => {
  if (id !== NOTE) return;
  if (button === 0) openEntries();
  else chrome.notifications.clear(NOTE); // day off: nothing to enter
});

// Entered on another device → close the reminder here too.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync') return;
  if ('settings' in changes) schedule();
  if (Object.keys(changes).some((k) => k.startsWith('e:'))) {
    const { entries } = await store.load();
    if (entries.some((e) => e.date === todayISO())) chrome.notifications.clear(NOTE);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'test-reminder') {
    notify({ test: true }).then(reply, (err) => reply({ error: String(err) }));
    return true;
  }
});

chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);

// exposed for end-to-end tests
self.__reminder = { schedule, notify, ALARM };
