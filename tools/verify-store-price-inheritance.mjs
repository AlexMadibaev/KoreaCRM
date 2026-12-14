import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const database = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['localhost', '127.0.0.1'].includes(database.hostname) && /^\/koreacrm_deploy_check_store_prices_\w+$/.test(database.pathname), 'Use a fresh local koreacrm_deploy_check_store_prices_* database');
const login = process.env.SEED_OWNER_LOGIN;
const password = process.env.SEED_OWNER_PASSWORD;
assert.ok(login && password, 'Seed the test database with owner credentials and KOREACRM_CREATE_DEFAULT_STORE=0');
process.env.JWT_SECRET = randomBytes(32).toString('hex');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('./dist/app.module.js');
const db = new PrismaClient();
let app;

try {
  assert.equal(await db.store.count(), 0, 'Use a fresh test database with no stores');
  assert.equal(await db.product.count(), 0, 'Use a fresh test database with no products');
  app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  let token;
  async function request(path, { method = 'GET', body, status = 200 } = {}) {
    const response = await fetch(url + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    return response.json();
  }
  token = (await request('/auth/login', { method: 'POST', body: { login, password }, status: 201 })).accessToken;
  const create = (code, name = code, status = 201) => request('/store-management', { method: 'POST', body: { code, name }, status });
  const first = await create('FIRST');
  assert.equal(await db.storeProductSettings.count(), 0);

  const fixtures = [
    { sku: 'REGULAR', price: 1200, active: true },
    { sku: 'FREE', price: 0, active: true },
    { sku: 'OFF_FOR_STORE', price: 2500, active: false },
    { sku: 'NO_PRICE', price: null, active: true },
    { sku: 'ARCHIVED', price: 4000, active: true, deletedAt: new Date() },
  ].map(item => ({ ...item, id: randomUUID() }));
  await db.product.createMany({ data: fixtures.map(({ id, sku, deletedAt }) => ({ id, sku, name: sku, deletedAt })) });
  await db.storeProductSettings.createMany({
    data: fixtures.map(({ id, price, active }) => ({ storeId: first.id, productId: id, priceMinor: price, active, costBasisMinor: 100, minStock: 3 })),
  });

  const ayni = await create('LEGACY_AYNI', 'Новое название эталонной точки');
  const regular = fixtures[0];
  const getSettings = (storeId, productId) => db.storeProductSettings.findUnique({ where: { storeId_productId: { storeId, productId } } });
  assert.equal((await getSettings(ayni.id, regular.id)).priceMinor, 1200, 'Sole existing store can seed the second store');
  await db.storeProductSettings.update({
    where: { storeId_productId: { storeId: ayni.id, productId: regular.id } },
    data: { priceMinor: 1995, costBasisMinor: 700, minStock: 5 },
  });
  await request(`/stores/${ayni.id}/stock/adjustments`, {
    method: 'POST', status: 201, body: { productId: regular.id, type: 'CORRECTION', delta: 20, comment: 'Store price test' },
  });
  const testStore = await db.store.create({ data: { name: 'TEST', code: 'TEST' } });

  const fresh = await create('FRESH');
  const price = await getSettings(fresh.id, regular.id);
  assert.deepEqual([price.priceMinor, price.active, price.costBasisMinor, price.minStock], [1995, true, null, 0]);
  assert.equal(await db.stock.count({ where: { storeId: fresh.id } }), 0);
  assert.equal(await db.storeProductSettings.count({ where: { storeId: testStore.id } }), 0);
  assert.equal((await getSettings(first.id, regular.id)).priceMinor, 1200, 'Existing branches retain their prices');
  assert.equal((await getSettings(ayni.id, regular.id)).costBasisMinor, 700);
  assert.equal(await getSettings(fresh.id, fixtures[3].id), null, 'No settings for unpriced items');
  assert.equal(await getSettings(fresh.id, fixtures[4].id), null, 'No settings for archived items');

  const catalog = await request(`/stores/${fresh.id}/pos-products`);
  const entry = sku => catalog.items.find(product => product.sku === sku);
  assert.deepEqual([entry('REGULAR').priceMinor, entry('REGULAR').active, entry('REGULAR').availableQuantity], [1995, true, 0]);
  assert.equal(entry('FREE').priceMinor, 0);
  assert.deepEqual([entry('OFF_FOR_STORE').priceMinor, entry('OFF_FOR_STORE').active], [2500, false]);
  assert.equal(entry('NO_PRICE').priceMinor, null);
  assert.equal(entry('ARCHIVED'), undefined);
  await create('FRESH', 'Duplicate code', 409);
  assert.equal(await db.storeProductSettings.count({ where: { storeId: fresh.id } }), 3);

  await db.store.update({ where: { id: ayni.id }, data: { status: 'ARCHIVED' } });
  const noReference = await create('NO_REFERENCE');
  assert.equal(await db.storeProductSettings.count({ where: { storeId: noReference.id } }), 0, 'Several unrelated stores are not an unambiguous price source');
  await db.store.update({ where: { id: ayni.id }, data: { status: 'ACTIVE' } });

  const [concurrent] = await Promise.all([
    create('CONCURRENT'),
    request(`/products/${regular.id}/price`, { method: 'PATCH', body: { priceMinor: 3145 } }),
  ]);
  assert.equal((await getSettings(concurrent.id, regular.id)).priceMinor, 3145, 'Concurrent store creation and network price update maintain the same price');
  console.log('STORE_PRICE_INHERITANCE_HTTP_PASS: Айни, fallback, zero, availability, no stock or cost copy and concurrent network price update');
} finally {
  await app?.close();
  await db.$disconnect();
}
