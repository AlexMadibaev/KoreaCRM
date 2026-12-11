import assert from 'node:assert/strict';
import test from 'node:test';
import { searchProducts, createSearchCatalog } from '../src/product-search.ts';
const product = (name, sku = name, barcodes = []) => ({ id: sku, name, sku, barcodes });
const rows = [product('MEDICUBE PDRN Pink Peptide Serum', 'MC1', ['8801234567890']), product('КРЕМ ДЛЯ ЛИЦА', 'KR2'), product('Anua Heartleaf Toner', 'AN3')];
test('product search ignores case, punctuation, word order and accepts word prefixes', () => {
  for (const query of ['medicube', 'MEDICUBE', 'Medicube', 'medi', 'pink medi', 'serum pdrn', 'крем лица', 'Крем для']) assert.equal(searchProducts(rows, query).length, 1, query);
});
test('small spelling mistakes and transpositions find products, short/numeric guesses do not', () => {
  for (const query of ['medicub', 'medicbe', 'meidcube', 'heatrleaf', 'сыворотка']) {
    if (query === 'сыворотка') assert.equal(searchProducts(rows, query).length, 0);
    else assert.equal(searchProducts(rows, query).length, 1, query);
  }
  assert.equal(searchProducts(rows, 'mc2').length, 0);
  assert.equal(searchProducts(rows, '8801234567891').length, 0);
  assert.equal(searchProducts(rows, '8801234567890')[0].sku, 'MC1');
});
test('exact name/identifier ranks before fuzzy matches; all words must match', () => {
  const data=[product('Medicube', 'A'), product('MEDICUB', 'B')];
  assert.equal(searchProducts(data,'medicub')[0].sku,'B');
  assert.equal(searchProducts(rows,'medicube toner').length,0);
});
test('online search loads beyond first page, deduplicates concurrent requests and retries unstable revisions', async () => {
  let calls=0, revision='1';
  const load=createSearchCatalog(async page=>{calls++; return {items:[rows[page-1]],total:3};},async()=>revision);
  const [a,b]=await Promise.all([load(),load()]);
  assert.deepEqual(a,rows); assert.deepEqual(b,rows); assert.equal(calls,3);
  assert.equal(searchProducts(a,'anua').length,1);
  let revisionCalls=0;
  const retry=createSearchCatalog(async()=>({items:[rows[0]],total:1}),async()=>String(++revisionCalls===1?1:2));
  assert.equal((await retry()).length,1);
  const failed=createSearchCatalog(async()=>({items:[],total:10}),async()=>revision);
  await assert.rejects(failed(),/не полностью/);
  const changing=createSearchCatalog(async()=>({items:[rows[0]],total:1}),async()=>String(++revisionCalls));
  await assert.rejects(changing(),/изменяется/);
});
