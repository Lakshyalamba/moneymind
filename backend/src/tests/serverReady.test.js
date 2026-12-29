import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { waitForServer } from './fixtures/serverReady.mjs';

const socket = '/tmp/fixture/api.sock';
const processFixture = () => Object.assign(new EventEmitter(), {
  stdout: new PassThrough(), exitCode: null, signalCode: null
});

test('API fixture readiness waits for a complete listen announcement and rejects exit or cancellation', async () => {
  const child = processFixture();
  const parent = new AbortController();
  let ready = false;
  const announced = waitForServer(child, socket, parent.signal).then(() => { ready = true; });
  child.stdout.write('Server running on port /tmp/other.sock\nServer running on ');
  await Promise.resolve();
  assert.equal(ready, false);
  child.stdout.write(`port ${socket}\n`);
  await announced;
  assert.equal(ready, true);
  assert.equal(child.listenerCount('exit'), 0);

  const stopped = processFixture();
  const stoppedWait = waitForServer(stopped, socket, parent.signal);
  stopped.emit('exit', 1);
  await assert.rejects(stoppedWait, /exited before listening/);

  const pending = processFixture();
  const cancelled = waitForServer(pending, socket, parent.signal);
  parent.abort();
  await assert.rejects(cancelled, /cancelled by test deadline/);
  assert.equal(pending.stdout.listenerCount('data'), 0);
});
