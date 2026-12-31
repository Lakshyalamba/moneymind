import { Agent, request as httpsRequest } from 'node:https';
import { connect as tlsConnect } from 'node:tls';
import { publicAddress, validateDestination, WebhookError } from './destination.js';

const requestLimit = 16 * 1024;
const responseLimit = 8 * 1024;

function retryAfter(header) {
  if (typeof header !== 'string' || header.length > 64) return 0;
  const millis = /^[0-9]+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isNaN(millis) ? 0 : Math.min(900_000, Math.max(0, millis));
}

export async function deliverWebhook(input, body, headers, {
  resolve, request = httpsRequest, connect = tlsConnect, connectMs = 2000, totalMs = 5000
} = {}) {
  if (typeof body !== 'string' || Buffer.byteLength(body) > requestLimit) {
    throw new WebhookError('payload-too-large');
  }
  const signal = AbortSignal.timeout(totalMs);
  const target = await validateDestination(input, { resolve, signal });
  return new Promise((resolveDelivery, reject) => {
    const agent = new Agent({ keepAlive: false, maxSockets: 1, maxCachedSessions: 0 });
    let socket;
    let outbound;
    let finished = false;
    let connectTimer;

    const finish = error => {
      if (finished) return;
      finished = true;
      clearTimeout(connectTimer);
      signal.removeEventListener('abort', onDeadline);
      outbound?.destroy();
      socket?.destroy();
      agent.destroy();
      if (error) reject(error);
      else resolveDelivery();
    };
    const onDeadline = () => finish(new WebhookError('delivery-deadline'));

    // Open a direct socket to the approved literal. Do not invoke an agent's
    // resolver, reuse a socket or call its environment-proxy implementation.
    agent.createConnection = (_options, callback) => {
      socket = connect({
        host: target.address, family: target.family, port: 443,
        servername: target.url.hostname, rejectUnauthorized: true,
        minVersion: 'TLSv1.2'
      });
      const onConnectError = () => finish(new WebhookError('delivery-connection'));
      socket.once('error', onConnectError);
      socket.once('secureConnect', () => {
        let actual;
        try {
          actual = publicAddress(socket.remoteAddress);
        } catch {
          return finish(new WebhookError('delivery-address-mismatch'));
        }
        if (finished || !socket.authorized || actual.address !== target.address) {
          return finish(new WebhookError('delivery-address-mismatch'));
        }
        clearTimeout(connectTimer);
        socket.removeListener('error', onConnectError);
        callback(null, socket);
      });
    };

    signal.addEventListener('abort', onDeadline, { once: true });
    if (signal.aborted) return onDeadline();
    connectTimer = setTimeout(() => finish(new WebhookError('delivery-connect-timeout')), connectMs);
    try {
      outbound = request(target.url, {
        agent, method: 'POST', maxHeaderSize: 8192,
        headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
      }, response => {
        // Native https never follows redirects. Treat every non-2xx as a failure.
        if (!Number.isInteger(response.statusCode) || response.statusCode < 200 || response.statusCode >= 300) {
          const error = new WebhookError('delivery-status');
          error.httpStatus = response.statusCode;
          error.retryAfterMs = response.statusCode === 429 ? retryAfter(response.headers['retry-after']) : 0;
          return finish(error);
        }
        if (Number(response.headers['content-length']) > responseLimit) {
          return finish(new WebhookError('delivery-response-too-large'));
        }
        let bytes = 0;
        response.on('data', chunk => {
          bytes += chunk.length;
          if (bytes > responseLimit) finish(new WebhookError('delivery-response-too-large'));
        });
        response.on('aborted', () => finish(new WebhookError('delivery-response-incomplete')));
        response.on('error', () => finish(new WebhookError('delivery-response-incomplete')));
        response.on('end', () => finish());
      });
      outbound.on('error', () => finish(new WebhookError('delivery-connection')));
      outbound.end(body);
    } catch {
      finish(new WebhookError('delivery-connection'));
    }
  });
}
