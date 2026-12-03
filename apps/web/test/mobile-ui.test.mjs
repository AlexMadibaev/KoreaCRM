import test from 'node:test';
import assert from 'node:assert/strict';
import { cabinetGroups } from '../lib/cabinet-navigation.ts';
import { MOBILE_UI_DEFAULT, mobileTabActive, mobileTabs, parseMobileUi } from '../lib/mobile-ui.ts';

const allPermissions = [...new Set(cabinetGroups.flatMap(group => group.links.flatMap(link => link.permission ? [link.permission].flat() : [])))];

test('the new phone view stays opt-in until the rollout default is changed', () => {
  assert.equal(MOBILE_UI_DEFAULT, 'classic');
  assert.equal(parseMobileUi(null), 'classic');
  assert.equal(parseMobileUi('new'), 'new');
  assert.equal(parseMobileUi('unexpected'), 'classic');
});

test('an owner gets overview, sales and products in the bottom bar', () => {
  assert.deepEqual(mobileTabs(cabinetGroups, allPermissions, 'OWNER').map(tab => tab.href), ['/dashboard', '/sales', '/products']);
});

test('the bottom bar only offers sections the employee may open', () => {
  assert.deepEqual(mobileTabs(cabinetGroups, ['orders.view'], 'ORDER_VIEWER').map(tab => tab.href), ['/orders']);
  assert.deepEqual(mobileTabs(cabinetGroups, ['sales.view', 'customers.view', 'inventory.view', 'products.view'], 'CASHIER').map(tab => tab.href), ['/sales', '/products', '/customers']);
  assert.deepEqual(mobileTabs(cabinetGroups, [], 'NOBODY'), []);
});

test('a tab stays active on its nested pages only', () => {
  assert.ok(mobileTabActive('/products', '/products/abc'));
  assert.ok(!mobileTabActive('/sales', '/sales-report'));
});
