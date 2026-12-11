import assert from 'node:assert/strict';
import test from 'node:test';
import { webPosDeviceId, webPosLaunchToken } from '../src/web-pos-launch.ts';

test('web POS parses only valid short-lived launch tickets', () => {
  assert.equal(webPosLaunchToken(`#launch=${'a'.repeat(43)}`), 'a'.repeat(43));
  for (const hash of ['', '#launch=x', '#launch=https://other.test', '#accessToken=secret']) assert.equal(webPosLaunchToken(hash), null);
});

test('browser till identity is stable per server and store, without reassigning another till', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  let counter = 0;
  const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;
  const first = webPosDeviceId(storage, 'https://crm.test/api', 'one', uuid);
  assert.equal(webPosDeviceId(storage, 'https://crm.test/api', 'one', uuid), first);
  assert.notEqual(webPosDeviceId(storage, 'https://crm.test/api', 'two', uuid), first);
  assert.notEqual(webPosDeviceId(storage, 'https://other.test/api', 'one', uuid), first);
});
