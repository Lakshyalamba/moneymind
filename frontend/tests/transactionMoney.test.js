import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTransactionMoney } from '../src/utils/transactionMoney.js';

test('labels preserve actual denomination and exact decimal strings', () => {
  assert.equal(formatTransactionMoney('999999999999.10', 'USD'), 'USD 999999999999.10');
  assert.equal(formatTransactionMoney('200', 'JPY'), 'JPY 200');
  assert.equal(formatTransactionMoney('1.00', null), '1.00 (currency unconfirmed)');
});
