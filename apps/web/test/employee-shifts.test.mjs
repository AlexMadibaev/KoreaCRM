import assert from 'node:assert/strict';
import test from 'node:test';
import { activeEmployeeShift, availableOrderShifts } from '../lib/employee-shifts.ts';

test('orders use shared cash drawer opened by another employee only with own active personal shift', () => {
  const shifts = [
    { id: 'shared', sharedDrawer: true, openedById: 'other' },
    { id: 'other-shared', sharedDrawer: true, openedById: 'me' },
    { id: 'legacy-own', sharedDrawer: false, openedById: 'me' },
    { id: 'legacy-other', sharedDrawer: false, openedById: 'other' },
  ];
  const context = { current: { id: 'shared', employeeShiftId: 'personal', status: 'OPEN' }, drawer: { id: 'shared', shared: true } };
  assert.deepEqual(availableOrderShifts(shifts, 'me', context).map(shift => shift.id), ['shared', 'legacy-own']);
  assert.deepEqual(availableOrderShifts(shifts, 'me', null).map(shift => shift.id), ['legacy-own']);
  assert.deepEqual(availableOrderShifts(shifts, 'me', { ...context, current: { ...context.current, status: 'CLOSED' } }).map(shift => shift.id), ['legacy-own']);
});

test('a cash drawer ID alone never counts as an active personal shift', () => {
  assert.equal(activeEmployeeShift(null), null);
  assert.equal(activeEmployeeShift({ current: { id: 'drawer', status: 'OPEN' } }), null);
  const current = { id: 'drawer', employeeShiftId: 'personal', status: 'OPEN' };
  assert.equal(activeEmployeeShift({ current }), current);
});
