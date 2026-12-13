import assert from 'node:assert/strict';
import test from 'node:test';
import { errorDetail, loginRejectionMessage, translateError } from '../src/error-text.ts';

test('native cache rejection retains the SQLite error returned as a string', () => {
  assert.equal(errorDetail('database is locked'), 'database is locked');
  assert.equal(errorDetail('invalid args `snapshot`: expected a string'), 'invalid args `snapshot`: expected a string');
});

test('error details also accept JS errors and structured bridge errors', () => {
  assert.equal(errorDetail(new Error('disk is full')), 'disk is full');
  assert.equal(errorDetail({ message: 'access denied' }), 'access denied');
  assert.equal(typeof errorDetail(null), 'string');
});

test('specific and generic rejected badge responses guide to the current personal badge or password', () => {
  const specific = loginRejectionMessage(401, 'Invalid scan code', true);
  assert.equal(loginRejectionMessage(401, 'Unauthorized', true), specific);
  assert.equal(loginRejectionMessage(401, 'API returned 401', true), specific);
  assert.match(specific, /свой действующий личный QR-код или штрихкод/);
  assert.match(specific, /из личного кабинета/);
  assert.match(specific, /логину и паролю/);
  assert.doesNotMatch(specific, /выда|новую|новый|замен/i);
});

test('badge attempt limit is distinguished from an invalid badge even when the API returns 401', () => {
  const limited = loginRejectionMessage(401, 'Too many login attempts', true);
  assert.equal(loginRejectionMessage(429, 'Too many login attempts', true), limited);
  assert.match(limited, /временно ограничен/);
  assert.match(limited, /15 минут/);
  assert.match(limited, /логину и паролю/);
  assert.doesNotMatch(limited, /Код не принят|выда|новый|новую/i);
  assert.notEqual(limited, loginRejectionMessage(401, 'Invalid scan code', true));
});

test('password and non-authentication failures retain their separate explanations', () => {
  const password = loginRejectionMessage(401, 'Invalid credentials', false);
  assert.match(password, /Неверный логин или пароль/);
  assert.doesNotMatch(password, /QR|штрихкод|15 минут/);
  for (const status of [400, 403, 404, 409, 500, 503]) {
    assert.equal(loginRejectionMessage(status, 'Invalid scan code', true), null);
    assert.equal(loginRejectionMessage(status, 'Too many login attempts', true), null);
  }
  assert.match(translateError('Device is disabled'), /Касса отключена/);
});
