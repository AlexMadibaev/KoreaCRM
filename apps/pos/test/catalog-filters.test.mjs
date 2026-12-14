import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryNotice, filterCachedProducts, posCatalogPath, readPosSaleOffer } from '../src/catalog-filters.ts';

test('POS category and search filters use server paging', () => {
  assert.equal(posCatalogPath('store-a', 'Missha', 'category-a', 2), '/stores/store-a/pos-products?page=2&limit=24&search=Missha&categoryId=category-a');
  assert.equal(posCatalogPath('store-a', '', 'uncategorized', 1), '/stores/store-a/pos-products?page=1&limit=24&uncategorized=true');
});

test('sale offer reads current price and available stock from a store POS catalog by exact SKU', async () => {
  const result = await readPosSaleOffer({ get: async path => {
    assert.equal(path, '/stores/store-a/pos-products?sku=A%2F10+%2B&limit=1');
    return { items: [{ id: 'product-1', active: true, priceMinor: 0, availableQuantity: 0 }] };
  } }, 'store-a', { id: 'product-1', sku: 'A/10 +' });
  assert.deepEqual(result, { priceMinor: 0, available: 0 });
});

test('sale offer rejects stale product IDs and unsellable catalog items', async () => {
  const product = { id: 'product-1', sku: 'SKU-1' };
  for (const item of [
    { id: 'a-replacement', active: true, priceMinor: 12900 },
    { id: product.id, active: false, priceMinor: 12900 },
    { id: product.id, active: true, priceMinor: null },
  ]) {
    await assert.rejects(readPosSaleOffer({ get: async () => ({ items: [item] }) }, 'store-a', product), /нет активной цены/);
  }
});

test('offline category filter matches the selected category', () => {
  const row = (categoryId, name) => ({ categoryId, name, sku: name, barcodes: [], active: true, priceMinor: 100, availableQuantity: 2 });
  const products = [row('category-a', 'Cream'), row('category-b', 'Toner'), row(null, 'Mask')];
  assert.deepEqual(filterCachedProducts(products, '', 'category-a').map(product => product.name), ['Cream']);
  assert.deepEqual(filterCachedProducts(products, 'mask', 'uncategorized').map(product => product.name), ['Mask']);
});

test('offline catalog keeps zero and negative stock products sellable', () => {
  const row = { categoryId: null, name: 'Cream', sku: 'A', barcodes: [], active: true, priceMinor: 100 };
  const products = [{ ...row, availableQuantity: 0 }, { ...row, availableQuantity: -2 }, { ...row, active: false, availableQuantity: 0 }, { ...row, priceMinor: null, availableQuantity: 0 }];
  assert.deepEqual(filterCachedProducts(products, '', 'all'), products.slice(0, 2));
});

test('category notice explains why only "all products" is shown', () => {
  assert.equal(categoryNotice({ rows: [{ id: 'category-a', name: 'Кремы' }] }), '');
  assert.match(categoryNotice({ rows: [] }), /не назначены/);
  assert.match(categoryNotice({ rows: [{ id: 'uncategorized', name: 'Без категории' }] }), /не назначены/);
  assert.match(categoryNotice({ status: 404 }), /не обновлён/);
  assert.match(categoryNotice({ status: 400 }), /Не удалось/);
});
