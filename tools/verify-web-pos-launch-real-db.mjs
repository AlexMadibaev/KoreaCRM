import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const database = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(database.hostname) && /^\/koreacrm_deploy_check_/.test(database.pathname), 'Use an isolated local koreacrm_deploy_check_* database');
const base = new URL(process.env.WEB_POS_CHECK_API ?? 'http://127.0.0.1:3038');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Use a loopback test API');
assert.ok(process.env.SEED_OWNER_LOGIN && process.env.SEED_OWNER_PASSWORD, 'Supply the isolated test owner credentials');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const { FinanceService } = require('./dist/finance/finance.service.js');
const db = new PrismaClient();
async function request(path, body, token) {
  const response = await fetch(new URL(path, base), { method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
try {
  const owner = await db.user.findUniqueOrThrow({ where: { login: process.env.SEED_OWNER_LOGIN } });
  const store = await db.store.findUniqueOrThrow({ where: { code: process.env.WEB_POS_CHECK_STORE_CODE ?? 'SEARCH5E45076E' } });
  const fixtureDeviceId = 'POS-WEB-CHECK-LOCAL';
  if (!await db.cashShift.findFirst({ where: { storeId: store.id, deviceId: fixtureDeviceId, status: 'OPEN' } })) {
    await new FinanceService(db).openShift(store.id, { deviceId: fixtureDeviceId, openingCashMinor: '0' }, owner.id);
  }
  assert.equal((await request('/auth/web-pos-launch', {})).status, 401);
  const login = await request('/auth/login', { login: process.env.SEED_OWNER_LOGIN, password: process.env.SEED_OWNER_PASSWORD });
  assert.equal(login.status, 201);
  const launch = await request('/auth/web-pos-launch', {}, login.body.accessToken);
  assert.equal(launch.status, 201);
  const context = await request('/auth/web-pos-context', { launchToken: launch.body.launchToken });
  assert.equal(context.status, 201);
  assert.equal(context.body.selectedStoreId, store.id);
  assert.ok(context.body.stores.find(value => value.id === store.id)?.hasOwnOpenShift);
  const deviceId = `POS-WEB-${randomUUID()}`;
  const input = { launchToken: launch.body.launchToken, deviceId, storeId: store.id };
  const session = await request('/auth/web-pos-session', input);
  assert.equal(session.status, 201);
  const me = await request('/auth/me', undefined, session.body.accessToken);
  assert.equal(me.status, 200);
  assert.equal(me.body.userId, owner.id);
  assert.equal(me.body.posDeviceId, deviceId);
  assert.deepEqual(me.body.storeIds, [store.id]);
  assert.equal(me.body.allStores, false);
  assert.equal((await request('/auth/web-pos-session', input)).status, 401);
  const another = context.body.stores.find(value => value.id !== store.id);
  if (another) assert.equal((await request(`/stores/${another.id}/pos-products?limit=1`, undefined, session.body.accessToken)).status, 403);
  assert.equal((await request(`/stores/${store.id}/pos-devices`, { deviceId, appVersion: 'web-check' }, session.body.accessToken)).status, 201);
  assert.equal((await request(`/stores/${store.id}/finance/cash-shifts?limit=100`, undefined, session.body.accessToken)).status, 200);
  assert.equal((await request('/customers?limit=100', undefined, session.body.accessToken)).status, 200);
  assert.equal((await request('/auth/me', undefined, login.body.accessToken)).status, 200);
  // No live test device/session is left behind by this API verification.
  await request('/auth/logout', { refreshToken: session.body.refreshToken });
  await request('/auth/logout', { refreshToken: login.body.refreshToken });
  await db.posDevice.delete({ where: { deviceId } });
  console.log('Web POS handoff verified: own shift, independent scoped session, replay refusal, cabinet session preserved.');
} finally { await db.$disconnect(); }
