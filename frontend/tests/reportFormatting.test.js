import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCurrency, formatDate } from '../src/utils/formatters.js';

test('report labels retain precise decimal amounts and the date-only calendar day', () => {
  assert.equal(formatCurrency('9007199254740993.10', 'USD'), '$9,007,199,254,740,993.10');
  assert.equal(formatCurrency('0.30', 'INR'), '₹0.30');
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'Pacific/Honolulu';
    assert.equal(formatDate('2024-02-29'), 'February 29, 2024');
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});
