import assert from 'node:assert/strict';
import test from 'node:test';
import { posStoreView } from '../src/pos-store-label.ts';

test('POS uses the requested shop labels without changing store IDs, codes or other data', () => {
  for (const [code, name, display] of [['LEGACY_AYNI', 'Магазин Айни', 'Айни'], ['LEGACY_SADBARG', 'Sadbarg', 'Садбарг'], ['TEST', 'TEST', 'Демо'], ['DEMO', 'Демо-магазин', 'Демо']]) {
    const original = { id: 'store-id', code, name, hasOwnOpenShift: true };
    assert.deepEqual(posStoreView(original), { ...original, name: display });
    assert.equal(original.name, name);
  }
  const future = { id: 'future-shop', code: 'NEW_SHOP', name: 'Новый магазин' };
  assert.deepEqual(posStoreView(future), future);
});
