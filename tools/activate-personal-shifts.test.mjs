import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyStore, createPlan, assertPlanMatches, databaseFingerprint, writePrivatePlan } from './activate-personal-shifts.mjs';

const documents = () => ({ operations: 0, sales: 0, saleReturns: 0, receiptlessReturns: 0, orderPayments: 0, rewardPayouts: 0, customerPayments: 0 });
const drawer = (id, extra = {}) => ({ id, openedAt: '2026-12-12T08:00:00.000Z', sharedDrawer: false, openingCashMinor: '0', expectedCashMinor: '0', documents: documents(), ...extra });
const store = drawers => ({ storeId: 'store-a', code: 'AYNI', name: 'Айни', drawers });

test('chooses the documented drawer and never adds duplicate opening balances', () => {
  const chosen = classifyStore(store([drawer('older'), drawer('receipt', { documents: { ...documents(), sales: 1 } }), drawer('newer')]));
  assert.equal(chosen.mode, 'legacy'); assert.equal(chosen.canonicalShiftId, 'receipt');
  assert.equal(classifyStore(store([drawer('paid', { expectedCashMinor: '100' }), drawer('empty')])).canonicalShiftId, 'paid');
  assert.equal(classifyStore(store([drawer('b'), drawer('a')])).canonicalShiftId, 'a');
});

test('blocks two meaningful drawers and mixed shared/legacy before apply', () => {
  const ambiguous = createPlan([store([drawer('a', { openingCashMinor: '100' }), drawer('b', { documents: { ...documents(), customerPayments: 1 } })])], 'db');
  assert.equal(ambiguous.ready, false);
  assert.throws(() => assertPlanMatches(ambiguous, ambiguous), /blockers/);
  assert.equal(classifyStore(store([drawer('shared', { sharedDrawer: true }), drawer('legacy')])).mode, 'blocked');
});

test('a zero cash balance does not make a drawer with any financial document disposable', () => {
  for (const kind of Object.keys(documents())) {
    const result = classifyStore(store([drawer('cash', { expectedCashMinor: '1' }), drawer('document', { documents: { ...documents(), [kind]: 1 } })]));
    assert.equal(result.mode, 'blocked', kind);
  }
});

test('requires the same database and exact legacy IDs while permitting live balance changes', () => {
  const plan = createPlan([store([drawer('a', { expectedCashMinor: '100' })])], 'db');
  const latest = createPlan([store([drawer('a', { expectedCashMinor: '150' })])], 'db');
  assert.doesNotThrow(() => assertPlanMatches(plan, latest));
  assert.throws(() => assertPlanMatches(plan, { ...latest, databaseFingerprint: 'another' }), /another database/);
  assert.throws(() => assertPlanMatches(plan, createPlan([store([drawer('a'), drawer('new')])], 'db')), /IDs changed/);
});

test('reusing an applied plan skips an already shared store rather than creating a new shift', () => {
  const plan = createPlan([store([drawer('a'), drawer('b')])], 'db');
  const applied = createPlan([store([drawer('a', { sharedDrawer: true })])], 'db');
  assert.doesNotThrow(() => assertPlanMatches(plan, applied));
});

test('database fingerprint omits credentials and plan creation is private and exclusive', () => {
  assert.equal(databaseFingerprint('postgresql://one:secret@localhost:5432/app?schema=public'), databaseFingerprint('postgresql://two:other@localhost:5432/app'));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'korea-personal-plan-'));
  const filename = path.join(directory, 'plan.json');
  try {
    writePrivatePlan(filename, createPlan([store([])], 'db'));
    assert.throws(() => writePrivatePlan(filename, {}), /EEXIST/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(filename).mode & 0o077, 0);
    assert.throws(() => writePrivatePlan('relative-plan.json', {}), /absolute/);
    fs.mkdirSync(path.join(directory, '.git'));
    assert.throws(() => writePrivatePlan(path.join(directory, 'bad.json'), {}), /outside Git/);
    fs.rmdirSync(path.join(directory, '.git'));
  } finally { if (fs.existsSync(filename)) fs.unlinkSync(filename); fs.rmdirSync(directory); }
});
