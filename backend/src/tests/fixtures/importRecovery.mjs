import assert from 'node:assert/strict';
import { createAccount, ledgerDb } from '../../modules/ledger/postingService.js';
import { getBalance } from '../../modules/ledger/ledgerReads.js';
import { confirmImport, importDetails, importReceipt, importRows, reviewImport } from '../../modules/imports/importService.js';

import { extractAndStage } from '../../modules/statements/extractionService.js';

const userId = 1;
const requestKey = 'import-recovery-confirmation';
try {
  const account = await createAccount(userId, {
    name: 'Import recovery', type: 'CHECKING', currency: 'EUR', openingDate: '2024-01-01', openingBalance: '3.00'
  }, 'import-recovery-account');
  if (process.argv[2] === 'backup') {
    const file = Buffer.from('Statement Currency: EUR\nOpening Balance: 3.00\nClosing Balance: 3.29\ndate,credit,category,description,sourceReference\n2024-01-31,0.29,Testing,Synthetic,ref-backup').toString('base64');
    const stage = await extractAndStage(userId, { format: 'csv', mime: 'text/csv', file,
      config: { accountId: account.id, currency: 'EUR', confirmed: true, referenceNamespace: 'Synthetic bank' } });
    const rows = await importRows(userId, stage.id, {});
    const preview = await reviewImport(userId, stage.id, {
      revision: stage.revision, digest: stage.digest, changes: [{ rowId: rows.items[0].id, action: 'SELECT' }]
    });
    const result = await confirmImport(userId, stage.id, { revision: preview.revision, digest: preview.digest }, requestKey, ledgerDb, () => {});
    assert.equal(result.replayed, false);
  } else {
    const association = await ledgerDb.importedRecord.findFirstOrThrow({ where: { accountId: account.id, userId } });
    const preview = await importDetails(userId, association.batchId);
    const rows = await importRows(userId, preview.id, {});
    assert.equal(rows.items[0].evidence.description, 'Synthetic');
    assert.equal(rows.items[0].extraction.location.row, 5);
    assert.equal(preview.extraction.reconciliation.status, 'MATCHED');
    assert.equal(preview.extraction.reconciliation.calculated, '3.29');
    assert.equal(rows.items[0].decision.action, 'SELECT');
    const receipt = await importReceipt(userId, preview.id);
    const result = await confirmImport(userId, preview.id, { revision: preview.revision, digest: preview.digest }, requestKey, ledgerDb, () => {});
    assert.equal(result.replayed, true);
    assert.deepEqual(result.result, receipt);
  }
  assert.equal(await ledgerDb.ledgerEvent.count({ where: { accountId: account.id, kind: 'INCOME' } }), 1);
  assert.equal(await ledgerDb.importedRecord.count({ where: { accountId: account.id, userId } }), 1);
  assert.equal((await getBalance(userId, account.id, {})).balance, '3.29');
} finally {
  await ledgerDb.$disconnect();
}
