import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';
import { URL } from 'node:url';

const url = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/koreacrm_preview_pos_/.test(url.pathname), 'Use a separate local koreacrm_preview_pos_* preview copy');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const mapping = [
  { code: process.env.PREVIEW_AYNI_SOURCE_CODE ?? 'SEARCH5E45076E', name: 'Айни' },
  { code: process.env.PREVIEW_SADBARG_SOURCE_CODE ?? 'OTHER5e45076e', name: 'Садбарг' },
  { code: 'MAIN', name: 'Демо' },
];
try {
  const result = await db.$transaction(async tx => {
    const stores = await tx.store.findMany({ where: { deletedAt: null } });
    assert.ok(stores.every(store => /^(SEARCH|OTHER)[0-9a-f]{8}$/i.test(store.code) || store.code === 'MAIN'), 'Unexpected store: preview copy must contain only local fixtures');
    const selected = mapping.map(item => {
      const store = stores.find(store => store.code === item.code);
      assert.ok(store, `Missing preview source: ${item.code}`);
      return { ...item, id: store.id };
    });
    // Close only empty check fixtures in the copy; preserve the original verification DB.
    const shifts = await tx.cashShift.findMany({ where: { status: 'OPEN' }, include: { _count: { select: { sales: true, operations: true, orderPayments: true, saleReturns: true } } } });
    for (const shift of shifts) {
      assert.ok(/^POS-WEB-CHECK-(LOCAL|CHOICE)$/.test(shift.deviceId) && shift.expectedCashMinor.isZero() && Object.values(shift._count).every(count => count === 0), 'Unexpected open shift in preview copy');
      await tx.cashShift.update({ where: { id: shift.id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: shift.openedById, actualCashMinor: '0', closingCashMinor: '0' } });
    }
    await tx.store.updateMany({ where: { id: { notIn: selected.map(store => store.id) }, deletedAt: null }, data: { status: 'ARCHIVED' } });
    for (const store of selected) await tx.store.update({ where: { id: store.id }, data: { name: store.name, status: 'ACTIVE' } });
    const visible = await tx.store.findMany({ where: { status: 'ACTIVE', deletedAt: null }, select: { name: true }, orderBy: { name: 'asc' } });
    assert.deepEqual(visible.map(store => store.name), ['Айни', 'Демо', 'Садбарг']);
    return visible;
  });
  process.stdout.write(`Preview shops: ${result.map(store => store.name).join(', ')}\n`);
} finally { await db.$disconnect(); }
