import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { createAccount } from '../../modules/ledger/postingService.js';
import { createSchedule } from '../../modules/recurrence/scheduleService.js';
import { publishEvent } from '../../modules/processing/outbox.js';
import { claimJobs, settleJob } from '../../modules/processing/queue.js';
import { scheduleRecurrence } from '../../modules/processing/scheduler.js';
import { executeJob } from '../../modules/processing/worker.js';
import { encryptSigningSecret } from '../../modules/webhooks/webhookSecrets.js';
import { WebhookError } from '../../modules/webhooks/destination.js';

const api = new PrismaClient();
const worker = new PrismaClient({ datasourceUrl: process.env.MONEYMIND_TEST_WORKER_URL });
const userId = 1;
const workerId = randomUUID();
const mode = process.argv[2];
const encryptionKey = Buffer.from(process.env.WEBHOOK_ENCRYPTION_KEY, 'hex');
const key = 'durable-backup-recurrence';
const url = 'https://durable-backup.fixture.invalid/hook';

function scheduleStateFor(scheduleId) {
  return api.durableJob.findFirstOrThrow({ where: { kind: 'RECURRENCE', payload: { path: ['scheduleId'], equals: scheduleId } } });
}

try {
  if (mode === 'backup') {
    const account = await createAccount(userId, {
      name: 'Durable recovery', type: 'CHECKING', currency: 'INR', openingDate: '2024-01-01', openingBalance: '50.00'
    }, 'durable-backup-account', api);
    const schedule = await createSchedule(userId, {
      accountId: account.id, name: 'Durable recovery', category: 'Synthetic', kind: 'expense',
      amount: '1.25', currency: 'INR', frequency: 'YEARLY', startDate: '2024-02-29', endDate: '2024-02-29'
    }, key, api);
    const subscription = await api.webhookSubscription.create({ data: { userId, url, events: ['goal.completed'] } });
    await api.webhookSubscription.update({ where: { id: subscription.id },
      data: { encryptedSecret: encryptSigningSecret(randomUUID().replaceAll('-', '').repeat(2), subscription, encryptionKey) } });
    await scheduleRecurrence(worker);
    let scheduled;
    while (!scheduled) {
      const { jobs } = await claimJobs(worker, workerId, { limit: 1 });
      assert.equal(jobs.length, 1);
      const [job] = jobs;
      const outcome = await executeJob(worker, job);
      assert.equal(outcome.state, undefined);
      if (job.kind === 'RECURRENCE') scheduled = job;
      else await settleJob(worker, job, outcome);
    }
    assert.equal(scheduled.id, (await scheduleStateFor(schedule.id)).id);
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 1);
    const eventId = await api.$transaction(tx => publishEvent(tx, { userId, eventType: 'goal.completed', reference: key }));
    while (!await api.durableJob.count({ where: { eventId, kind: 'WEBHOOK_DELIVERY' } })) {
      const { jobs: [job] } = await claimJobs(worker, workerId, { limit: 1 });
      assert.equal(job.kind, 'WEBHOOK_FANOUT');
      await settleJob(worker, job, await executeJob(worker, job));
    }
    const { jobs: deliveries } = await claimJobs(worker, workerId, { limit: 4, delivery: true });
    for (const delivery of deliveries) {
      if (delivery.eventId !== eventId || delivery.payload.subscriptionId !== subscription.id) {
        await settleJob(worker, delivery, { state: 'CANCELLED', code: 'fixture_no_egress' });
        continue;
      }
      const outcome = await executeJob(worker, delivery, { encryptionKey, transport: async destination => {
        assert.equal(destination, url);
        const error = new WebhookError('delivery-status');
        error.httpStatus = 503;
        throw error;
      } });
      assert.equal(outcome.state, 'RETRY');
      await settleJob(worker, delivery, outcome);
    }
    assert.equal(await api.durableJob.count({ where: { eventId, state: 'RETRY' } }), 1);
  } else {
    const schedule = await api.recurringSchedule.findFirstOrThrow({ where: { userId, name: 'Durable recovery' } });
    const job = await scheduleStateFor(schedule.id);
    assert.equal(job.state, 'RUNNING');
    await worker.$executeRaw`
      UPDATE "DurableJob" SET "leaseUntil" = statement_timestamp() - interval '1 second' WHERE id = ${job.id}::uuid
    `;
    const { jobs: [recovered] } = await claimJobs(worker, workerId, { limit: 1 });
    assert.equal(recovered.id, job.id);
    assert.equal(recovered.generation, job.generation + 1);
    const outcome = await executeJob(worker, recovered);
    assert.deepEqual(outcome, { count: 1 });
    assert.equal(await settleJob(worker, recovered, outcome), 1);
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 1);
    assert.equal(await api.transaction.count({ where: { recurringOccurrence: { is: { scheduleId: schedule.id } } } }), 1);
    assert.ok(await api.durableJob.count({ where: { kind: 'WEBHOOK_DELIVERY', state: 'RETRY' } }));
  }
} finally {
  await Promise.all([api.$disconnect(), worker.$disconnect()]);
}
