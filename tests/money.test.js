import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, parsePct, fmt } from '../src/core/money.js';

test('parseAmount accepts common formats', () => {
  assert.equal(parseAmount('45'), 4500);
  assert.equal(parseAmount('45.5'), 4550);
  assert.equal(parseAmount('45,50'), 4550);
  assert.equal(parseAmount('1 250'), 125000);
  assert.equal(parseAmount('$20'), 2000);
  assert.equal(parseAmount('20+25,5'), 4550);
  assert.equal(parseAmount('0.1'), 10);
  assert.equal(parseAmount('19.99'), 1999); // no float drift
});

test('parseAmount rejects bad input', () => {
  for (const bad of ['', 'abc', '-5', '0', '1.234', '1e3', '20+', null, '10000001']) {
    assert.equal(parseAmount(bad), null, String(bad));
  }
});

test('parsePct', () => {
  assert.equal(parsePct('40'), 40);
  assert.equal(parsePct('42,5%'), 42.5);
  assert.equal(parsePct('101'), null);
  assert.equal(parsePct('x'), null);
});

test('fmt uses Ukrainian formatting', () => {
  assert.match(fmt(125050), /^1\s250,50\s\$$/);
});
