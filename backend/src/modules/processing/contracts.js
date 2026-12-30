import { calendarDate } from '../../shared/finance/calendar.js';

export const kinds = ['WEBHOOK_FANOUT', 'WEBHOOK_DELIVERY', 'RECURRENCE', 'IMPORT_CLEANUP'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const integer = value => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;

export class JobFailure extends Error {
  constructor(code, { retry = false, retryAfterMs = 0 } = {}) {
    super(code);
    this.code = code;
    this.retry = retry;
    this.retryAfterMs = retryAfterMs;
  }
}

export function validPayload(kind, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const keys = Object.keys(payload);
  if (kind === 'IMPORT_CLEANUP') return keys.length === 0;
  if (kind === 'WEBHOOK_FANOUT') return keys.length === 1 && (payload.after === 0 || integer(payload.after));
  if (kind === 'WEBHOOK_DELIVERY') return keys.length === 2 && integer(payload.subscriptionId) && integer(payload.revision);
  if (kind !== 'RECURRENCE' || keys.length !== 3 || typeof payload.scheduleId !== 'string' ||
      !uuid.test(payload.scheduleId) || !integer(payload.version)) return false;
  try { calendarDate(payload.due); }
  catch { return false; }
  return true;
}

export function assertJob(job) {
  if (job.payloadVersion !== 1 || !validPayload(job.kind, job.payload)) throw new JobFailure('invalid_payload');
  if (job.kind === 'IMPORT_CLEANUP' ? (job.userId !== null || job.eventId !== null) :
    (!integer(job.userId) || (job.kind.startsWith('WEBHOOK_') ? !job.eventId : job.eventId !== null))) {
    throw new JobFailure('invalid_scope');
  }
}

export function retryDelay(attempt, after = 0, random = Math.random) {
  const ceiling = Math.min(15 * 60_000, 2000 * 2 ** Math.min(attempt, 10));
  const jitter = Math.round(ceiling / 2 + random() * ceiling / 2);
  return Math.min(15 * 60_000, Math.max(jitter, Number.isFinite(after) ? after : 0));
}
