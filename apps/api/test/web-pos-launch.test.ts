import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { JwtService } from '@nestjs/jwt';
import type { DatabaseService } from '../src/database.service';
import type { AccessContext } from '../src/auth/policy';
import { AuthService } from '../src/auth/auth.service';
import { suggestedWebPosStore } from '../src/auth/web-pos-store';

const store = (id: string, hasOpenShift = false, hasOwnOpenShift = false) => ({ id, name: id, code: id, hasOpenShift, hasOwnOpenShift });

test('web POS prefers the employee shift and never guesses between multiple own shifts', () => {
  assert.equal(suggestedWebPosStore([store('primary', true), store('own', true, true)], 'primary'), 'own');
  assert.equal(suggestedWebPosStore([store('one', true, true), store('two', true, true)], 'one'), null);
  assert.equal(suggestedWebPosStore([store('one'), store('open', true)], 'one'), 'open');
  assert.equal(suggestedWebPosStore([store('one', true), store('two', true)]), null);
  assert.equal(suggestedWebPosStore([store('one', true), store('two', true)], 'two'), 'two');
  assert.equal(suggestedWebPosStore([store('one'), store('two')], 'two'), 'two');
  assert.equal(suggestedWebPosStore([store('one'), store('two')]), null);
  assert.equal(suggestedWebPosStore([store('one')]), 'one');
  assert.equal(suggestedWebPosStore([]), null);
});

function fixture(sharedDrawer = false) {
  let active = true, maySell = true, deviceStatus = 'ACTIVE';
  const devices = new Map<string, { deviceId: string; storeId: string; status: string }>();
  const issued: Array<{ sub: string; posDeviceId: string }> = [];
  const audit: string[] = [];
  const available = [store('allowed'), store('primary')];
  const user = () => ({ id: 'user', login: 'cashier', name: 'Cashier', active, allStores: false, primaryStoreId: 'primary',
    stores: available.map(value => ({ storeId: value.id })),
    role: { code: 'CASHIER', permissions: maySell ? [{ permission: { code: 'sales.create' } }] : [] } });
  const db = {
    user: { findUnique: async () => user() },
    store: {
      findMany: async ({ where }: { where: { id: { in: string[] }; status: string; deletedAt: null } }) => {
        assert.equal(where.status, 'ACTIVE'); assert.equal(where.deletedAt, null);
        return available.filter(value => where.id.in.includes(value.id));
      },
      findFirst: async ({ where }: { where: { id?: string; code?: string } }) => available.find(value => where.id ? value.id === where.id : value.code === where.code?.toLowerCase()) ?? null,
    },
    employeeShift: { findMany: async () => [] },
    cashShift: { findMany: async ({ where }: { where: { storeId: { in: string[] }; status: string; archivedAt: null } }) => {
      assert.equal(where.status, 'OPEN'); assert.equal(where.archivedAt, null);
      return [{ storeId: 'allowed', openedById: 'user', sharedDrawer }].filter(value => where.storeId.in.includes(value.storeId));
    } },
    posDevice: {
      findUnique: async ({ where }: { where: { deviceId: string } }) => {
        const value = devices.get(where.deviceId);
        return value ? { ...value, status: deviceStatus, store: { status: 'ACTIVE', deletedAt: null } } : null;
      },
      create: async ({ data }: { data: { deviceId: string; storeId: string } }) => devices.set(data.deviceId, { ...data, status: 'ACTIVE' }),
    },
    refreshToken: { create: async () => undefined },
    auditLog: { create: async ({ data }: { data: { action: string } }) => audit.push(data.action) },
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
  };
  const service = new AuthService(db as unknown as DatabaseService, { signAsync: async (value: { sub: string; posDeviceId: string }) => { issued.push(value); return 'test-access'; } } as unknown as JwtService);
  const access: AccessContext = { userId: 'user', permissions: ['sales.create'], allStores: false, storeIds: ['allowed', 'primary'] };
  return { service, access, devices, issued, audit, disableUser: () => { active = false; }, revokeSales: () => { maySell = false; }, disableDevice: () => { deviceStatus = 'DISABLED'; } };
}

test('cabinet handoff selects the own shift and issues a separate store-bound POS session once', async () => {
  const f = fixture();
  const { launchToken } = await f.service.createWebPosLaunch(f.access);
  const context = await f.service.webPosContext(launchToken);
  assert.equal(context.selectedStoreId, 'allowed');
  assert.deepEqual(context.stores.map(value => value.id), ['allowed', 'primary']);
  const deviceId = `POS-WEB-${randomUUID()}`;
  const result = await f.service.startWebPosSession(launchToken, deviceId, 'allowed');
  assert.equal(result.accessToken, 'test-access');
  assert.deepEqual(f.issued, [{ sub: 'user', typ: 'access', posDeviceId: deviceId }]);
  assert.equal(f.devices.get(deviceId)?.storeId, 'allowed');
  assert.ok(f.audit.includes('POS_CABINET_LOGIN'));
  await assert.rejects(f.service.startWebPosSession(launchToken, deviceId, 'allowed'), UnauthorizedException);
  await assert.rejects(f.service.webPosContext(launchToken), UnauthorizedException);
});

test('a shared drawer opener with no active personal shift is not shown as still working', async () => {
  const f = fixture(true);
  const { launchToken } = await f.service.createWebPosLaunch(f.access);
  const context = await f.service.webPosContext(launchToken);
  const shared = context.stores.find(value => value.id === 'allowed');
  assert.equal(shared?.hasOpenShift, true);
  assert.equal(shared?.hasOwnOpenShift, false);
  assert.equal(f.issued.length, 0);
  assert.equal(f.devices.size, 0);
});

test('handoff rejects foreign stores, changed permissions, disabled users and disabled devices', async () => {
  for (const change of ['foreign', 'permission', 'user', 'device']) {
    const f = fixture();
    const { launchToken } = await f.service.createWebPosLaunch(f.access);
    const deviceId = `POS-WEB-${randomUUID()}`;
    if (change === 'permission') f.revokeSales();
    if (change === 'user') f.disableUser();
    if (change === 'device') { f.devices.set(deviceId, { deviceId, storeId: 'allowed', status: 'ACTIVE' }); f.disableDevice(); }
    await assert.rejects(f.service.startWebPosSession(launchToken, deviceId, change === 'foreign' ? 'foreign' : 'allowed'), change === 'user' ? UnauthorizedException : ForbiddenException);
    assert.equal(f.issued.length, 0, change);
  }
});

test('handoff expires and simultaneous redemption cannot issue two sessions', async t => {
  const f = fixture();
  const expired = await f.service.createWebPosLaunch(f.access);
  const now = Date.now();
  const mocked = t.mock.method(Date, 'now', () => now + 121_000);
  await assert.rejects(f.service.webPosContext(expired.launchToken), UnauthorizedException);
  mocked.mock.restore();
  const { launchToken } = await f.service.createWebPosLaunch(f.access);
  const result = await Promise.allSettled([1, 2].map(() => f.service.startWebPosSession(launchToken, `POS-WEB-${randomUUID()}`, 'allowed')));
  assert.equal(result.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(f.issued.length, 1);
});

test('a handoff from an already scoped POS cannot regain the user other stores', async () => {
  const f = fixture();
  const source = `POS-WEB-${randomUUID()}`;
  f.devices.set(source, { deviceId: source, storeId: 'allowed', status: 'ACTIVE' });
  const { launchToken } = await f.service.createWebPosLaunch({ ...f.access, posDeviceId: source });
  const context = await f.service.webPosContext(launchToken);
  assert.deepEqual(context.stores.map(value => value.id), ['allowed']);
  await assert.rejects(f.service.startWebPosSession(launchToken, `POS-WEB-${randomUUID()}`, 'primary'), ForbiddenException);
  assert.equal(f.issued.length, 0);
});
