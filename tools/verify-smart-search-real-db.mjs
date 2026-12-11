import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const url = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/koreacrm_deploy_check_/.test(url.pathname), 'Use an isolated local koreacrm_deploy_check_* database');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const { CatalogService } = require('./dist/catalog/catalog.service.js');
const { ProductsOverviewService } = require('./dist/catalog/products-overview.js');
const { StockService } = require('./dist/stock/stock.service.js');
const db = new PrismaClient();
try {
  // Archive only fixtures from earlier runs of this check, in its guarded test DB.
  await db.product.updateMany({ where: { OR: ['EYE-', 'MASK-', 'DEL-', 'FILLER-'].map(prefix => ({ sku: { startsWith: prefix } })) }, data: { deletedAt: new Date() } });
  const run = randomUUID().slice(0, 8);
  const store = await db.store.create({ data: { code: `SEARCH${run}`.toUpperCase(), name: `Проверка поиска ${run}` } });
  const other = await db.store.create({ data: { code: `OTHER${run}`.toUpperCase(), name: 'Другая точка' } });
  const brand = await db.brand.upsert({ where: { name: 'Numbuzin' }, create: { name: 'Numbuzin' }, update: {} });
  const category = await db.category.create({ data: { name: `Поиск ${run}` } });
  const eye = await db.product.create({ data: { name: 'NUMBUZIN No.9 NAD+ Retinol Volumetox Eye Cream', sku: `EYE-${run}`, brandId: brand.id, categoryId: category.id, barcodes: { create: [{ value: `880${Date.now()}` }] } } });
  await db.product.create({ data: { name: 'Numbuzin No.5 Vitamin Sheet Mask', sku: `MASK-${run}`, brandId: brand.id } });
  await db.product.create({ data: { name: 'Numbuzin Eye Deleted Product', sku: `DEL-${run}`, deletedAt: new Date() } });
  await db.storeProductSettings.createMany({ data: [{ storeId: store.id, productId: eye.id, priceMinor: 12300, active: true }, { storeId: other.id, productId: eye.id, priceMinor: 8400, active: true }] });
  const stockService = new StockService(db);
  const actor = await db.user.findUniqueOrThrow({ where: { login: 'search-demo' } });
  for (const [storeId, delta] of [[store.id, 7], [other.id, 11]]) await stockService.applyMovement({ storeId, productId: eye.id, delta, type: 'CORRECTION', sourceType: 'MANUAL_ADJUSTMENT', sourceId: randomUUID(), actorId: actor.id, comment: 'Данные проверки поиска' });
  await db.product.createMany({ data: Array.from({ length: 1649 }, (_, index) => ({ name: `Другой тестовый товар ${run} ${index}`, sku: `FILLER-${run}-${index}` })) });
  const catalog = new CatalogService(db), overview = new ProductsOverviewService(db), stock = new StockService(db);
  const access = { userId: 'isolated-check', allStores: true, storeIds: [], permissions: ['products.view', 'inventory.view'] };
  const queries = ['Numbuzin eye', 'eye numb', 'NUMBUZIN EYE', 'numbuzni eye', 'нумбузин eye', 'тгьигяшт ун'];
  for (const search of queries) {
    const [web, pos, picking, stocks] = await Promise.all([
      overview.list({ search, storeId: store.id, page: 1, limit: 20 }, access),
      catalog.posProducts(store.id, { search, page: 1, limit: 20 }),
      catalog.products({ search, page: 1, limit: 20 }),
      stock.list(store.id, { search, page: 1, limit: 20 }),
    ]);
    for (const page of [web, pos, picking, stocks]) assert.equal(page.total, 1, search);
    assert.equal(web.items[0].id, eye.id);
    assert.equal(pos.items[0].id, eye.id);
    assert.equal(picking.items[0].id, eye.id);
    assert.equal(stocks.items[0].productId, eye.id);
    assert.equal(web.items[0].priceMinor, '12300');
    assert.equal(web.items[0].costMinor, null);
    assert.equal(web.items[0].stock[store.id], 7);
    assert.equal(pos.items[0].priceMinor, 12300);
    assert.equal(pos.items[0].brandName, 'Numbuzin');
    assert.equal(stocks.items[0].quantity, 7);
  }
  for (const service of [
    (page, search) => overview.list({ search, storeId: store.id, page, limit: 1 }, access),
    (page, search) => catalog.posProducts(store.id, { search, page, limit: 1 }),
    (page, search) => catalog.products({ search, page, limit: 1 }),
  ]) {
    const first = await service(1, 'n'), second = await service(2, 'n'), empty = await service(3, 'n');
    assert.equal(first.total, 2); assert.equal(second.total, 2); assert.equal(empty.total, 2);
    assert.notEqual(first.items[0].id, second.items[0].id); assert.equal(empty.items.length, 0);
    assert.equal((await service(1, 'несуществующееназвание')).total, 0);
  }
  assert.equal((await overview.list({ search: 'eye numb', storeId: other.id, page: 1, limit: 20 }, access)).items[0].priceMinor, '8400');
  assert.equal((await overview.list({ search: 'eye numb', storeId: store.id, status: 'INACTIVE', page: 1, limit: 20 }, access)).total, 0);
  await assert.rejects(overview.list({ search: 'eye numb', storeId: other.id, page: 1, limit: 20 }, { ...access, allStores: false, storeIds: [store.id] }), /Store access denied/);
  const barcode = (await db.productBarcode.findFirstOrThrow({ where: { productId: eye.id } })).value;
  assert.equal((await catalog.products({ search: barcode, page: 1, limit: 20 })).items[0].id, eye.id);
  const started = performance.now();
  for (let index = 0; index < 10; index++) await overview.list({ search: 'eye numb', storeId: store.id, page: 1, limit: 20 }, access);
  console.log(JSON.stringify({ result: 'ok', catalogSize: await db.product.count({ where: { deletedAt: null } }), queries, meanWarmApiMs: Math.round((performance.now() - started) / 10), storeId: store.id, storeCode: store.code, checks: ['cabinet/POS/picking/stock agree', 'first letter', 'word order/case/typos/layout', 'paging and total count', 'prices and quantities remain store-specific', 'deleted products excluded', 'foreign store refused', 'cost fields hidden'] }, null, 2));
} finally { await db.$disconnect(); }
