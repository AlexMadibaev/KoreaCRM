import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';

const target = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname) && /^\/koreacrm_deploy_check_posconnect_/.test(target.pathname), 'Use an isolated local koreacrm_deploy_check_posconnect_* DB');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const { hash } = require('argon2');
const db = new PrismaClient({ errorFormat: 'minimal' });
const listener = net.createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
let server;
try {
  const suffix = randomUUID().slice(0, 8), password = 'LocalPosConnect-2026!';
  const role = await db.role.findUniqueOrThrow({ where: { code: 'CASHIER' } });
  const stores = await Promise.all(['A', 'B'].map(letter => db.store.create({ data: { name: `Кассы ${letter} ${suffix}`, code: `CONNECT${letter}${suffix.toUpperCase()}` } })));
  const passwordHash = await hash(password);
  const users = await Promise.all([0, 1, 2].map(index => db.user.create({ data: { login: `connect-${index}-${suffix}`, name: `Кассир ${index}`, passwordHash, roleId: role.id, primaryStoreId: stores[index === 2 ? 1 : 0].id, stores: { create: (index === 1 ? stores : [stores[index === 2 ? 1 : 0]]).map(store => ({ storeId: store.id })) } } })));
  server = spawn(process.execPath, ['apps/api/dist/main.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, API_PORT: String(port), API_HOST: '127.0.0.1', JWT_SECRET: `local-connect-check-${randomUUID()}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { logs = (logs + data).slice(-2000); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(logs);
    if (await fetch(base + '/health').then(r => r.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const call = async (path, body, status = 201, token) => {
    const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await r.json(); assert.equal(r.status, status, `${path}: ${JSON.stringify(result)}`); return result;
  };
  const context = (index, deviceId, suppliedPassword = password, expected = 201) => call('/auth/pos-password-context', { login: users[index].login, password: suppliedPassword, deviceId }, expected);
  const sessions = [];
  for (let i = 0; i < 6; i++) {
    const deviceId = `POS-${i % 2 ? 'WEB-' : ''}${randomUUID()}`;
    const launch = await context(0, deviceId);
    assert.equal(launch.selectedStoreId, stores[0].id);
    assert.deepEqual(launch.stores.map(store => store.id), [stores[0].id]);
    const tokens = await call('/auth/web-pos-session', { launchToken: launch.launchToken, deviceId, storeId: stores[0].id });
    const me = await call('/auth/me', undefined, 200, tokens.accessToken);
    assert.deepEqual(me.storeIds, [stores[0].id]); assert.equal(me.posDeviceId, deviceId);
    assert.equal(me.permissions.includes('settings.edit'), false);
    await call(`/stores/${stores[0].id}/pos-devices`, { deviceId, appVersion: '0.2.15-check' }, 201, tokens.accessToken);
    sessions.push({ deviceId, tokens });
  }
  assert.equal(await db.posDevice.count({ where: { storeId: stores[0].id } }), 6);
  for (const session of sessions.slice(0, 2)) await call(`/stores/${stores[0].id}/finance/cash-shifts`, { deviceId: session.deviceId, openingCashMinor: '0' }, 201, session.tokens.accessToken);
  assert.equal(await db.cashShift.count({ where: { storeId: stores[0].id, status: 'OPEN' } }), 2);
  const same = await context(1, sessions[0].deviceId);
  assert.equal(same.selectedStoreId, stores[0].id);
  await call('/auth/web-pos-session', { launchToken: same.launchToken, deviceId: sessions[0].deviceId, storeId: stores[0].id });
  const unbound = `POS-${randomUUID()}`;
  const choose = await context(1, unbound);
  assert.equal(choose.selectedStoreId, null); assert.equal(choose.stores.length, 2);
  await call('/auth/web-pos-session', { launchToken: choose.launchToken, deviceId: unbound, storeId: stores[1].id });
  await call('/auth/web-pos-session', { launchToken: choose.launchToken, deviceId: unbound, storeId: stores[1].id }, 401);
  const deniedDevice = `POS-${randomUUID()}`;
  await context(0, deniedDevice, 'wrong-password', 401);
  assert.equal(await db.posDevice.count({ where: { deviceId: deniedDevice } }), 0);
  const denied = await context(2, deniedDevice);
  await call('/auth/web-pos-session', { launchToken: denied.launchToken, deviceId: deniedDevice, storeId: stores[0].id }, 403);
  assert.equal(await db.posDevice.count({ where: { deviceId: deniedDevice } }), 0);
  await db.posDevice.update({ where: { deviceId: sessions[0].deviceId }, data: { status: 'DISABLED' } });
  await context(0, sessions[0].deviceId, password, 403);
  const revokeDevice = `POS-${randomUUID()}`;
  const revoke = await context(0, revokeDevice);
  await db.userStore.delete({ where: { userId_storeId: { userId: users[0].id, storeId: stores[0].id } } });
  await call('/auth/web-pos-session', { launchToken: revoke.launchToken, deviceId: revokeDevice, storeId: stores[0].id }, 403);
  assert.equal(await db.posDevice.count({ where: { deviceId: revokeDevice } }), 0);
  console.log(JSON.stringify({ passed: true, simultaneousDevices: 6, simultaneousCashShifts: 2, automaticRegistration: true, noStoreCodeRequired: true, permissionsAndRevocation: true, noPersonalShiftChanges: true }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { server?.kill(); await db.$disconnect(); }
