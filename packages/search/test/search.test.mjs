import assert from 'node:assert/strict';
import test from 'node:test';
import { createProductSearchIndex } from '../src/index.cjs';
const products = [
  { id: 'eye', name: 'NUMBUZIN No.9 NAD+ Retinol Volumetox Eye Cream', sku: 'KR-100', brand: { name: 'Numbuzin' }, barcodes: ['8801234567890'] },
  { id: 'mask', name: 'Numbuzin No.5 Vitamin Sheet Mask', sku: 'KR-101', brand: { name: 'Numbuzin' } },
  { id: 'brand', name: 'Pink Peptide Serum', sku: 'MC-200', brandName: 'Medicube' },
  { id: 'cream', name: 'Крем для лица', sku: 'KR-102' },
];
const search = createProductSearchIndex(products);
test('first letters and words in any order find the product from the complaint', () => {
  for (const query of ['Numbuzin eye', 'eye numb', 'NUMBUZIN EYE', 'numb eye cream', 'Numbuzin No.9 Eye', 'Numbuzin—eye']) assert.equal(search(query)[0]?.id, 'eye', query);
  assert.deepEqual(search('n').map(product => product.id), ['eye', 'mask']);
  assert.equal(search('n e')[0]?.id, 'eye');
  assert.equal(search('numb serum').length, 0);
});
test('brand, Cyrillic name, wrong keyboard layout and small typos share one policy', () => {
  for (const query of ['numbuzni eye', 'нумбузин eye', 'тгьигяшт ун', 'Numbuziin eye']) assert.equal(search(query)[0]?.id, 'eye', query);
  for (const query of ['medicube serum', 'meduc serum', 'ьувшсгиу', 'Медицубе serum']) assert.equal(search(query)[0]?.id, 'brand', query);
  assert.equal(search('лица кр')[0]?.id, 'cream');
});
test('identifiers stay exact or literal partial matches and never become typo guesses', () => {
  assert.equal(search('8801234567890')[0]?.id, 'eye');
  assert.equal(search('kr-101')[0]?.id, 'mask');
  assert.equal(search('8801234567891').length, 0);
  assert.equal(search('KR-103').length, 0);
  assert.equal(search('%').length, products.length);
});
test('one-letter suggestions do not mix in words from the other keyboard layout', () => {
  const lookup = createProductSearchIndex([...products, { id: 'other', name: 'Тестовый товар', sku: 'OTHER' }]);
  assert.deepEqual(lookup('n').map(product => product.id), ['eye', 'mask']);
});
