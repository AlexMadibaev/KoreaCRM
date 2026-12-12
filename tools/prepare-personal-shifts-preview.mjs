import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const target = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname) && /^\/koreacrm_preview_pos_/.test(target.pathname), 'Use the separate local POS preview DB');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const { hash } = require('argon2');
const db = new PrismaClient();
try {
  const store = await db.store.findFirstOrThrow({ where: { name: 'Айни', status: 'ACTIVE', deletedAt: null } });
  const role = await db.role.findUniqueOrThrow({ where: { code: 'CASHIER' } });
  const password = 'LocalPersonalShift-2026!';
  for (const [login, name, rewardPercent] of [['shift-anna', 'Анна · тест', 3], ['shift-bina', 'Бина · тест', 4]]) {
    const employee = await db.user.upsert({ where: { login }, create: { login, name, passwordHash: await hash(password), roleId: role.id, primaryStoreId: store.id, rewardPercent }, update: {} });
    await db.userStore.upsert({ where: { userId_storeId: { userId: employee.id, storeId: store.id } }, create: { userId: employee.id, storeId: store.id }, update: {} });
  }
  console.log(`Local preview: shift-anna / shift-bina; password: ${password}; store: ${store.name} (${store.code})`);
} finally { await db.$disconnect(); }
