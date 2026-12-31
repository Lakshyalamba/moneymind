import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeTheme, resolveTheme } from '../src/utils/theme.js';

test('invalid or missing appearance values use the system preference', () => {
  for (const value of [null, '', 'sepia']) assert.equal(normalizeTheme(value), 'system');
  assert.equal(normalizeTheme('light'), 'light');
  assert.equal(normalizeTheme('dark'), 'dark');
});

test('the operating-system preference applies only in system mode', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
});
