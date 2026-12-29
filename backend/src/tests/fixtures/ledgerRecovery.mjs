import assert from 'node:assert/strict';
import { getBalance } from '../../modules/ledger/ledgerReads.js';
import { correctOpening, createAccount, createTransfer, ledgerDb, reverseEvent } from '../../modules/ledger/postingService.js';

const account = (name, amount, key) => createAccount(1, {
  name, type: 'CHECKING', currency: 'INR', openingDate: '2024-02-28', openingBalance: amount
}, key);
try {
  const source = await account('Recovery checking', '65000.00', 'recovery-checking-fixture');
  const destination = await account('Recovery savings', '7000.00', 'recovery-savings-fixture');
  const transfer = {
    sourceId: source.id, destinationId: destination.id, currency: 'INR', amount: '5000.00', date: '2024-02-29'
  };
  const first = await createTransfer(1, transfer, 'recovery-transfer-fixture');
  const correction = await correctOpening(1, source.id, {
    openingBalance: '64999.99', reason: 'Correct opening statement'
  }, 'recovery-open-correction');
  const reversed = await reverseEvent(1, first.id, {
    date: '2024-03-01', reason: 'Recover full transfer reversal'
  }, 'recovery-reversal-fixture', true);
  const movements = await ledgerDb.$queryRaw`
    SELECT "id", COUNT(*)::int AS sides, SUM("delta") AS total FROM "AccountMovement"
    WHERE "id" IN (${first.id}::uuid, ${reversed.id}::uuid) GROUP BY "id"
  `;
  assert.equal(movements.length, 2);
  assert.ok(movements.every(row => row.sides === 2 && row.total.isZero()));
  assert.equal(await ledgerDb.ledgerEvent.count({
    where: { userId: 1, accountId: source.id, kind: 'TRANSFER' }
  }), 1);
  assert.equal(await ledgerDb.ledgerEvent.count({ where: { id: correction.id, kind: 'OPENING_DECREASE' } }), 1);
  assert.equal((await getBalance(1, source.id, { asOf: '2024-02-29' })).balance, '59999.99');
  assert.equal((await getBalance(1, destination.id, { asOf: '2024-02-29' })).balance, '12000.00');
  assert.equal((await getBalance(1, source.id, {})).balance, '64999.99');
  assert.equal((await getBalance(1, destination.id, {})).balance, '7000.00');
} finally {
  await ledgerDb.$disconnect();
}
