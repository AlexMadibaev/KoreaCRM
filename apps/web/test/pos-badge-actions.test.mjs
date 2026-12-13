import assert from 'node:assert/strict';
import test from 'node:test';
import { changePosBadge, showPosBadge } from '../lib/pos-badge-actions.ts';

const fixture = (suffix = 'A') => ({ employeeName: 'Тестовый сотрудник', qrCode: `KCRM1:${suffix.repeat(43)}`, ean13: '2900000000001' });
function fakeBadgeApi(initial = fixture(), legacy = false) {
  let current = initial, writes = 0;
  const calls = [];
  const request = async (path, options = {}) => {
    const method = options.method ?? 'GET';
    calls.push({ path, ...options, method });
    if (method === 'GET') return current ? { available: true, ...current } : { available: false, hasCodes: legacy };
    if (method === 'DELETE') { current = null; writes++; return { success: true }; }
    const replacement = options.body && JSON.parse(options.body).replaceExisting === true;
    if (legacy && !replacement) throw new Error('Legacy badge needs explicit replacement');
    if (!current || replacement) { current = fixture('B'); writes++; }
    return current;
  };
  return { request, calls, current: () => current, writes: () => writes };
}

for (const endpoint of ['/employees/employee-id/pos-codes', '/employees/me/pos-codes']) {
  test(`${endpoint}: viewing a printed badge repeatedly preserves both secrets without a POST`, async () => {
    const server = fakeBadgeApi();
    const original = server.current();
    for (let i = 0; i < 3; i++) {
      const result = await showPosBadge(server.request, endpoint);
      assert.equal(result.available, true);
      assert.equal(result.qrCode, original.qrCode);
      assert.equal(result.ean13, original.ean13);
    }
    assert.equal(server.writes(), 0);
    assert.deepEqual(server.calls.map(call => call.method), ['GET', 'GET', 'GET']);
  });

  test(`${endpoint}: a legacy badge is never replaced by showing it`, async () => {
    const server = fakeBadgeApi(null, true);
    assert.deepEqual(await showPosBadge(server.request, endpoint), { available: false, hasCodes: true });
    await assert.rejects(changePosBadge(server.request, endpoint, 'replace', false), /подтвердите/);
    assert.equal(server.writes(), 0);
    assert.equal(server.calls.length, 1);
    await changePosBadge(server.request, endpoint, 'replace', true);
    assert.deepEqual(JSON.parse(server.calls[1].body), { replaceExisting: true });
    assert.equal(server.writes(), 1);
  });

  test(`${endpoint}: a failed GET does not silently become code issuance`, async () => {
    const calls = [];
    await assert.rejects(showPosBadge(async (_path, options) => { calls.push(options); throw new Error('Unavailable'); }, endpoint), /Unavailable/);
    assert.deepEqual(calls, [{ method: 'GET' }]);
  });
}

test('cancelling any badge mutation sends no request', async () => {
  const server = fakeBadgeApi();
  for (const action of ['issue', 'replace', 'revoke']) await assert.rejects(changePosBadge(server.request, '/employees/employee-id/pos-codes', action, false), /подтвердите/);
  assert.equal(server.calls.length, 0);
  assert.equal(server.writes(), 0);
});

test('initial issuance does not send replacement consent, so an existing badge is preserved on repeated requests', async () => {
  const server = fakeBadgeApi(null);
  const first = await changePosBadge(server.request, '/employees/me/pos-codes', 'issue', true);
  const repeated = await changePosBadge(server.request, '/employees/me/pos-codes', 'issue', true);
  assert.deepEqual(first, repeated);
  assert.equal(server.writes(), 1);
  assert.ok(server.calls.every(call => call.method === 'POST' && call.body === undefined));
});

test('confirmed revocation is a separate DELETE and never issues a new badge', async () => {
  const server = fakeBadgeApi();
  assert.deepEqual(await changePosBadge(server.request, '/employees/employee-id/pos-codes', 'revoke', true), { revoked: true });
  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0].method, 'DELETE');
  assert.equal(server.current(), null);
});

test('a replacement transport error is not automatically retried', async () => {
  let attempts = 0;
  await assert.rejects(changePosBadge(async () => { attempts++; throw new Error('Lost response'); }, '/employees/me/pos-codes', 'replace', true), /Lost response/);
  assert.equal(attempts, 1);
});
