import assert from 'node:assert/strict';
import test from 'node:test';
import { createCashierCodeAttemptGate, normalizeCashierCode, isCashierCode, shouldClearRejectedCashierCode } from '../src/cashier-code-input.ts';
import { createScannerInput } from '../src/scanner-input.ts';

const payload = 'AbC_-0123456789'.padEnd(43, 'X');
const qr = `KCRM1:${payload}`;
const ean = '4006381333931';

test('cashier scanner removes known AIM prefixes and outer framing without altering credential case', () => {
  for (const code of [qr, ean]) {
    assert.equal(normalizeCashierCode(code), code);
    for (const prefix of [']Q0', ']Q1', ']Q2', ']Q3', ']Q9', ']C0', ']C1', ']C9', ']E0', ']E9']) {
      const framed = `\x02${prefix}${code}\x03\r\n`;
      assert.equal(normalizeCashierCode(framed), code);
      assert.equal(isCashierCode(framed), true);
    }
  }
});

test('Russian keyboard layout produces the same case-sensitive badge credential', () => {
  const russian = 'ЛСКЬ1ЖФиС_-0123456789' + 'Ч'.repeat(43 - 'AbC_-0123456789'.length);
  assert.equal(normalizeCashierCode(russian), qr);
  assert.equal(normalizeCashierCode(`\x02ъЙ3${russian}\x03`), qr);
  assert.equal(isCashierCode(russian), true);
});

test('partial bursts, unknown prefixes and internal control characters cannot become credentials', () => {
  for (const invalid of ['', 'owner', 'a password', qr.slice(0, -1), `${qr}X`, `]Z9${qr}`, qr.replace('AbC', 'Ab\nC'), `KCRM1:${'a'.repeat(42)}!`]) {
    assert.equal(isCashierCode(invalid), false);
  }
  assert.equal(normalizeCashierCode(']Q3owner'), ']Q3owner', 'AIM is stripped only for a complete credential payload');
});

test('complete keyboard-wedge badge bursts are recognised with and without an Enter suffix', () => {
  for (const suffix of ['', '\r']) {
    const scanner = createScannerInput();
    const input = `]Q3${qr}`;
    [...input].forEach((key, index) => scanner.push(key, 100 + index * 5));
    assert.equal(isCashierCode(input.slice(0, 25)), false);
    const completed = scanner.take() + suffix;
    assert.equal(isCashierCode(completed), true);
    assert.equal(normalizeCashierCode(completed), qr);
    assert.equal(scanner.take(), undefined);
  }
});

test('a failed automatic badge attempt never retries unchanged input on busy/error rerenders', () => {
  const gate = createCashierCodeAttemptGate();
  gate.inputChanged(qr);
  assert.equal(gate.claimAutomatic(qr), true);
  // Request starts, then fails with 401 and finishes. UI effects run again but
  // neither the failure nor busy=false is a new physical scan.
  gate.markAttempt(qr);
  for (let rerender = 0; rerender < 40; rerender++) {
    gate.inputChanged(qr);
    assert.equal(gate.claimAutomatic(qr), false);
  }
  gate.inputChanged('');
  gate.inputChanged(qr.slice(0, 20));
  assert.equal(gate.claimAutomatic(qr.slice(0, 20)), false);
  gate.inputChanged(qr);
  assert.equal(gate.claimAutomatic(qr), true, 'clearing and scanning again permits one new attempt');
  assert.equal(gate.claimAutomatic(qr), false);
});

test('manual/camera attempts suppress a second automatic submit, while changed credentials may try once', () => {
  const gate = createCashierCodeAttemptGate();
  gate.markAttempt(qr);
  assert.equal(gate.claimAutomatic(`\x02]Q3${qr}\x03`), false, 'framing is still the same badge');
  gate.markAttempt(qr); // An explicit button/camera retry does not need an auto claim.
  assert.equal(gate.claimAutomatic(qr), false);
  gate.inputChanged(ean);
  assert.equal(gate.claimAutomatic(ean), true);
  assert.equal(gate.claimAutomatic(ean), false);
});

test('a rejected badge clears only the unchanged scan so the next scan replaces it', () => {
  for (const detail of ['Invalid scan code', 'Unauthorized', 'API returned 401']) {
    assert.equal(shouldClearRejectedCashierCode(qr, qr, 401, detail), true);
    assert.equal(shouldClearRejectedCashierCode(`\x02]Q3${qr}\x03`, qr, 401, detail), true);
    assert.equal(shouldClearRejectedCashierCode(ean, qr, 401, detail), false, 'a newer scan entered while waiting must survive');
    assert.equal(shouldClearRejectedCashierCode('', qr, 401, detail), false);
  }
  for (const [status, detail] of [[401, 'Too many login attempts'], [429, 'Too many login attempts'], [403, 'Invalid scan code'], [500, 'Invalid scan code']]) {
    assert.equal(shouldClearRejectedCashierCode(qr, qr, status, detail), false);
  }
  const gate = createCashierCodeAttemptGate();
  assert.equal(gate.claimAutomatic(qr), true);
  const cleared = shouldClearRejectedCashierCode(qr, qr, 401, 'Invalid scan code') ? '' : qr;
  gate.inputChanged(cleared);
  assert.equal(gate.claimAutomatic(cleared), false, 'clearing a rejection cannot trigger a retry');
  assert.equal(gate.claimAutomatic(ean), true, 'the next complete scan gets one automatic attempt');
});
