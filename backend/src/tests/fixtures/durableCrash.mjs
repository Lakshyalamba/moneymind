import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { claimJobs, settleJob } from '../../modules/processing/queue.js';
import { WebhookError } from '../../modules/webhooks/destination.js';
import { executeJob } from '../../modules/processing/worker.js';

const db = new PrismaClient({ datasourceUrl: process.env.MONEYMIND_TEST_WORKER_URL });
const mode = process.argv[2] ?? 'recurrence';
const report = data => process.stdout.write(JSON.stringify(data) + '\n');
try {
  const delivery = mode.startsWith('webhook');
  const { jobs } = await claimJobs(db, randomUUID(), { limit: mode === 'claim' ? 4 : 1, delivery });
  if (mode === 'claim') {
    report({ claimed: jobs.map(({ id, attempts }) => ({ id, attempts })) });
  } else if (delivery) {
    const [job] = jobs;
    assert.equal(job.kind, 'WEBHOOK_DELIVERY');
    let acceptance;
    const outcome = await executeJob(db, job, {
      encryptionKey: Buffer.from(process.env.WEBHOOK_ENCRYPTION_KEY, 'hex'),
      transport: async (_url, body, headers) => {
        acceptance = {
          accepted: true, eventId: JSON.parse(body).eventId,
          deliveryId: headers['X-MoneyMind-Delivery-Id'], attempt: headers['X-MoneyMind-Attempt']
        };
        if (mode === 'webhook-retry') {
          const error = new WebhookError('delivery-status');
          error.httpStatus = 503;
          throw error;
        }
      }
    });
    if (mode === 'webhook') {
      assert.deepEqual(outcome, {});
      report(acceptance);
    } else {
      assert.equal(await settleJob(db, job, outcome), 1);
      report({ state: outcome.state ?? 'SUCCEEDED' });
    }
  } else {
    const [job] = jobs;
    assert.equal(job.kind, 'RECURRENCE');
    const outcome = await executeJob(db, job);
    assert.equal(outcome.count, 2);
    report({ committed: true });
  }
  await delay(15_000);
} finally {
  await db.$disconnect();
}
