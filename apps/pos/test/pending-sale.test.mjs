import assert from 'node:assert/strict';
import test from 'node:test';
import { isDefiniteSaleRejection, readPendingSale, removePendingSale, savePendingSale } from '../src/pending-sale.ts';

test('the exact gift payment attempt survives a lost response and a reload', async () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const attempt = {
    storeId: 'store-a',
    request: {
      operationId: 'original-operation',
      deviceId: 'device-a',
      employeeShiftId: 'shift-a',
      items: [{ productId: 'product-a', quantity: 1, priceMinor: '10000', discountMinor: '0' }],
      payments: [
        { paymentMethodId: 'gift', amountMinor: '6000', reference: 'GC-DEMO-TEST-CARD' },
        { paymentMethodId: 'cash', amountMinor: '4000' },
      ],
    },
    giftPayment: { apiUrl: 'https://example.test/api', userId: 'cashier-a', changeMinor: '0' },
  };
  const received = new Map();
  const send = async saved => {
    const id = saved.request.operationId;
    if (received.has(id)) return received.get(id);
    received.set(id, { number: '1', request: saved.request });
    throw new Error('The server saved the sale but its response was lost');
  };
  savePendingSale(storage, attempt);
  await assert.rejects(send(attempt), /response was lost/);
  removePendingSale(storage, 'unrelated-operation');
  const reloaded = readPendingSale(storage);
  assert.deepEqual(reloaded, attempt);
  const confirmed = await send(reloaded);
  assert.equal(received.size, 1);
  assert.deepEqual(confirmed.request, attempt.request);
  removePendingSale(storage, reloaded.request.operationId);
  assert.equal(readPendingSale(storage), null);
});

test('gift payment errors retain ambiguous attempts and release confirmed business rejections', () => {
  for (const [status, message] of [
    [408, 'Request timeout'], [425, 'Too early'], [429, 'Too many requests'], [502, 'Gateway error'],
    [401, 'Unauthorized'], [403, 'Forbidden'], [404, 'Not Found'], [400, 'API returned 400'],
    [409, 'Concurrent sale'], [409, 'Operation ID was used for another sale'],
    [400, 'The gateway discarded the upstream response'], [404, 'Endpoint moved to a new target'],
  ]) assert.equal(isDefiniteSaleRejection(status, message, true), false, message);

  assert.equal(isDefiniteSaleRejection(409, 'На гифт-карте недостаточно денег', true), true);
  assert.equal(isDefiniteSaleRejection(400, 'Payments must equal sale total', true), true);
  assert.equal(isDefiniteSaleRejection(404, 'Product not found', true), true);
  assert.equal(isDefiniteSaleRejection(409, 'Conflict', false), true);
});
