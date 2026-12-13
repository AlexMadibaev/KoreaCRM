import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { sealPosCodes, openPosCodes } from '../src/auth/pos-code-vault';
import { newPosCodes, hashPosCode } from '../src/auth/pos-code';
import { EmployeesService } from '../src/employees/employees.service';
import { EmployeesController } from '../src/employees/employees.controller';
import type { ConsultantService } from '../src/employees/consultant.service';
import type { DatabaseService } from '../src/database.service';
import type { AccessContext } from '../src/auth/policy';

process.env.JWT_SECRET = 'isolated-pos-code-vault-test-secret-20261109';
test('POS codes are encrypted, authenticated and bound to their employee', () => {
  const codes = newPosCodes(), encrypted = sealPosCodes('alice', codes);
  assert.ok(!encrypted.includes(codes.qrCode) && !encrypted.includes(codes.ean13));
  assert.deepEqual(openPosCodes('alice', encrypted), codes);
  assert.equal(openPosCodes('bob', encrypted), null);
  const parts = encrypted.split('.'); parts[3] = 'A' + parts[3]!.slice(1);
  if (parts.join('.') === encrypted) parts[3] = 'B' + parts[3]!.slice(1);
  assert.equal(openPosCodes('alice', parts.join('.')), null);
});
const actor: AccessContext = { userId: 'alice', permissions: ['sales.create'], allStores: false, storeIds: ['shop-a'] };
const employee = { id: 'alice', name: 'Alice', active: true, deletedAt: null, allStores: false, stores: [{ storeId: 'shop-a' }], role: { permissions: [{ permission: { code: 'sales.create' } }] } };
test('reading a saved code preserves it and refuses stale or legacy secrets', async () => {
  const codes = newPosCodes();
  const stored = { posQrHash: hashPosCode(codes.qrCode), posEanHash: hashPosCode(codes.ean13), posCodesEncrypted: sealPosCodes('alice', codes) as string | null };
  const db = { user: { findUnique: async () => employee, findUniqueOrThrow: async () => stored } } as unknown as DatabaseService;
  const service = new EmployeesService(db);
  assert.deepEqual(await service.getPosCodes('alice', actor), { available: true, employeeName: 'Alice', ...codes });
  assert.deepEqual(await service.getPosCodes('alice', actor), { available: true, employeeName: 'Alice', ...codes });
  stored.posCodesEncrypted = null;
  assert.deepEqual(await service.getPosCodes('alice', actor), { available: false, hasCodes: true });
  stored.posCodesEncrypted = sealPosCodes('alice', codes); stored.posQrHash = hashPosCode('revoked');
  assert.deepEqual(await service.getPosCodes('alice', actor), { available: false, hasCodes: true });
});
test('reading codes cannot bypass store scope or permissions of the target account', async () => {
  const db = { user: { findUnique: async () => ({ ...employee, stores: [{ storeId: 'shop-b' }] }) } } as unknown as DatabaseService;
  await assert.rejects(new EmployeesService(db).getPosCodes('alice', actor), ForbiddenException);
  const wider = { user: { findUnique: async () => ({ ...employee, role: { permissions: [{ permission: { code: 'settings.edit' } }] } }) } } as unknown as DatabaseService;
  await assert.rejects(new EmployeesService(wider).getPosCodes('alice', actor), ForbiddenException);
});

type BadgeFields = { posQrHash: string | null; posEanHash: string | null; posCodesEncrypted: string | null };

function issuingFixture(initial: BadgeFields, afterRead?: () => Promise<void>) {
  let stored = initial;
  const writes = { badges: 0, revocations: 0, audit: 0 };
  const transaction = {
    user: {
      findUniqueOrThrow: async () => {
        const snapshot = { ...stored };
        await afterRead?.();
        return snapshot;
      },
      updateMany: async ({ where, data }: { where: BadgeFields; data: BadgeFields }) => {
        if (where.posQrHash !== stored.posQrHash || where.posEanHash !== stored.posEanHash || where.posCodesEncrypted !== stored.posCodesEncrypted) return { count: 0 };
        stored = data;
        writes.badges++;
        return { count: 1 };
      },
    },
    refreshToken: { updateMany: async () => { writes.revocations++; } },
    auditLog: { create: async () => { writes.audit++; } },
  };
  const db = {
    user: { findUnique: async () => employee, findUniqueOrThrow: async () => stored },
    $transaction: <T>(work: (tx: typeof transaction) => Promise<T>) => work(transaction),
  } as unknown as DatabaseService;
  return { service: new EmployeesService(db), writes };
}

test('a repeated issue request returns the current badge without changing its code or sessions', async () => {
  const setup = issuingFixture({ posQrHash: null, posEanHash: null, posCodesEncrypted: null });
  const original = await setup.service.issuePosCodes('alice', actor);
  assert.deepEqual(await setup.service.issuePosCodes('alice', actor), original);
  assert.deepEqual(await setup.service.getPosCodes('alice', actor), { available: true, ...original });
  assert.deepEqual(setup.writes, { badges: 1, revocations: 0, audit: 1 });
});

test('an unreadable historical badge requires explicit replacement before it is changed', async () => {
  const original = newPosCodes();
  const setup = issuingFixture({ posQrHash: hashPosCode(original.qrCode), posEanHash: hashPosCode(original.ean13), posCodesEncrypted: null });
  await assert.rejects(setup.service.issuePosCodes('alice', actor), ConflictException);
  assert.deepEqual(setup.writes, { badges: 0, revocations: 0, audit: 0 });
  const replacement = await setup.service.issuePosCodes('alice', actor, true);
  assert.notEqual(replacement.qrCode, original.qrCode);
  assert.deepEqual(await setup.service.getPosCodes('alice', actor), { available: true, ...replacement });
  assert.deepEqual(setup.writes, { badges: 1, revocations: 1, audit: 1 });
});

test('two first-issue requests cannot overwrite each other or invalidate a newly printed badge', async () => {
  let readers = 0;
  let release = () => {};
  const bothRead = new Promise<void>(resolve => { release = resolve; });
  const setup = issuingFixture({ posQrHash: null, posEanHash: null, posCodesEncrypted: null }, async () => {
    if (++readers === 2) release();
    await bothRead;
  });
  const results = await Promise.allSettled([
    setup.service.issuePosCodes('alice', actor),
    setup.service.issuePosCodes('alice', actor),
  ]);
  const saved = results.find(result => result.status === 'fulfilled');
  const conflict = results.find(result => result.status === 'rejected');
  assert.ok(saved && conflict?.reason instanceof ConflictException);
  assert.deepEqual(await setup.service.getPosCodes('alice', actor), { available: true, ...saved.value });
  assert.deepEqual(setup.writes, { badges: 1, revocations: 0, audit: 1 });
});

test('employee and self-service routes require a boolean for explicit badge replacement', () => {
  const options: (boolean | undefined)[] = [];
  const service = { issuePosCodes: (_id: string, _actor: AccessContext, replace?: boolean) => options.push(replace) } as unknown as EmployeesService;
  const controller = new EmployeesController(service, {} as ConsultantService);
  const req = { access: actor } as Parameters<EmployeesController['issueMyPosCodes']>[0];
  controller.issuePosCodes('alice', req, undefined);
  controller.issueMyPosCodes(req, { replaceExisting: true });
  assert.throws(() => controller.issueMyPosCodes(req, { replaceExisting: 'true' }), BadRequestException);
  assert.deepEqual(options, [undefined, true]);
});
