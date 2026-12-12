import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';

const url = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/koreacrm_deploy_check_personal_/.test(url.pathname), 'Use an isolated local koreacrm_deploy_check_personal_* DB');
const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');
const { hash } = require('argon2');
const db = new PrismaClient();
const suffix = randomUUID().slice(0, 8), password = `Local-Personal-${suffix}!`;
const listener = net.createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
let server;
const checks = [];
try {
  const role = await db.role.findUniqueOrThrow({ where: { code: 'CASHIER' } });
  const adminRole = await db.role.findUniqueOrThrow({ where: { code: 'SUPERUSER' } });
  const store = await db.store.create({ data: { code: `PERSONAL${suffix.toUpperCase()}`, name: `Личные смены ${suffix}` } });
  const secondStore = await db.store.create({ data: { code: `PERSONALB${suffix.toUpperCase()}`, name: `Второй магазин ${suffix}` } });
  const passwordHash = await hash(password);
  const users = [];
  for (const [index, name, rate] of [[0, 'Анна', 3], [1, 'Бина', 4], [2, 'Управляющий', 0]]) {
    users.push(await db.user.create({ data: { login: `personal-${index}-${suffix}`, name, passwordHash, rewardPercent: rate, roleId: index === 2 ? adminRole.id : role.id, primaryStoreId: store.id, stores: { create: [{ storeId: store.id }, { storeId: secondStore.id }] } } }));
  }
  const devices = [`POS-${randomUUID()}`, `POS-WEB-${randomUUID()}`, `POS-${randomUUID()}`];
  await db.posDevice.createMany({ data: devices.map(deviceId => ({ deviceId, storeId: store.id, appVersion: 'personal-local-test' })) });
  const legacy = await db.cashShift.create({ data: { storeId: store.id, deviceId: devices[0], openedById: users[0].id, openingCashMinor: 100000, expectedCashMinor: 100000 } });
  const product = await db.product.create({ data: { name: `Товар ${suffix}`, sku: `PERSONAL-${suffix}`, unit: 'шт.' } });
  await db.storeProductSettings.create({ data: { storeId: store.id, productId: product.id, priceMinor: 10000, costBasisMinor: 0 } });
  const cash = await db.salePaymentMethod.findFirstOrThrow({ where: { kind: 'CASH', active: true } });
  const card = await db.salePaymentMethod.findFirstOrThrow({ where: { kind: 'CARD', active: true } });
  const customer = await db.customer.create({ data: { firstName: 'Клиент', phone: `+992${Date.now().toString().slice(-9)}`, debtBalanceMinor: 1000 } });
  server = spawn(process.execPath, ['apps/api/dist/main.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, API_PORT: String(port), API_HOST: '127.0.0.1', JWT_SECRET: `local-personal-check-${randomUUID()}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  server.stdout.on('data', data => { logs = (logs + data).slice(-5000); });
  server.stderr.on('data', data => { logs = (logs + data).slice(-5000); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`Local API exited: ${logs}`);
    if (await fetch(base + '/health').then(r => r.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const call = async (token, method, path, body, expected = 200) => {
    const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json();
    assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
    return result;
  };
  const tokens = [];
  for (let i = 0; i < 3; i++) tokens.push((await call(null, 'POST', '/auth/login', { login: users[i].login, password, ...(i < 2 ? { deviceId: devices[i === 0 ? 0 : 2], storeCode: store.code } : {}) }, 201)).accessToken);
  const phoneToken = (await call(null, 'POST', '/auth/login', { login: users[0].login, password, deviceId: devices[1], storeCode: store.code }, 201)).accessToken;
  const path = `/stores/${store.id}`;
  await call(tokens[2], 'POST', path + '/stock/adjustments', { productId: product.id, type: 'CORRECTION', delta: 100, comment: 'Остаток для локальной проверки' }, 201);
  const saleBody = (shift, deviceId, method = cash) => ({ operationId: randomUUID(), deviceId, cashShiftId: shift.id, employeeShiftId: shift.employeeShiftId, items: [{ productId: product.id, quantity: 1, priceMinor: '10000', discountMinor: '0' }], payments: [{ paymentMethodId: method.id, amountMinor: '10000' }] });
  await call(tokens[0], 'POST', path + '/sales', saleBody(legacy, devices[0], card), 201);
  const a = await call(tokens[0], 'POST', path + '/employee-shifts', { deviceId: devices[0], openingCashMinor: '999999' }, 201);
  assert.equal(a.id, legacy.id);
  assert.equal(a.expectedCashMinor, '100000');
  const [sameA, b] = await Promise.all([
    call(phoneToken, 'POST', path + '/employee-shifts', { deviceId: devices[1], openingCashMinor: '999999' }, 201),
    call(tokens[1], 'POST', path + '/employee-shifts', { deviceId: devices[2], openingCashMinor: '999999' }, 201),
  ]);
  assert.equal(a.employeeShiftId, sameA.employeeShiftId);
  for (let i = 0; i < 3; i++) {
    const deviceId = `POS-WEB-${randomUUID()}`;
    const session = await call(null, 'POST', '/auth/login', { login: users[i % 2].login, password, deviceId, storeCode: store.code }, 201);
    const current = await call(session.accessToken, 'GET', path + '/employee-shifts/current');
    assert.equal(current.current.employeeShiftId, i % 2 ? b.employeeShiftId : a.employeeShiftId);
  }
  assert.equal(await db.posDevice.count({ where: { storeId: store.id } }), 6);
  assert.equal(a.id, b.id);
  assert.notEqual(a.employeeShiftId, b.employeeShiftId);
  assert.equal(await db.cashShift.count({ where: { storeId: store.id, status: 'OPEN' } }), 1);
  checks.push('Six simultaneous tills in one store; one shared balance; separate employees; same personal shift on phone and PC; legacy balance preserved');
  await call(tokens[1], 'POST', path + '/sales', saleBody(a, devices[2]), 409);
  await call(tokens[1], 'GET', path + `/employee-shifts/${a.employeeShiftId}/report`, undefined, 403);
  const [aSale] = await Promise.all([
    call(phoneToken, 'POST', path + '/sales', saleBody(a, devices[1]), 201),
    call(tokens[1], 'POST', path + '/sales', saleBody(b, devices[2]), 201),
  ]);
  let aReport = await call(tokens[0], 'GET', path + `/employee-shifts/${a.employeeShiftId}/report`);
  let bReport = await call(tokens[1], 'GET', path + `/employee-shifts/${b.employeeShiftId}/report`);
  assert.equal(aReport.sales.count, 2); assert.equal(bReport.sales.count, 1);
  assert.equal(aReport.cash.expectedMinor, '120000'); assert.equal(bReport.cash.expectedMinor, '120000');
  assert.equal((await call(tokens[0], 'GET', path + '/employee-shifts')).total, 1);
  assert.equal((await call(tokens[2], 'GET', path + '/employee-shifts')).total, 2);
  checks.push('Concurrent sales count once; own reports and permissions');
  const returned = { operationId: randomUUID(), deviceId: devices[1], cashShiftId: a.id, employeeShiftId: a.employeeShiftId, reason: 'Локальная проверка возврата', items: [{ saleItemId: aSale.items[0].id, quantity: 1 }] };
  await call(phoneToken, 'POST', path + `/sales/${aSale.id}/return`, returned, 201);
  await call(phoneToken, 'POST', path + `/sales/${aSale.id}/return`, returned, 201);
  await call(tokens[0], 'POST', path + `/customers/${customer.id}/payments`, { operationId: randomUUID(), paymentMethodId: cash.id, amountMinor: '1000', cashShiftId: a.id, employeeShiftId: a.employeeShiftId }, 201);
  await call(tokens[1], 'POST', path + `/finance/cash-shifts/${b.id}/operations`, { operationId: randomUUID(), employeeShiftId: b.employeeShiftId, type: 'DEPOSIT', amountMinor: '500', comment: 'Размен' }, 201);
  aReport = await call(tokens[0], 'GET', path + `/employee-shifts/${a.employeeShiftId}/report`);
  bReport = await call(tokens[1], 'GET', path + `/employee-shifts/${b.employeeShiftId}/report`);
  assert.equal(aReport.returns.count, 1); assert.equal(aReport.customerPayments.count, 1);
  assert.equal(aReport.cash.refundsMinor, '-10000');
  assert.equal(aReport.cash.withdrawalsMinor, '0', 'Cash refund is not counted a second time as a withdrawal');
  assert.equal(aReport.returns.byMethod.filter(row => row.kind === 'CASH').reduce((n, row) => n + BigInt(row.amountMinor), 0n), 10000n);
  assert.equal(aReport.reward.payableMinor, '300'); assert.equal(bReport.reward.payableMinor, '400');
  assert.equal(aReport.cash.expectedMinor, '111500');
  await call(tokens[0], 'POST', path + `/employee-shifts/${a.employeeShiftId}/close`, { rewardPayoutMinor: '299' }, 409);
  await Promise.all([
    call(tokens[0], 'POST', path + `/employee-shifts/${a.employeeShiftId}/close`, { rewardPayoutMinor: '300' }, 201),
    call(tokens[1], 'POST', path + `/employee-shifts/${b.employeeShiftId}/close`, { rewardPayoutMinor: '400' }, 201),
  ]);
  await call(phoneToken, 'POST', path + `/employee-shifts/${a.employeeShiftId}/close`, { rewardPayoutMinor: '300' }, 201);
  assert.equal(await db.employeeRewardPayout.count({ where: { cashShiftId: a.id } }), 2);
  assert.equal((await db.cashShift.findUniqueOrThrow({ where: { id: a.id } })).expectedCashMinor.toString(), '110800');
  assert.equal((await db.cashShift.findUniqueOrThrow({ where: { id: a.id } })).status, 'OPEN');
  checks.push('Return replay, debt, deposit, concurrent payouts and repeated close preserve shared cash');
  await call(phoneToken, 'POST', path + '/sales/sync', saleBody(a, devices[1], card), 409);
  const nextA = await call(tokens[0], 'POST', path + '/employee-shifts', { deviceId: devices[0], openingCashMinor: '999999' }, 201);
  assert.notEqual(nextA.employeeShiftId, a.employeeShiftId);
  assert.equal(nextA.expectedCashMinor, '110800');
  await call(tokens[1], 'POST', path + `/finance/cash-shifts/${a.id}/close`, { actualCashMinor: '110800', rewardPayoutMinor: '0' }, 403);
  await call(tokens[2], 'POST', path + `/finance/cash-shifts/${a.id}/close`, { actualCashMinor: '110800', rewardPayoutMinor: '0' }, 409);
  await call(tokens[0], 'POST', path + `/employee-shifts/${nextA.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  await call(tokens[2], 'POST', path + `/finance/cash-shifts/${a.id}/close`, { actualCashMinor: '110800', rewardPayoutMinor: '0' }, 201);
  assert.equal(await db.employeeRewardPayout.count({ where: { cashShiftId: a.id } }), 2);
  checks.push('Closed offline shift cannot be silently replaced; common drawer closes last without paying twice');
  const zero = await call(tokens[2], 'POST', `/stores/${secondStore.id}/employee-shifts`, { deviceId: `POS-${randomUUID()}`, openingCashMinor: '0' }, 201);
  await db.user.update({ where: { id: users[2].id }, data: { rewardBalanceMinor: 1000 } });
  await call(tokens[2], 'POST', `/stores/${secondStore.id}/employee-shifts/${zero.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: users[2].id } })).rewardBalanceMinor.toString(), '1000');
  checks.push('No cash: personal shift closes and unpaid reward stays on the employee');
  const partial = await call(tokens[2], 'POST', `/stores/${secondStore.id}/employee-shifts`, { deviceId: `POS-${randomUUID()}`, openingCashMinor: '999999' }, 201);
  await call(tokens[2], 'POST', `/stores/${secondStore.id}/finance/cash-shifts/${partial.id}/operations`, { operationId: randomUUID(), type: 'DEPOSIT', amountMinor: '250', comment: 'Частичная выплата' }, 201);
  await call(tokens[2], 'POST', `/stores/${secondStore.id}/employee-shifts/${partial.employeeShiftId}/close`, { rewardPayoutMinor: '250' }, 201);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: users[2].id } })).rewardBalanceMinor.toString(), '750');
  assert.equal((await db.cashShift.findUniqueOrThrow({ where: { id: partial.id } })).expectedCashMinor.toString(), '0');
  const nextB = await call(tokens[1], 'POST', path + '/employee-shifts', { deviceId: devices[2], openingCashMinor: '110800' }, 201);
  assert.notEqual(nextB.id, a.id); assert.equal(nextB.expectedCashMinor, '110800');
  assert.equal((await db.stock.findUniqueOrThrow({ where: { storeId_productId: { storeId: store.id, productId: product.id } } })).quantity, 98);
  checks.push('Partial personal payout, cashier cannot close store drawer, next drawer carries the balance once');
  // Reproduce the old cash-only return format without changing its cash movement or stock.
  const actualReturn = await db.saleReturn.findUniqueOrThrow({ where: { operationId: returned.operationId } });
  await db.saleReturnPayment.deleteMany({ where: { saleReturnId: actualReturn.id } });
  const legacyReport = await call(tokens[0], 'GET', path + `/employee-shifts/${a.employeeShiftId}/report`);
  assert.equal(legacyReport.returns.amountMinor, '10000');
  assert.equal(legacyReport.returns.byMethod.filter(row => row.kind === 'CASH').reduce((n, row) => n + BigInt(row.amountMinor), 0n), 10000n);
  assert.equal(legacyReport.cash.refundsMinor, '-10000');
  assert.equal(legacyReport.cash.withdrawalsMinor, '-300', 'Only the real employee payout is a withdrawal');
  checks.push('Legacy nonitemized cash refund is included once in payment totals and cash outflow');
  await db.salePaymentMethod.create({ data: { code: `LOCALCASH${suffix.toUpperCase()}`, name: 'Вторые наличные', kind: 'CASH', active: true } });
  await db.storeProductSettings.create({ data: { storeId: secondStore.id, productId: product.id, priceMinor: 10000, costBasisMinor: 0 } });
  const reportDevice = `POS-${randomUUID()}`;
  await call(tokens[2], 'POST', `/stores/${secondStore.id}/pos-devices`, { deviceId: reportDevice, appVersion: 'personal-local-test' }, 201);
  const reportShift = await call(tokens[2], 'POST', `/stores/${secondStore.id}/employee-shifts`, { deviceId: reportDevice, openingCashMinor: '0' }, 201);
  await call(tokens[2], 'POST', `/stores/${secondStore.id}/finance/cash-shifts/${reportShift.id}/operations`, { operationId: randomUUID(), type: 'DEPOSIT', amountMinor: '10000', comment: 'Размен для проверки возврата' }, 201);
  await call(tokens[2], 'POST', `/stores/${secondStore.id}/sales/returns/no-receipt`, { operationId: randomUUID(), deviceId: reportDevice, cashShiftId: reportShift.id, employeeShiftId: reportShift.employeeShiftId, productId: product.id, quantity: 1, amountMinor: '200', reason: 'Проверка возврата без чека' }, 201);
  const receiptlessReport = await call(tokens[2], 'GET', `/stores/${secondStore.id}/employee-shifts/${reportShift.employeeShiftId}/report`);
  assert.equal(receiptlessReport.returns.amountMinor, '200');
  assert.equal(receiptlessReport.returns.byMethod.filter(row => row.kind === 'CASH').length, 1, 'Extra cash refund is allocated to one cash method');
  assert.equal(receiptlessReport.returns.byMethod.reduce((n, row) => n + BigInt(row.amountMinor), 0n), 200n);
  assert.equal(receiptlessReport.cash.refundsMinor, '-200');
  assert.equal(receiptlessReport.cash.withdrawalsMinor, '0');
  assert.equal(receiptlessReport.cash.expectedMinor, '9800');
  checks.push('Receiptless return is counted once with multiple CASH methods, without doubling withdrawals');
  // A 0.2.15 till keeps its immutable alias only until that employee closes the
  // adopted shift. Accepted requests remain replayable, including after close.
  const compatStore = await db.store.create({ data: { code: `PERSONALOLD${suffix.toUpperCase()}`, name: 'Совместимость старой кассы' } });
  const compatUser = await db.user.create({ data: { login: `personal-old-${suffix}`, name: 'Старая касса', passwordHash, rewardPercent: 0, roleId: adminRole.id, primaryStoreId: compatStore.id, stores: { create: { storeId: compatStore.id } } } });
  const compatDevice = `POS-${randomUUID()}`, otherCompatDevice = `POS-WEB-${randomUUID()}`;
  await db.posDevice.createMany({ data: [compatDevice, otherCompatDevice].map(deviceId => ({ deviceId, storeId: compatStore.id, appVersion: '0.2.15' })) });
  const compatLegacy = await db.cashShift.create({ data: { storeId: compatStore.id, deviceId: compatDevice, openedById: compatUser.id, openingCashMinor: 100000, expectedCashMinor: 100000 } });
  await db.storeProductSettings.create({ data: { storeId: compatStore.id, productId: product.id, priceMinor: 10000, costBasisMinor: 0 } });
  const compatToken = (await call(null, 'POST', '/auth/login', { login: compatUser.login, password, deviceId: compatDevice, storeCode: compatStore.code }, 201)).accessToken;
  const compatAdmin = (await call(null, 'POST', '/auth/login', { login: compatUser.login, password }, 201)).accessToken;
  const otherCompatToken = (await call(null, 'POST', '/auth/login', { login: compatUser.login, password, deviceId: otherCompatDevice, storeCode: compatStore.code }, 201)).accessToken;
  const compatPath = `/stores/${compatStore.id}`;
  await call(compatAdmin, 'POST', compatPath + '/stock/adjustments', { productId: product.id, type: 'CORRECTION', delta: 50, comment: 'Изолированная проверка старого POS' }, 201);
  await call(compatToken, 'POST', compatPath + '/sales', saleBody(compatLegacy, compatDevice, card), 201);
  const adopted = await call(compatToken, 'POST', compatPath + '/employee-shifts', { deviceId: compatDevice, openingCashMinor: '999999' }, 201);
  const oldCashBody = saleBody(compatLegacy, compatDevice);
  const oldCashSale = await call(compatToken, 'POST', compatPath + '/sales', oldCashBody, 201);
  const oldCardSale = await call(compatToken, 'POST', compatPath + '/sales', saleBody(compatLegacy, compatDevice, card), 201);
  const noDrawerCardBody = saleBody(compatLegacy, compatDevice, card);
  delete noDrawerCardBody.cashShiftId;
  const noDrawerCardSale = await call(compatToken, 'POST', compatPath + '/sales', noDrawerCardBody, 201);
  for (const saved of [oldCashSale, oldCardSale, noDrawerCardSale]) {
    const row = await db.sale.findUniqueOrThrow({ where: { id: saved.id } });
    assert.equal(row.cashShiftId, compatLegacy.id);
    assert.equal(row.employeeShiftId, adopted.employeeShiftId);
  }
  await call(otherCompatToken, 'POST', compatPath + '/sales', saleBody(compatLegacy, otherCompatDevice), 409);
  await call(compatToken, 'POST', compatPath + '/sales', saleBody(compatLegacy, otherCompatDevice), 403);
  await call(compatToken, 'POST', compatPath + '/sales/sync', saleBody(compatLegacy, otherCompatDevice, card), 403);
  const editor = await call(compatAdmin, 'GET', compatPath + `/sales/${oldCashSale.id}/editor`);
  await call(compatAdmin, 'PATCH', compatPath + `/sales/${oldCashSale.id}/editor`, {
    operationId: randomUUID(), revision: editor.revision, sellerId: editor.sale.sellerId, customerId: editor.sale.customerId,
    comment: 'Проверка сохранения личной смены при редактировании', reason: 'Изолированная локальная проверка',
    items: editor.sale.items.map(item => ({ productId: item.productId, quantity: item.quantity, priceMinor: item.priceMinor, discountMinor: item.discountMinor })),
    payments: editor.sale.payments.map(payment => ({ paymentMethodId: payment.paymentMethodId, amountMinor: payment.amountMinor })),
  });
  const editedPayments = await db.payment.findMany({ where: { saleId: oldCashSale.id }, select: { id: true } });
  const editedCash = await db.cashOperation.findMany({ where: { sourceType: 'SALE_PAYMENT', sourceId: { in: editedPayments.map(payment => payment.id) } } });
  assert.equal(editedCash.length, 1); assert.equal(editedCash[0].employeeShiftId, adopted.employeeShiftId);
  const editedCashSale = await call(compatToken, 'GET', compatPath + `/sales/${oldCashSale.id}`);
  const oldReturn = { operationId: randomUUID(), deviceId: compatDevice, cashShiftId: adopted.id, reason: 'Возврат старой кассы после перехода', items: [{ saleItemId: editedCashSale.items[0].id, quantity: 1 }] };
  const oldReceiptless = { operationId: randomUUID(), deviceId: compatDevice, cashShiftId: adopted.id, productId: product.id, quantity: 1, amountMinor: '100', reason: 'Старый POS возврат без чека' };
  await call(compatToken, 'POST', compatPath + `/sales/${oldCashSale.id}/return`, { ...oldReturn, deviceId: otherCompatDevice }, 403);
  await call(compatToken, 'POST', compatPath + '/sales/returns/no-receipt', { ...oldReceiptless, deviceId: otherCompatDevice }, 403);
  await call(compatToken, 'POST', compatPath + `/sales/${oldCashSale.id}/return`, oldReturn, 201);
  await call(compatToken, 'POST', compatPath + `/sales/${oldCashSale.id}/return`, oldReturn, 201);
  await call(compatToken, 'POST', compatPath + '/sales/returns/no-receipt', oldReceiptless, 201);
  await call(compatToken, 'POST', compatPath + '/sales/returns/no-receipt', oldReceiptless, 201);
  assert.equal((await db.saleReturn.findUniqueOrThrow({ where: { operationId: oldReturn.operationId } })).employeeShiftId, adopted.employeeShiftId);
  assert.equal((await db.receiptlessReturn.findUniqueOrThrow({ where: { operationId: oldReceiptless.operationId } })).employeeShiftId, adopted.employeeShiftId);
  await call(compatToken, 'POST', compatPath + `/employee-shifts/${adopted.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  const snapshotCompat = async () => ({
    drawer: (await db.cashShift.findUniqueOrThrow({ where: { id: adopted.id } })).expectedCashMinor.toString(),
    stock: (await db.stock.findUniqueOrThrow({ where: { storeId_productId: { storeId: compatStore.id, productId: product.id } } })).quantity,
    sales: await db.sale.count({ where: { storeId: compatStore.id } }),
    returns: await db.saleReturn.count({ where: { storeId: compatStore.id } }),
    receiptless: await db.receiptlessReturn.count({ where: { storeId: compatStore.id } }),
    operations: await db.cashOperation.count({ where: { storeId: compatStore.id } }),
  });
  const compatBefore = await snapshotCompat();
  assert.equal(compatBefore.drawer, '99900'); assert.equal(compatBefore.stock, 48);
  await call(compatToken, 'POST', compatPath + `/sales/${oldCashSale.id}/return`, oldReturn, 201);
  await call(compatToken, 'POST', compatPath + '/sales/returns/no-receipt', oldReceiptless, 201);
  await call(compatToken, 'POST', compatPath + '/sales', oldCashBody, 201);
  await call(compatToken, 'POST', compatPath + '/sales', noDrawerCardBody, 201);
  const compatNext = await call(compatToken, 'POST', compatPath + '/employee-shifts', { deviceId: compatDevice, openingCashMinor: '0' }, 201);
  assert.notEqual(compatNext.employeeShiftId, adopted.employeeShiftId);
  for (const method of [cash, card]) await call(compatToken, 'POST', compatPath + '/sales', saleBody(compatLegacy, compatDevice, method), 409);
  await call(compatToken, 'POST', compatPath + '/sales/sync', { ...noDrawerCardBody, operationId: randomUUID() }, 409);
  await call(compatToken, 'POST', compatPath + '/sales/returns/no-receipt', { ...oldReceiptless, operationId: randomUUID() }, 409);
  await call(compatToken, 'POST', compatPath + `/sales/${oldCardSale.id}/return`, { ...oldReturn, operationId: randomUUID(), items: [{ saleItemId: oldCardSale.items[0].id, quantity: 1 }] }, 409);
  assert.deepEqual(await snapshotCompat(), compatBefore, 'Closed legacy alias cannot write into a new personal shift or duplicate an accepted request');
  assert.equal(await db.employeeShiftLegacyBinding.count({ where: { storeId: compatStore.id } }), 1);
  assert.equal((await db.employeeShiftLegacyBinding.findFirstOrThrow({ where: { storeId: compatStore.id } })).employeeShiftId, adopted.employeeShiftId);
  await call(compatToken, 'POST', compatPath + `/employee-shifts/${compatNext.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  await call(compatAdmin, 'POST', compatPath + `/finance/cash-shifts/${adopted.id}/close`, { actualCashMinor: '99900', rewardPayoutMinor: '0' }, 201);
  await call(compatToken, 'POST', compatPath + '/sales/sync', { ...noDrawerCardBody, operationId: randomUUID() }, 409);
  await call(compatToken, 'POST', compatPath + '/sales/sync', saleBody(compatLegacy, compatDevice, card), 409);
  await call(otherCompatToken, 'POST', compatPath + '/sales', { ...noDrawerCardBody, operationId: randomUUID(), deviceId: otherCompatDevice }, 409);
  await call(otherCompatToken, 'POST', compatPath + '/sales/sync', { ...noDrawerCardBody, operationId: randomUUID(), deviceId: otherCompatDevice }, 409);
  await call(compatToken, 'POST', compatPath + `/sales/${oldCashSale.id}/return`, oldReturn, 201);
  await call(compatToken, 'POST', compatPath + '/sales/returns/no-receipt', oldReceiptless, 201);
  assert.deepEqual(await snapshotCompat(), compatBefore, 'After drawer close, retries stay read-only and stale noncash never loses its shift');
  checks.push('Old POS cash/card and missing-drawer card use only the adopted legacy alias; spoofed devices fail; receipt edits retain personal cash attribution');
  checks.push('Legacy return and receiptless retries after close write nothing; a closed alias cannot move old requests into the next personal shift');
  const moneyStore = await db.store.create({ data: { code: `PERSONALMONEY${suffix.toUpperCase()}`, name: 'Проверка прав на деньги' } });
  const moneyDevices = [`POS-${randomUUID()}`, `POS-WEB-${randomUUID()}`], moneyUsers = [], moneyTokens = [];
  await db.posDevice.createMany({ data: moneyDevices.map(deviceId => ({ deviceId, storeId: moneyStore.id, appVersion: 'personal-money-test' })) });
  await db.userStore.create({ data: { userId: users[2].id, storeId: moneyStore.id } });
  for (let i = 0; i < 2; i++) {
    moneyUsers.push(await db.user.create({ data: { login: `personal-money-${i}-${suffix}`, name: `Кассир ${i}`, passwordHash, rewardPercent: 0, roleId: role.id, primaryStoreId: moneyStore.id, stores: { create: { storeId: moneyStore.id } } } }));
    moneyTokens.push((await call(null, 'POST', '/auth/login', { login: moneyUsers[i].login, password, deviceId: moneyDevices[i], storeCode: moneyStore.code }, 201)).accessToken);
  }
  const moneyLegacy = await db.cashShift.create({ data: { storeId: moneyStore.id, deviceId: moneyDevices[0], openedById: moneyUsers[0].id, openingCashMinor: 20000, expectedCashMinor: 20000 } });
  const moneyPath = `/stores/${moneyStore.id}`;
  const moneyA = await call(moneyTokens[0], 'POST', moneyPath + '/employee-shifts', { deviceId: moneyDevices[0], openingCashMinor: '0' }, 201);
  const moneyB = await call(moneyTokens[1], 'POST', moneyPath + '/employee-shifts', { deviceId: moneyDevices[1], openingCashMinor: '0' }, 201);
  assert.equal(moneyA.id, moneyLegacy.id); assert.equal(moneyB.id, moneyLegacy.id);
  const moneyCustomer = await db.customer.create({ data: { firstName: 'Проверка личных платежей', phone: `+9921${Date.now().toString().slice(-8)}`, debtBalanceMinor: 10000 } });
  const operationPath = moneyPath + `/finance/cash-shifts/${moneyA.id}/operations`, debtPath = moneyPath + `/customers/${moneyCustomer.id}/payments`;
  const snapshotMoney = async () => ({
    cash: (await db.cashShift.findUniqueOrThrow({ where: { id: moneyA.id } })).expectedCashMinor.toString(),
    debt: (await db.customer.findUniqueOrThrow({ where: { id: moneyCustomer.id } })).debtBalanceMinor.toString(),
    operations: await db.cashOperation.count({ where: { storeId: moneyStore.id } }),
    payments: await db.customerPayment.count({ where: { storeId: moneyStore.id } }),
    debtEntries: await db.customerDebtEntry.count({ where: { customerId: moneyCustomer.id } }),
  });
  const beforeUnauthorized = await snapshotMoney();
  await call(tokens[2], 'POST', operationPath, { operationId: randomUUID(), employeeShiftId: a.employeeShiftId, type: 'DEPOSIT', amountMinor: '1', comment: 'ID личной смены из другого магазина' }, 409);
  for (const type of ['DEPOSIT', 'WITHDRAWAL', 'CORRECTION']) {
    await call(moneyTokens[1], 'POST', operationPath, { operationId: randomUUID(), employeeShiftId: moneyA.employeeShiftId, type, amountMinor: '1', comment: 'Запрещённая чужая смена' }, 409);
    await call(moneyTokens[1], 'POST', operationPath, { operationId: randomUUID(), type, amountMinor: '1', comment: 'Новая касса без личной смены в запросе' }, 409);
  }
  for (const method of [cash, card]) {
    await call(moneyTokens[1], 'POST', debtPath, { operationId: randomUUID(), paymentMethodId: method.id, amountMinor: '1', cashShiftId: moneyA.id, employeeShiftId: moneyA.employeeShiftId }, 409);
    await call(moneyTokens[1], 'POST', debtPath, { operationId: randomUUID(), paymentMethodId: method.id, amountMinor: '1', cashShiftId: moneyB.id }, 409);
  }
  await call(moneyTokens[1], 'POST', debtPath, { operationId: randomUUID(), paymentMethodId: card.id, amountMinor: '1' }, 409);
  assert.deepEqual(await snapshotMoney(), beforeUnauthorized, 'Foreign or missing personal identities cannot change cash, debt, or the ledger');
  const aliasDeposit = { operationId: randomUUID(), type: 'DEPOSIT', amountMinor: '700', comment: 'Старая касса по неизменяемой привязке' };
  const personalDeposit = { operationId: randomUUID(), employeeShiftId: moneyB.employeeShiftId, type: 'DEPOSIT', amountMinor: '300', comment: 'Своя личная смена' };
  const aliasCashDebt = { operationId: randomUUID(), paymentMethodId: cash.id, amountMinor: '250', cashShiftId: moneyA.id };
  const aliasCardDebt = { operationId: randomUUID(), paymentMethodId: card.id, amountMinor: '150' };
  const personalCashDebt = { operationId: randomUUID(), paymentMethodId: cash.id, amountMinor: '200', cashShiftId: moneyB.id, employeeShiftId: moneyB.employeeShiftId };
  const personalCardDebt = { operationId: randomUUID(), paymentMethodId: card.id, amountMinor: '100', cashShiftId: moneyB.id, employeeShiftId: moneyB.employeeShiftId };
  const acceptedMoney = [
    [moneyTokens[0], operationPath, aliasDeposit, moneyA.employeeShiftId],
    [moneyTokens[1], operationPath, personalDeposit, moneyB.employeeShiftId],
    [moneyTokens[0], debtPath, aliasCashDebt, moneyA.employeeShiftId],
    [moneyTokens[0], debtPath, aliasCardDebt, moneyA.employeeShiftId],
    [moneyTokens[1], debtPath, personalCashDebt, moneyB.employeeShiftId],
    [moneyTokens[1], debtPath, personalCardDebt, moneyB.employeeShiftId],
  ];
  for (const [token, endpoint, body, employeeShiftId] of acceptedMoney) {
    const first = await call(token, 'POST', endpoint, body, 201);
    const second = await call(token, 'POST', endpoint, body, 201);
    assert.equal(first.id, second.id); assert.equal(first.employeeShiftId, employeeShiftId);
    assert.equal(first.cashShiftId, moneyA.id);
  }
  const afterMoney = await snapshotMoney();
  assert.deepEqual(afterMoney, { cash: '21450', debt: '9300', operations: 4, payments: 4, debtEntries: 4 });
  await call(moneyTokens[0], 'POST', moneyPath + `/employee-shifts/${moneyA.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  await call(moneyTokens[1], 'POST', moneyPath + `/employee-shifts/${moneyB.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  for (const [token, endpoint, body] of acceptedMoney) {
    await call(token, 'POST', endpoint, body, 201);
    await call(token, 'POST', endpoint, { ...body, amountMinor: String(Number(body.amountMinor) + 1) }, 409);
  }
  await call(moneyTokens[1], 'POST', operationPath, aliasDeposit, 409);
  await call(moneyTokens[1], 'POST', debtPath, aliasCashDebt, 409);
  assert.deepEqual(await snapshotMoney(), afterMoney, 'Accepted cash/debt retries after close are read-only; changed contents and foreign actors are rejected');
  const moneyNextA = await call(moneyTokens[0], 'POST', moneyPath + '/employee-shifts', { deviceId: moneyDevices[0], openingCashMinor: '0' }, 201);
  const moneyNextB = await call(moneyTokens[1], 'POST', moneyPath + '/employee-shifts', { deviceId: moneyDevices[1], openingCashMinor: '0' }, 201);
  for (const [token, endpoint, body] of acceptedMoney) await call(token, 'POST', endpoint, { ...body, operationId: randomUUID() }, 409);
  assert.deepEqual(await snapshotMoney(), afterMoney, 'Neither stale explicit IDs nor closed legacy aliases write into the next personal shift');
  await call(moneyTokens[0], 'POST', moneyPath + `/employee-shifts/${moneyNextA.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  await call(moneyTokens[1], 'POST', moneyPath + `/employee-shifts/${moneyNextB.employeeShiftId}/close`, { rewardPayoutMinor: '0' }, 201);
  await call(tokens[2], 'POST', moneyPath + `/finance/cash-shifts/${moneyA.id}/close`, { actualCashMinor: '21450', rewardPayoutMinor: '0' }, 201);
  const closedDrawers = await db.cashShift.count({ where: { storeId: moneyStore.id } });
  const closedPersonals = await db.employeeShift.count({ where: { storeId: moneyStore.id } });
  for (let i = 0; i < moneyTokens.length; i++) await call(moneyTokens[i], 'POST', moneyPath + '/finance/cash-shifts', { deviceId: moneyDevices[i], openingCashMinor: '21450', comment: 'Старый endpoint не должен открывать отдельный ящик' }, 409);
  await call(tokens[2], 'POST', moneyPath + '/finance/cash-shifts', { deviceId: moneyDevices[0], openingCashMinor: '21450', comment: 'Старый endpoint запрещён также из кабинета' }, 409);
  assert.equal(await db.cashShift.count({ where: { storeId: moneyStore.id } }), closedDrawers);
  assert.equal(await db.employeeShift.count({ where: { storeId: moneyStore.id } }), closedPersonals);
  assert.equal(await db.cashShift.count({ where: { storeId: moneyStore.id, status: 'OPEN' } }), 0);
  assert.equal(await db.employeeShift.count({ where: { storeId: moneyStore.id, status: 'OPEN' } }), 0);
  for (const token of moneyTokens) await call(token, 'POST', debtPath, { operationId: randomUUID(), paymentMethodId: card.id, amountMinor: '1' }, 409);
  for (const [token, endpoint, body] of acceptedMoney) await call(token, 'POST', endpoint, body, 201);
  assert.deepEqual(await snapshotMoney(), afterMoney, 'After the store drawer closes, fresh unbound debt payments fail and accepted requests remain read-only');
  checks.push('Cash/debt authorization rejects foreign and missing personal IDs; accepted legacy and explicit requests post once with the correct employee');
  checks.push('Cash/debt retries remain read-only after personal and store close; stale and changed requests cannot enter the next employee shift');
  checks.push('Legacy open-shift endpoint cannot create another drawer after the store has switched to personal shifts, including after the common drawer closes');
  const conflictStore = await db.store.create({ data: { code: `PERSONALC${suffix.toUpperCase()}`, name: 'Два старых ящика' } });
  await db.userStore.create({ data: { userId: users[2].id, storeId: conflictStore.id } });
  await db.cashShift.createMany({ data: [0, 1].map(i => ({ storeId: conflictStore.id, deviceId: `OLD-${suffix}-${i}`, openedById: users[2].id, openingCashMinor: 100, expectedCashMinor: 100 })) });
  await call(tokens[2], 'POST', `/stores/${conflictStore.id}/employee-shifts`, { deviceId: 'LOCAL-CHECK', openingCashMinor: '0' }, 409);
  assert.equal(await db.employeeShift.count({ where: { storeId: conflictStore.id } }), 0);
  assert.equal(await db.cashShift.count({ where: { storeId: conflictStore.id, sharedDrawer: false, status: 'OPEN' } }), 2);
  checks.push('Ambiguous legacy drawers stop without changing balances or old shifts');
  console.log(JSON.stringify({ checks, passed: checks.length, testStoreCode: store.code }, null, 2));
} finally {
  server?.kill();
  await db.$disconnect();
}
