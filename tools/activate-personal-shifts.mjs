import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const documentKinds = ['operations', 'sales', 'saleReturns', 'receiptlessReturns', 'orderPayments', 'rewardPayouts', 'customerPayments'];
const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const include = { _count: { select: { operations: true, sales: true, saleReturns: true, receiptlessReturns: true, orderPayments: true, rewardPayouts: true } } };

/** Keep this rule aligned with EmployeeShiftsService.open. No balances are summed. */
export function classifyStore(store) {
  const drawers = [...store.drawers].sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id));
  const shared = drawers.filter(drawer => drawer.sharedDrawer);
  const legacy = drawers.filter(drawer => !drawer.sharedDrawer);
  if (shared.length > 1 || shared.length && legacy.length) return { ...store, mode: 'blocked', canonicalShiftId: null, reason: 'Shared and legacy drawers overlap; reconcile them before activation.' };
  if (shared.length) return { ...store, mode: 'shared', canonicalShiftId: shared[0].id };
  if (!legacy.length) return { ...store, mode: 'idle', canonicalShiftId: null };
  const meaningful = legacy.filter(drawer => BigInt(drawer.openingCashMinor) !== 0n || BigInt(drawer.expectedCashMinor) !== 0n || documentKinds.some(kind => drawer.documents[kind] > 0));
  if (meaningful.length > 1) return { ...store, mode: 'blocked', canonicalShiftId: null, reason: 'Several nonempty legacy drawers require manual reconciliation.' };
  return { ...store, mode: 'legacy', canonicalShiftId: (meaningful[0] ?? legacy[0]).id };
}

export function databaseFingerprint(databaseUrl) {
  const value = new URL(databaseUrl);
  return createHash('sha256').update(`${value.protocol}//${value.hostname}:${value.port || '5432'}${value.pathname}?schema=${value.searchParams.get('schema') || 'public'}`).digest('hex');
}

export function createPlan(stores, fingerprint) {
  const rows = stores.map(classifyStore).sort((a, b) => a.storeId.localeCompare(b.storeId));
  return { version: 1, preparedAt: new Date().toISOString(), databaseFingerprint: fingerprint, ready: rows.every(row => row.mode !== 'blocked'), stores: rows.map(row => ({
    storeId: row.storeId, code: row.code, name: row.name, mode: row.mode, canonicalShiftId: row.canonicalShiftId,
    legacyShiftIds: row.drawers.filter(drawer => !drawer.sharedDrawer).map(drawer => drawer.id).sort(),
    ...(row.reason ? { reason: row.reason } : {}), drawers: row.drawers,
  })) };
}

const sameIds = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
export function assertPlanMatches(plan, current) {
  assert.equal(plan.version, 1, 'Unsupported activation plan version');
  assert.equal(plan.databaseFingerprint, current.databaseFingerprint, 'The plan belongs to another database');
  assert.equal(plan.ready, true, 'The supplied plan contains blockers');
  assert.equal(current.ready, true, 'Activation blocked: reconcile nonempty or overlapping drawers first');
  assert.ok(sameIds(plan.stores.map(store => store.storeId), current.stores.map(store => store.storeId)), 'Active stores changed; create a new plan');
  assert.equal(new Set(plan.stores.map(store => store.storeId)).size, plan.stores.length, 'Duplicate stores in plan');
  for (const actual of current.stores) {
    const approved = plan.stores.find(store => store.storeId === actual.storeId);
    // Re-running an applied plan must not open another personal shift or another drawer.
    if (actual.mode === 'shared') continue;
    assert.ok(sameIds(approved.legacyShiftIds, actual.legacyShiftIds), `Open legacy shift IDs changed in ${actual.code}; create a new plan`);
    assert.equal(approved.canonicalShiftId, actual.canonicalShiftId, `The canonical drawer changed in ${actual.code}; create a new plan`);
    assert.equal(approved.mode, actual.mode, `Drawer state changed in ${actual.code}; create a new plan`);
  }
}

export function privatePlanPath(filename) {
  assert.ok(path.isAbsolute(filename), 'The plan path must be absolute and outside Git');
  const parent = fs.realpathSync(path.dirname(filename));
  for (let directory = parent; ; directory = path.dirname(directory)) {
    assert.ok(!fs.existsSync(path.join(directory, '.git')), 'Keep the private activation plan outside Git');
    if (path.dirname(directory) === directory) break;
  }
  const target = path.join(parent, path.basename(filename));
  const relative = path.relative(repoRoot, target);
  assert.ok(relative.startsWith('..') || path.isAbsolute(relative), 'Keep the private activation plan outside the repository');
  return target;
}

export function writePrivatePlan(filename, plan) {
  const target = privatePlanPath(filename);
  const descriptor = fs.openSync(target, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, `${JSON.stringify(plan, null, 2)}\n`); }
  finally { fs.closeSync(descriptor); }
  return target;
}

function readPrivatePlan(filename) {
  const target = privatePlanPath(filename);
  const info = fs.lstatSync(target);
  assert.ok(info.isFile() && !info.isSymbolicLink(), 'The plan must be a regular private file');
  if (process.platform !== 'win32') assert.equal(info.mode & 0o077, 0, 'Plan permissions must be 0600');
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

async function inspect(db) {
  const stores = await db.store.findMany({ where: { status: 'ACTIVE', deletedAt: null }, select: { id: true, code: true, name: true }, orderBy: { id: 'asc' } });
  const drawers = await db.cashShift.findMany({ where: { storeId: { in: stores.map(store => store.id) }, status: 'OPEN', archivedAt: null }, include, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }] });
  const rows = await Promise.all(drawers.map(async drawer => ({
    id: drawer.id, storeId: drawer.storeId, deviceId: drawer.deviceId, openedById: drawer.openedById,
    openedAt: drawer.openedAt.toISOString(), sharedDrawer: drawer.sharedDrawer,
    openingCashMinor: drawer.openingCashMinor.toString(), expectedCashMinor: drawer.expectedCashMinor.toString(),
    documents: { ...drawer._count, customerPayments: await db.customerPayment.count({ where: { cashShiftId: drawer.id } }) },
  })));
  return stores.map(store => ({ storeId: store.id, code: store.code, name: store.name, drawers: rows.filter(drawer => drawer.storeId === store.id) }));
}

async function main(args) {
  let apply = false, filename;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--apply') apply = true;
    else if (args[index] === '--plan' && args[index + 1]) filename = args[++index];
    else throw new Error('Usage: node tools/activate-personal-shifts.mjs [--plan ABSOLUTE_PRIVATE_NEW_FILE] [--apply --plan ABSOLUTE_PRIVATE_FILE]');
  }
  assert.ok(!apply || filename, '--apply requires an explicit --plan file');
  if (filename) privatePlanPath(filename);
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl, 'DATABASE_URL is required');
  const fingerprint = databaseFingerprint(databaseUrl);
  const approved = apply ? readPrivatePlan(filename) : null;
  const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
  const { PrismaClient } = require('@prisma/client');
  const db = new PrismaClient({ errorFormat: 'minimal' });
  try {
    const current = createPlan(await inspect(db), fingerprint);
    if (!apply) {
      console.log(JSON.stringify(current, null, 2));
      if (!current.ready) { process.exitCode = 2; return; }
      if (filename) console.log(`PLAN_SAVED=${writePrivatePlan(filename, current)}`);
      return;
    }
    // Finish every global check before the first database mutation.
    assertPlanMatches(approved, current);
    const { EmployeeShiftsService } = require(fileURLToPath(new URL('../apps/api/dist/finance/employee-shifts.service.js', import.meta.url)));
    const { FinanceService } = require(fileURLToPath(new URL('../apps/api/dist/finance/finance.service.js', import.meta.url)));
    const service = new EmployeeShiftsService(db, new FinanceService(db));
    const result = [];
    for (const store of current.stores) {
      if (store.mode !== 'legacy') { result.push({ storeId: store.storeId, code: store.code, status: store.mode === 'shared' ? 'already-shared' : 'no-open-drawer' }); continue; }
      // Re-check each store immediately before its transactional service operation.
      const fresh = createPlan(await inspect(db), fingerprint);
      assertPlanMatches(approved, fresh);
      const candidate = fresh.stores.find(value => value.storeId === store.storeId);
      if (candidate.mode === 'shared') { result.push({ storeId: store.storeId, code: store.code, status: 'already-shared' }); continue; }
      const drawer = candidate.drawers.find(value => value.id === candidate.canonicalShiftId);
      const opened = await service.open(store.storeId, { deviceId: drawer.deviceId, openingCashMinor: drawer.expectedCashMinor, expectedLegacyShiftIds: candidate.legacyShiftIds, comment: 'Переход на личные смены сотрудников' }, drawer.openedById);
      assert.equal(opened.id, drawer.id, `Unexpected drawer replacement in ${store.code}`);
      result.push({ storeId: store.storeId, code: store.code, status: 'activated', cashShiftId: opened.id, employeeShiftId: opened.employeeShiftId });
    }
    console.log(JSON.stringify({ mode: 'applied', stores: result }, null, 2));
  } finally { await db.$disconnect(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    let message = error instanceof Error ? error.message : String(error);
    const raw = process.env.DATABASE_URL;
    if (raw) {
      message = message.replaceAll(raw, '[redacted]');
      try {
        const secret = new URL(raw).password;
        for (const value of [secret, decodeURIComponent(secret)].filter(Boolean)) message = message.replaceAll(value, '[redacted]');
      } catch { /* An invalid DATABASE_URL must not escape the sanitised error handler. */ }
    }
    console.error(message); process.exitCode = 1;
  });
}
