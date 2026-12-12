import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasUnsentShiftSales, projectShiftCash, saleBelongsToShift } from './shift-projection.ts';

test('cash projection includes only unsent cash payments for the current shift', () => {
  const sale = (shiftId, status, cash, card) => ({ status, payloadJson: JSON.stringify({ cashShiftId: shiftId, payments: [{ paymentMethodId: 'cash', amountMinor: cash }, { paymentMethodId: 'card', amountMinor: card }] }) });
  const projected = projectShiftCash('50000', 'shift-a', ['cash'], [sale('shift-a', 'PENDING', '12000', '30000'), sale('shift-a', 'ERROR', '7000', '0'), sale('shift-a', 'SYNCED', '8000', '0'), sale('shift-b', 'PENDING', '9000', '0')]);
  assert.deepEqual(projected, { expectedCashMinor: 69000n, queuedCashMinor: 19000n });
});

test('personal cash projection excludes another session in the same shared drawer', () => {
  const entry = (employeeShiftId, status, amount) => ({ status, payloadJson: JSON.stringify({ cashShiftId: 'drawer', employeeShiftId, payments: [{ paymentMethodId: 'cash', amountMinor: amount }] }) });
  const queue = [entry('closed-personal', 'CONFLICT', '99000'), entry('current-personal', 'PENDING', '500'), entry('current-personal', 'SYNCED', '800'), entry(undefined, 'ERROR', '7000')];
  assert.deepEqual(projectShiftCash('1000', 'drawer', ['cash'], queue, 'current-personal'), { expectedCashMinor: 1500n, queuedCashMinor: 500n });
  assert.equal(hasUnsentShiftSales('drawer', 'current-personal', [queue[0], queue[2], queue[3]]), false);
  assert.equal(hasUnsentShiftSales('drawer', 'current-personal', queue), true);
});

test('a pending card receipt blocks only its own personal shift', () => {
  const queue = [{ status: 'ERROR', payloadJson: JSON.stringify({ cashShiftId: 'drawer', employeeShiftId: 'personal-a', payments: [{ paymentMethodId: 'card', amountMinor: '5000' }] }) }];
  assert.equal(hasUnsentShiftSales('drawer', 'personal-a', queue), true);
  assert.equal(hasUnsentShiftSales('drawer', 'personal-b', queue), false);
  assert.equal(saleBelongsToShift({ cashShiftId: 'drawer', employeeShiftId: 'personal-a' }, 'drawer', 'personal-b'), false);
  assert.equal(saleBelongsToShift({ cashShiftId: 'legacy' }, 'legacy'), true);
});
