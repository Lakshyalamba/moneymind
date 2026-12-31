import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { createAccount, postTransaction, recordTransaction, updateAccount } from '../modules/ledger/postingService.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { changeStatus, createSchedule } from '../modules/recurrence/scheduleService.js';
import { processDue } from '../modules/recurrence/processor.js';
import { jobData, publishEvent } from '../modules/processing/outbox.js';
import { claimJobs, metrics, settleJob } from '../modules/processing/queue.js';
import { scheduleCleanup, scheduleRecurrence } from '../modules/processing/scheduler.js';
import { executeJob, workerTick } from '../modules/processing/worker.js';
import { retryDelay } from '../modules/processing/contracts.js';
import { signPayload } from '../modules/webhooks/webhookService.js';
import { encryptSigningSecret } from '../modules/webhooks/webhookSecrets.js';
import { WebhookError } from '../modules/webhooks/destination.js';
import { cancelImport, confirmImport, importRows, reviewImport, stageImport } from '../modules/imports/importService.js';
import { InAppProvider } from '../modules/notifications/providers/InAppProvider.js';

const apiUrl = process.env.MONEYMIND_TEST_PROCESSING_DATABASE_URL;
const workerUrl = process.env.MONEYMIND_TEST_WORKER_URL;

function child(args, overrides = {}) {
  const proc = spawn(process.execPath, args, {
    env: { PATH: process.env.PATH, NODE_ENV: 'test', MONEYMIND_TEST_WORKER_URL: workerUrl, ...overrides },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const done = once(proc, 'exit');
  let output = '';
  proc.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  proc.stderr.resume();
  return { proc, done, output: () => output, stop: () => { if (proc.exitCode === null) proc.kill('SIGKILL'); } };
}

async function until(predicate, timeout = 7500) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (await predicate()) return;
    await delay(30);
  }
  assert.fail('Expected durable processing state was not reached');
}

test('disposable PostgreSQL preserves durable financial effects, retries, fencing and worker restart', {
  skip: !apiUrl || !workerUrl, timeout: 45_000
}, async t => {
  const api = new PrismaClient({ datasourceUrl: apiUrl });
  const worker = new PrismaClient({ datasourceUrl: workerUrl });
  t.after(async () => { await Promise.all([api.$disconnect(), worker.$disconnect()]); });
  const owner = await api.user.create({ data: { name: 'Synthetic queue owner', email: randomUUID() + '@fixture.invalid' } });
  const outsider = await api.user.create({ data: { name: 'Synthetic second owner', email: randomUUID() + '@fixture.invalid' } });
  const userId = owner.id;
  const eventCount = () => api.outboxEvent.count({ where: { userId } });
  const row = id => api.durableJob.findUniqueOrThrow({ where: { id } });
  const jobs = async (n, delivery = false) => (await claimJobs(worker, randomUUID(), { limit: n, delivery })).jobs;
  const finish = async (job, options) => {
    const outcome = await executeJob(worker, job, options);
    assert.equal(await settleJob(worker, job, outcome), 1);
    return outcome;
  };
  const expire = id => worker.$executeRaw`
    UPDATE "DurableJob" SET "leaseUntil" = statement_timestamp() - interval '1 second' WHERE id = ${id}::uuid
  `;
  const ready = id => worker.$executeRaw`
    UPDATE "DurableJob" SET "availableAt" = statement_timestamp() WHERE id = ${id}::uuid
  `;
  const key = randomBytes(32);
  const synthetic = 'https://receiver.fixture.invalid/hook';
  const addReceiver = async (receiverOwner, encrypted) => {
    const subscription = await api.webhookSubscription.create({
      data: { userId: receiverOwner, url: synthetic, events: ['*'], ...(!encrypted && { secret: 'legacy-fixture' }) }
    });
    if (encrypted) await api.webhookSubscription.update({
      where: { id: subscription.id },
      data: { encryptedSecret: encryptSigningSecret(randomBytes(32).toString('hex'), subscription, key) }
    });
    return subscription;
  };
  const receiver = await addReceiver(userId, true);
  await addReceiver(userId, false);
  await addReceiver(outsider.id, true);
  const input = transactionData({
    amount: '1.25', type: 'expense', currency: 'INR', date: '2024-02-29', category: 'Fixture', note: 'Synthetic private description'
  });
  let firstJob;

  await t.test('publisher rolls back with the posting and deduplicates financial replay; leases fence competing workers', async () => {
    await assert.rejects(api.$transaction(async tx => {
      await recordTransaction(tx, userId, null, input);
      throw new Error('fixture_rollback');
    }), /fixture_rollback/);
    assert.equal(await eventCount(), 0);
    assert.equal(await api.transaction.count({ where: { userId } }), 0);
    const requestKey = randomUUID();
    const posted = await postTransaction(api, userId, undefined, requestKey, ['fixture'], input);
    assert.deepEqual((await postTransaction(api, userId, undefined, requestKey, ['fixture'], input)).result, posted.result);
    assert.equal(await eventCount(), 1);
    const event = await api.outboxEvent.findFirstOrThrow({ where: { userId } });
    assert.equal(event.transactionId, posted.result.id);

    await api.durableJob.create({ data: {
      ...jobData('IMPORT_CLEANUP', null, null, 'fixture-future', {}),
      scheduledAt: new Date('2099-01-01'), maxAttempts: 1
    } });
    const competing = await Promise.all([jobs(4), jobs(4)]);
    assert.equal(competing.flat().length, 1);
    const first = competing.flat()[0];
    await expire(first.id);
    const [recovered] = await jobs(4);
    assert.equal(recovered.id, first.id);
    assert.equal(recovered.generation, first.generation + 1);
    assert.equal(recovered.previousState, 'RUNNING');
    assert.equal(await settleJob(worker, first), 0);
    assert.equal((await finish(recovered)).count, 1);
    assert.deepEqual(await jobs(4), []);
    [firstJob] = await jobs(1, true);
    assert.equal(firstJob.kind, 'WEBHOOK_DELIVERY');
    assert.equal(await api.durableJob.count({ where: { eventId: event.id, kind: 'WEBHOOK_DELIVERY' } }), 1);
    assert.equal((await metrics(worker)).running, 1);
    assert.equal((await metrics(worker)).eligible, 0);
    await assert.rejects(api.$executeRaw`UPDATE "DurableJob" SET state = 'RETRY' WHERE id = ${first.id}::uuid`);
    await assert.rejects(worker.$queryRaw`SELECT email FROM "User"`);
    await assert.rejects(worker.$queryRaw`SELECT secret FROM "WebhookSubscription"`);
    await assert.rejects(worker.$executeRaw`CREATE TABLE forbidden_fixture (id int)`);
  });

  await t.test('429 and ambiguous acknowledgement preserve stable identity and current signing', async () => {
    const hits = [];
    const freshSecret = randomBytes(32).toString('hex');
    await api.webhookSubscription.update({
      where: { id: receiver.id }, data: { encryptedSecret: encryptSigningSecret(freshSecret, receiver, key) }
    });
    const transport = async (url, body, headers) => {
      assert.equal(url, synthetic);
      assert.equal(headers['X-MoneyMind-Signature-Version'], '2');
      assert.equal(headers['X-MoneyMind-Signature'], signPayload(body, freshSecret, headers['X-MoneyMind-Timestamp']));
      assert.deepEqual(Object.keys(JSON.parse(body)).sort(), ['data', 'eventId', 'eventType', 'payloadVersion', 'timestamp']);
      assert.doesNotMatch(body, /Synthetic private description|fixture\.invalid|1\.25/);
      hits.push({ body, headers });
      if (hits.length === 1) {
        const limited = new WebhookError('delivery-status');
        limited.httpStatus = 429;
        limited.retryAfterMs = 7200_000;
        throw limited;
      }
    };
    const options = { transport, encryptionKey: key };
    assert.equal((await finish(firstJob, options)).code, 'receiver_rate_limited');
    const retry = await row(firstJob.id);
    assert.equal(retry.state, 'RETRY');
    assert.equal(retry.availableAt - retry.updatedAt, 900_000);
    await ready(firstJob.id);
    const [acknowledged] = await jobs(1, true);
    assert.deepEqual(await executeJob(worker, acknowledged, options), {});
    await expire(acknowledged.id);
    const [duplicate] = await jobs(1, true);
    await finish(duplicate, options);
    assert.equal(hits.length, 3);
    assert.equal(new Set(hits.map(hit => hit.body)).size, 1);
    assert.equal(new Set(hits.map(hit => hit.headers['X-MoneyMind-Delivery-Id'])).size, 1);
    assert.deepEqual(hits.map(hit => hit.headers['X-MoneyMind-Attempt']), ['1', '2', '3']);
    assert.equal(await settleJob(worker, acknowledged), 0);
    assert.equal((await row(firstJob.id)).state, 'SUCCEEDED');

    const provider = new InAppProvider(api);
    const refId = randomUUID() + '-100';
    const params = { userId, type: 'goal_milestone', title: 'Synthetic title', message: 'Private fixture', refId };
    assert.deepEqual(await Promise.all([provider.send(params), provider.send(params)]), [true, true]);
    assert.equal(await api.outboxEvent.count({ where: { userId, eventType: 'goal.completed' } }), 1);
    const [fanout] = await jobs(1);
    await finish(fanout);
    const [delivery] = await jobs(1, true);
    await api.webhookSubscription.update({ where: { id: receiver.id }, data: { url: 'https://changed.fixture.invalid/' } });
    assert.deepEqual(await finish(delivery, { ...options, transport: () => assert.fail('retargeted') }),
      { state: 'CANCELLED', code: 'subscription_changed' });
  });

  await t.test('invalid payloads and exhausted leases fail explicitly; retry jitter remains bounded', async () => {
    assert.equal(retryDelay(1, 0, () => 0), 2000);
    assert.equal(retryDelay(1, 0, () => 1), 4000);
    const [event] = await api.outboxEvent.findMany({ where: { userId }, take: 1 });
    const corrupted = await worker.durableJob.create({ data: {
      ...jobData('WEBHOOK_FANOUT', userId, event.id, 'fixture-malformed', { after: 0 }),
      payload: { after: '0' }
    } });
    const [job] = await jobs(1);
    assert.equal(job.id, corrupted.id);
    assert.equal((await finish(job)).code, 'invalid_payload');
    assert.equal((await row(job.id)).state, 'DEAD');
    const exhausted = await worker.durableJob.create({ data: {
      ...jobData('IMPORT_CLEANUP', null, null, 'fixture-exhausted', {}), maxAttempts: 1
    } });
    assert.equal((await jobs(1))[0].id, exhausted.id);
    const constraint = error => error.code === 'P2010' && error.meta?.code === '23514';
    await assert.rejects(worker.$executeRaw`
      UPDATE "DurableJob" SET generation = generation + 1 WHERE id = ${exhausted.id}::uuid
    `, constraint);
    await assert.rejects(worker.$executeRaw`
      UPDATE "DurableJob" SET "leaseOwner" = NULL WHERE id = ${exhausted.id}::uuid
    `, constraint);
    await assert.rejects(worker.$executeRaw`
      UPDATE "DurableJob" SET state = 'SUCCEEDED' WHERE id = ${exhausted.id}::uuid
    `, constraint);
    await expire(exhausted.id);
    const sweep = await claimJobs(worker, randomUUID());
    assert.equal(sweep.reaped, 1);
    assert.equal((await row(exhausted.id)).failureCode, 'lease_exhausted');
  });

  await t.test('two real processes claim disjoint work and recover a pre-handler process kill', async () => {
    const queued = await Promise.all(Array.from({ length: 8 }, () => worker.durableJob.create({
      data: jobData('IMPORT_CLEANUP', null, null, 'process-claim:' + randomUUID(), {})
    })));
    const contenders = Array.from({ length: 2 }, () => child(['src/tests/fixtures/durableCrash.mjs', 'claim']));
    try {
      await until(() => contenders.every(process => process.output().includes('\n')));
      const claimed = contenders.flatMap(process => JSON.parse(process.output()).claimed);
      assert.equal(claimed.length, 8);
      assert.deepEqual(claimed.map(job => job.id).sort(), queued.map(job => job.id).sort());
      assert.ok(claimed.every(job => job.attempts === 1));
      for (const job of queued) assert.equal((await row(job.id)).state, 'RUNNING');
      assert.deepEqual(await jobs(4), []);
    } finally {
      contenders.forEach(process => process.stop());
      await Promise.all(contenders.map(process => process.done));
    }
    for (const job of queued) await expire(job.id);
    for (let batch = 0; batch < 2; batch++) {
      const recovered = await jobs(4);
      assert.equal(recovered.length, 4);
      for (const job of recovered) {
        assert.equal(job.generation, 2);
        await finish(job);
      }
    }
  });

  await t.test('a killed delivery process retries the receiver acknowledgement window with the same identity', async () => {
    const eventId = await api.$transaction(tx => publishEvent(tx, {
      userId, eventType: 'goal.completed', reference: randomUUID()
    }));
    const [publication] = await jobs(1);
    await finish(publication);
    const delivery = await api.durableJob.findFirstOrThrow({ where: { eventId, kind: 'WEBHOOK_DELIVERY' } });
    const process = child(['src/tests/fixtures/durableCrash.mjs', 'webhook'], { WEBHOOK_ENCRYPTION_KEY: key.toString('hex') });
    try {
      await until(() => process.output().includes('\n'));
      assert.deepEqual(JSON.parse(process.output()), { accepted: true, eventId, deliveryId: delivery.id, attempt: '1' });
      process.proc.kill('SIGKILL');
      assert.deepEqual(await process.done, [null, 'SIGKILL']);
    } finally {
      process.stop();
    }
    const previous = await row(delivery.id);
    assert.equal(previous.state, 'RUNNING');
    await expire(delivery.id);
    const [recovered] = await jobs(1, true);
    assert.equal(await settleJob(worker, previous, { state: 'RETRY' }), 0);
    assert.equal(await settleJob(worker, previous), 0);
    const outcome = await finish(recovered, {
      encryptionKey: key, transport: async (_url, body, headers) => {
        assert.equal(JSON.parse(body).eventId, eventId);
        assert.equal(headers['X-MoneyMind-Delivery-Id'], delivery.id);
        assert.equal(headers['X-MoneyMind-Attempt'], '2');
      }
    });
    assert.deepEqual(outcome, {});
    assert.equal(await api.durableJob.count({ where: { eventId, kind: 'WEBHOOK_DELIVERY' } }), 1);
  });

  await t.test('a persisted HTTP retry and completion survive termination before worker exit', async () => {
    const eventId = await api.$transaction(tx => publishEvent(tx, {
      userId, eventType: 'goal.completed', reference: randomUUID()
    }));
    const [publication] = await jobs(1);
    await finish(publication);
    const delivery = await api.durableJob.findFirstOrThrow({ where: { eventId, kind: 'WEBHOOK_DELIVERY' } });
    async function terminateAfterSettlement(mode, state) {
      const process = child(['src/tests/fixtures/durableCrash.mjs', mode], { WEBHOOK_ENCRYPTION_KEY: key.toString('hex') });
      try {
        await until(() => process.output().includes('\n'));
        assert.deepEqual(JSON.parse(process.output()), { state });
        process.proc.kill('SIGKILL');
        assert.deepEqual(await process.done, [null, 'SIGKILL']);
      } finally {
        process.stop();
      }
    }
    await terminateAfterSettlement('webhook-retry', 'RETRY');
    const retry = await row(delivery.id);
    assert.ok(retry.availableAt > retry.updatedAt);
    assert.deepEqual(await jobs(1, true), []);
    await ready(delivery.id);
    await terminateAfterSettlement('webhook-completed', 'SUCCEEDED');
    assert.equal((await row(delivery.id)).attempts, 2);
    assert.deepEqual(await jobs(1, true), []);
  });

  await t.test('automatic recurrence shares calendar and manual locks, rejects archived accounts, and recovers a killed process', async () => {
    const account = await createAccount(userId, {
      name: 'Synthetic current', type: 'CHECKING', currency: 'INR', openingDate: '2024-01-01', openingBalance: '100.00'
    }, randomUUID(), api);
    const add = (startDate, endDate) => createSchedule(userId, {
      accountId: account.id, name: 'Synthetic recurring', category: 'Fixtures', kind: 'expense',
      currency: 'INR', amount: '1.25', frequency: 'MONTHLY', startDate, endDate
    }, randomUUID(), api);
    const schedule = await add('2024-01-31', '2024-02-29');
    assert.deepEqual((await Promise.all([scheduleRecurrence(worker), scheduleRecurrence(worker)])).sort(), [0, 1]);
    const crash = child(['src/tests/fixtures/durableCrash.mjs']);
    t.after(crash.stop);
    await until(() => crash.output().includes('committed'));
    crash.proc.kill('SIGKILL');
    assert.deepEqual(await crash.done, [null, 'SIGKILL']);
    const crashed = await api.durableJob.findFirstOrThrow({ where: { kind: 'RECURRENCE', userId } });
    assert.equal(crashed.state, 'RUNNING');
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 2);
    await expire(crashed.id);
    const runner = child(['src/worker.js'], { MONEYMIND_WORKER_ENABLED: '1', MONEYMIND_WORKER_DATABASE_URL: workerUrl });
    t.after(runner.stop);
    await until(async () => (await row(crashed.id)).state === 'SUCCEEDED');
    runner.proc.kill('SIGTERM');
    assert.deepEqual(await runner.done, [0, null]);
    assert.match(runner.output(), /worker_started/);
    assert.match(runner.output(), /worker_recovery/);
    assert.match(runner.output(), /worker_stopped/);
    assert.doesNotMatch(runner.output(), /fixture\.invalid|postgresql:|Synthetic/);
    const dates = await api.recurringOccurrence.findMany({
      where: { scheduleId: schedule.id }, orderBy: { dueDate: 'asc' }, select: { dueDate: true }
    });
    assert.deepEqual(dates.map(value => value.dueDate.toISOString().slice(0, 10)), ['2024-01-31', '2024-02-29']);
    assert.equal((await row(crashed.id)).generation, 2);

    const racing = await add('2024-03-31', '2024-03-31');
    await scheduleRecurrence(worker);
    const tracked = await api.durableJob.findFirstOrThrow({
      where: { kind: 'RECURRENCE', payload: { path: ['scheduleId'], equals: racing.id } }
    });
    await Promise.all([
      workerTick(worker, { workerId: randomUUID() }), processDue(userId, { scheduleId: racing.id }, randomUUID(), api)
    ]);
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: racing.id } }), 1);
    assert.ok(['SUCCEEDED', 'CANCELLED'].includes((await row(tracked.id)).state));

    const paused = await add('2024-04-30', '2024-04-30');
    await scheduleRecurrence(worker);
    await changeStatus(userId, paused.id, 'pause', { version: paused.version }, randomUUID(), api);
    const archived = await add('2024-05-31', '2024-05-31');
    await scheduleRecurrence(worker);
    await updateAccount(userId, account.id, { archived: true }, api);
    for (let tick = 0; tick < 4; tick++) await workerTick(worker, { workerId: randomUUID() });
    for (const [item, expected] of [[paused, 'schedule_changed'], [archived, 'account_archived']]) {
      const blocked = await api.durableJob.findFirstOrThrow({
        where: { kind: 'RECURRENCE', payload: { path: ['scheduleId'], equals: item.id } }
      });
      assert.equal(blocked.failureCode, expected);
      assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: item.id } }), 0);
    }
    const blocked = child(['src/worker.js'], {
      NODE_ENV: 'production', MONEYMIND_WORKER_ENABLED: '1', MONEYMIND_WORKER_DATABASE_URL: workerUrl
    });
    t.after(blocked.stop);
    assert.deepEqual(await blocked.done, [1, null]);
    assert.equal((await row(crashed.id)).resultCount, 2);
    await scheduleCleanup(worker);
    await scheduleCleanup(worker);
  });

  await t.test('a shutdown racing a claim drains its accepted batch and claims nothing else', async () => {
    const queued = await worker.durableJob.create({ data: jobData('IMPORT_CLEANUP', null, null, 'shutdown-race', {}) });
    const controller = new AbortController();
    const interruptClaim = {
      async $transaction(work, options) {
        const result = await worker.$transaction(work, options);
        if (result.jobs) controller.abort();
        return result;
      },
      $executeRaw: worker.$executeRaw.bind(worker)
    };
    const options = { workerId: randomUUID(), signal: controller.signal };
    assert.ok((await workerTick(interruptClaim, options)).count > 0);
    assert.equal((await row(queued.id)).state, 'SUCCEEDED');
    assert.equal((await workerTick(interruptClaim, options)).count, 0);
  });

  await t.test('an expired final recurrence lease reports the already committed outcome', async () => {
    const account = await createAccount(userId, {
      name: 'Final attempt fixture', type: 'CHECKING', currency: 'INR', openingDate: '2024-01-01', openingBalance: '50.00'
    }, randomUUID(), api);
    const schedule = await createSchedule(userId, {
      accountId: account.id, name: 'Final attempt', category: 'Fixtures', kind: 'expense', currency: 'INR',
      amount: '1.25', frequency: 'MONTHLY', startDate: '2024-01-31', endDate: '2024-02-29'
    }, randomUUID(), api);
    const scheduled = await worker.durableJob.create({ data: {
      ...jobData('RECURRENCE', userId, null, 'final-attempt:' + schedule.id, {
        scheduleId: schedule.id, version: schedule.version, due: '2024-01-31'
      }),
      maxAttempts: 1
    } });
    let claimed = false;
    for (let batch = 0; batch < 5 && !claimed; batch++) {
      for (const job of await jobs(4)) {
        if (job.id !== scheduled.id) {
          await finish(job);
          continue;
        }
        claimed = true;
        assert.deepEqual(await executeJob(worker, job), { count: 2 });
      }
    }
    assert.ok(claimed);
    const count = await eventCount();
    await expire(scheduled.id);
    for (const job of await jobs(4)) await finish(job);
    const recovered = await row(scheduled.id);
    assert.deepEqual([recovered.state, recovered.resultCount, recovered.attempts], ['SUCCEEDED', 2, 1]);
    assert.equal(await api.recurringOccurrence.count({ where: { scheduleId: schedule.id } }), 2);
    assert.equal(await eventCount(), count);
  });

  await t.test('worker cleanup skips locked staging and preserves confirmed evidence', async () => {
    const account = await createAccount(userId, {
      name: 'Import cleanup fixture', type: 'CHECKING', currency: 'INR', openingDate: '2024-01-01', openingBalance: '50.00'
    }, randomUUID(), api);
    function stage(note, amount) {
      const source = [{ date: '2024-12-31', type: 'income', currency: 'INR', category: 'Fixture', amount, note }];
      return stageImport(userId, {
        format: 'json', file: Buffer.from(JSON.stringify(source)).toString('base64'), config: { accountId: account.id }
      }, api);
    }
    const cancelled = await stage('Cancelled', '0.25');
    await cancelImport(userId, cancelled.id, { revision: cancelled.revision, digest: cancelled.digest }, api);
    const pending = await stage('Confirmed', '0.35');
    const { items: [candidate] } = await importRows(userId, pending.id, {}, api);
    const approved = await reviewImport(userId, pending.id, {
      revision: pending.revision, digest: pending.digest, changes: [{ rowId: candidate.id, action: 'SELECT' }]
    }, api);
    await confirmImport(userId, approved.id, { revision: approved.revision, digest: approved.digest }, randomUUID(), api);
    const expiredId = randomUUID();
    await api.$transaction(async tx => {
      const digest = 'a'.repeat(64);
      await tx.importBatch.create({ data: {
        id: expiredId, userId, format: 'json', parserVersion: 1, normalizationVersion: 1, contentDigest: digest,
        currentRevision: 1, createdAt: new Date('2024-01-01'), expiresAt: new Date('2024-01-08')
      } });
      await tx.importRevision.create({ data: { batchId: expiredId, userId, number: 1, snapshot: {}, digest } });
    });
    const locked = Promise.withResolvers();
    const release = Promise.withResolvers();
    const locker = api.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ImportBatch" WHERE id = ${cancelled.id}::uuid FOR UPDATE`;
      locked.resolve();
      await release.promise;
    });
    async function cleanup() {
      const job = await worker.durableJob.create({
        data: jobData('IMPORT_CLEANUP', null, null, 'fixture-cleanup:' + randomUUID(), {})
      });
      for (let attempt = 0; attempt < 4 && (await row(job.id)).state === 'PENDING'; attempt++) {
        await workerTick(worker, { workerId: randomUUID() });
      }
      assert.equal((await row(job.id)).state, 'SUCCEEDED');
      return (await row(job.id)).resultCount;
    }
    try {
      await locked.promise;
      assert.equal(await cleanup(), 1);
    } finally {
      release.resolve();
      await locker;
    }
    assert.equal(await api.importBatch.findUnique({ where: { id: expiredId } }), null);
    assert.equal(await cleanup(), 1);
    assert.equal(await api.importBatch.findUnique({ where: { id: cancelled.id } }), null);
    assert.equal((await api.importBatch.findUniqueOrThrow({ where: { id: approved.id } })).state, 'CONFIRMED');
    assert.equal(await api.importReceipt.count({ where: { batchId: approved.id } }), 1);
    assert.equal(await api.importedRecord.count({ where: { batchId: approved.id } }), 1);
  });

  await t.test('bounded claim prevents more than four simultaneous deliveries', async () => {
    await Promise.all(Array.from({ length: 5 }, () => api.$transaction(tx => publishEvent(tx, {
      userId, eventType: 'subscription.upcoming', reference: randomUUID()
    }))));
    for (let tick = 0; tick < 2; tick++) await workerTick(worker, { workerId: randomUUID() });
    let inFlight = 0;
    let peak = 0;
    const response = Promise.withResolvers();
    const pending = workerTick(worker, {
      workerId: randomUUID(), delivery: true, encryptionKey: key,
      transport: async () => {
        peak = Math.max(peak, ++inFlight);
        await response.promise;
        inFlight--;
      }
    });
    try { await until(() => peak === 4); }
    finally { response.resolve(); await pending; }
    assert.equal(peak, 4);
    assert.ok(await api.durableJob.count({ where: { kind: 'WEBHOOK_DELIVERY', state: 'PENDING' } }));
  });
  await t.test('fan-out paginates all eligible subscriptions and skips later subscription changes', async () => {
    await Promise.all(Array.from({ length: 21 }, () => addReceiver(outsider.id, true)));
    const eventId = await api.$transaction(tx => publishEvent(tx, {
      userId: outsider.id, eventType: 'goal.completed', reference: randomUUID()
    }));
    await addReceiver(outsider.id, true);
    const [first] = await jobs(1);
    assert.equal(first.eventId, eventId);
    assert.equal((await finish(first)).count, 20);
    const [remaining] = await jobs(1);
    assert.equal(remaining.eventId, eventId);
    assert.equal((await finish(remaining)).count, 2);
    assert.equal(await api.durableJob.count({ where: { eventId, kind: 'WEBHOOK_DELIVERY' } }), 22);
    assert.equal(await api.durableJob.count({ where: { eventId, kind: 'WEBHOOK_FANOUT', state: 'SUCCEEDED' } }), 2);
  });

});
