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
const retryAfterMs = 15 * 60_000;

function scheduleStateFor(scheduleId) {
  return api.durableJob.findFirstOrThrow({ where: { kind: 'RECURRENCE', payload: { path: ['scheduleId'], equals: scheduleId } } });
}

async function deliveryFor(subscriptionId, eventId) {
  const deliveries = await api.durableJob.findMany({ where: {
    userId, eventId, kind: 'WEBHOOK_DELIVERY', payload: { path: ['subscriptionId'], equals: subscriptionId }
  } });
  assert.equal(deliveries.length, 1);
  return deliveries[0];
}

function claimFixtureJob(id, { delivery = false } = {}) {
  // The real claim and reaper skip locked rows. Hold unrelated jobs in a separate
  // transaction so the probe never consumes or changes the restored backlog.
  return worker.$transaction(async tx => {
    await tx.$queryRaw`
      SELECT id FROM "DurableJob" WHERE id <> ${id}::uuid AND state IN ('PENDING', 'RETRY', 'RUNNING')
      FOR UPDATE
    `;
    const { jobs: [job] } = await claimJobs(worker, workerId, { limit: 1, delivery });
    if (job) assert.equal(job.id, id);
    return job;
  });
}

function checkDelivery(destination, headers, job, attempt) {
  assert.equal(destination, url);
  assert.equal(headers['X-MoneyMind-Event-Id'], job.eventId);
  assert.equal(headers['X-MoneyMind-Delivery-Id'], job.id);
  assert.equal(headers['X-MoneyMind-Attempt'], String(attempt));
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
    const scheduled = await claimFixtureJob((await scheduleStateFor(schedule.id)).id);
    assert.equal(scheduled?.previousState, 'PENDING');
    assert.deepEqual(await executeJob(worker, scheduled), { count: 1 });
    // Simulate a crash after the recurrence committed and before settlement.
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 1);

    const eventId = await api.$transaction(tx => publishEvent(tx, { userId, eventType: 'goal.completed', reference: key }));
    assert.ok(eventId);
    const fanout = await api.durableJob.findFirstOrThrow({ where: { eventId, kind: 'WEBHOOK_FANOUT' } });
    const publication = await claimFixtureJob(fanout.id);
    assert.equal(publication?.previousState, 'PENDING');
    const fanoutOutcome = await executeJob(worker, publication);
    assert.deepEqual(fanoutOutcome, { count: 1 });
    assert.equal(await settleJob(worker, publication, fanoutOutcome), 1);

    const pending = await deliveryFor(subscription.id, eventId);
    const delivery = await claimFixtureJob(pending.id, { delivery: true });
    assert.equal(delivery?.previousState, 'PENDING');
    assert.equal(delivery.attempts, 1);
    assert.equal(delivery.generation, 1);
    assert.ok(delivery.maxAttempts > 1);
    const outcome = await executeJob(worker, delivery, {
      encryptionKey,
      transport: async (destination, _body, headers) => {
        checkDelivery(destination, headers, delivery, 1);
        const error = new WebhookError('delivery-status');
        error.httpStatus = 503;
        error.retryAfterMs = retryAfterMs;
        throw error;
      }
    });
    assert.deepEqual(outcome, { state: 'RETRY', code: 'receiver_transient', retryAfterMs });
    assert.equal(await settleJob(worker, delivery, outcome), 1);
    const retry = await deliveryFor(subscription.id, eventId);
    assert.equal(retry.state, 'RETRY');
    assert.equal(retry.availableAt - retry.updatedAt, retryAfterMs);
  } else {
    const schedule = await api.recurringSchedule.findFirstOrThrow({ where: { userId, name: 'Durable recovery' } });
    const job = await scheduleStateFor(schedule.id);
    assert.equal(job.state, 'RUNNING');
    await worker.$executeRaw`
      UPDATE "DurableJob" SET "leaseUntil" = statement_timestamp() - interval '1 second' WHERE id = ${job.id}::uuid
    `;
    const recovered = await claimFixtureJob(job.id);
    assert.equal(recovered?.previousState, 'RUNNING');
    assert.equal(recovered.generation, job.generation + 1);
    assert.equal(await settleJob(worker, job), 0);
    const outcome = await executeJob(worker, recovered);
    assert.deepEqual(outcome, { count: 1 });
    assert.equal(await settleJob(worker, recovered, outcome), 1);
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 1);
    assert.equal(await api.transaction.count({ where: { recurringOccurrence: { is: { scheduleId: schedule.id } } } }), 1);

    const subscription = await api.webhookSubscription.findFirstOrThrow({ where: { userId, url } });
    const retry = await deliveryFor(subscription.id);
    assert.equal(retry.state, 'RETRY');
    assert.equal(retry.attempts, 1);
    assert.equal(retry.generation, 1);
    assert.equal(retry.failureCode, 'receiver_transient');
    assert.equal(retry.leaseOwner, null);
    assert.equal(retry.leaseUntil, null);
    assert.equal(retry.availableAt - retry.updatedAt, retryAfterMs);
    assert.equal(await claimFixtureJob(retry.id, { delivery: true }), undefined);
    // Advance only this delivery to its due time in the disposable database.
    assert.equal(await worker.$executeRaw`
      UPDATE "DurableJob" SET "availableAt" = statement_timestamp() - interval '1 second'
      WHERE id = ${retry.id}::uuid AND state = 'RETRY'
    `, 1);
    const delivery = await claimFixtureJob(retry.id, { delivery: true });
    assert.equal(delivery?.previousState, 'RETRY');
    assert.equal(delivery.attempts, 2);
    assert.equal(delivery.generation, retry.generation + 1);
    assert.equal(delivery.maxAttempts, retry.maxAttempts);
    let delivered = false;
    const completion = await executeJob(worker, delivery, {
      encryptionKey,
      transport: async (destination, _body, headers) => {
        checkDelivery(destination, headers, retry, 2);
        delivered = true;
      }
    });
    assert.equal(delivered, true);
    assert.deepEqual(completion, {});
    assert.equal(await settleJob(worker, delivery, completion), 1);
    const completed = await deliveryFor(subscription.id, retry.eventId);
    assert.equal(completed.id, retry.id);
    assert.equal(completed.state, 'SUCCEEDED');
    assert.equal(await claimFixtureJob(retry.id, { delivery: true }), undefined);
  }
} finally {
  await Promise.all([api.$disconnect(), worker.$disconnect()]);
}
