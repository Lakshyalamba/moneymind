import assert from 'node:assert/strict';
import test from 'node:test';
import { googleRedirect } from '../src/features/auth/googleAuthorization.js';

test('browser only follows a Google authorization endpoint', () => {
  const allowed = 'https://accounts.google.com/o/oauth2/v2/auth?state=synthetic';
  assert.equal(googleRedirect(allowed), allowed);
  for (const url of ['//accounts.google.com/o/oauth2/v2/auth',
    'https://accounts.google.com.evil.invalid/o/oauth2/v2/auth',
    'https://accounts.google.com/other',
    'https://accounts.google.com/o/oauth2/v2/auth#fragment']) {
    assert.throws(() => googleRedirect(url));
  }
});
