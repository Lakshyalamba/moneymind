import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export class WebhookError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// Supplements the locked classifier's ranges with special-purpose allocations.
const specialIPv4 = ['198.18.0.0/15', '192.31.196.0/24', '192.52.193.0/24', '192.175.48.0/24']
  .map(ipaddr.parseCIDR);
const specialIPv6 = ['2001::/23', '3ffe::/16', '3fff::/20', '2620:4f:8000::/48']
  .map(ipaddr.parseCIDR);
const globalIPv6 = ipaddr.parseCIDR('2000::/3');

export function publicAddress(value) {
  if (!isIP(value) || value.includes('%')) throw new WebhookError('destination-address');
  const address = ipaddr.process(value);
  const v4 = address.kind() === 'ipv4';
  if (address.range() !== 'unicast' || (!v4 && !address.match(globalIPv6)) ||
      (v4 ? specialIPv4 : specialIPv6).some(range => address.match(range))) {
    throw new WebhookError('destination-address');
  }
  return { address: address.toString(), family: v4 ? 4 : 6 };
}

export function parseDestination(input) {
  if (typeof input !== 'string' || Buffer.byteLength(input) > 2048 ||
      !input.startsWith('https://') || /[\s\\#]/u.test(input) || [...input].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    throw new WebhookError('destination-url');
  }
  const authority = input.slice(8).split(/[/?]/, 1)[0];
  if (!authority || /[@%[\]]/.test(authority) || (authority.includes(':') && !/^[^:]+:443$/.test(authority))) {
    throw new WebhookError('destination-url');
  }
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new WebhookError('destination-url');
  }
  const host = url.hostname;
  if (Buffer.byteLength(url.href) > 2048 || !host.includes('.') || host.length > 253 || isIP(host) || url.port || url.username || url.password ||
      host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /(?:^|\.)(?:localhost|local|internal|home\.arpa)$/.test(host)) {
    throw new WebhookError('destination-url');
  }
  return url;
}

export async function resolveAddresses(host, signal) {
  const resolver = new Resolver({ timeout: 1000, tries: 1 });
  const cancel = () => resolver.cancel();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  const absent = error => {
    if (error.code === 'ENODATA') return [];
    throw error;
  };
  try {
    const [v4, v6] = await Promise.all([
      resolver.resolve4(host).catch(absent),
      resolver.resolve6(host).catch(absent)
    ]);
    return [...v4, ...v6];
  } finally {
    signal.removeEventListener('abort', cancel);
    resolver.cancel();
  }
}

export async function validateDestination(input, {
  resolve = resolveAddresses, signal = AbortSignal.timeout(2500)
} = {}) {
  const url = parseDestination(input);
  let records;
  try {
    records = await resolve(url.hostname, signal);
    signal.throwIfAborted();
  } catch {
    throw new WebhookError('destination-dns', 422);
  }
  if (!Array.isArray(records) || records.length === 0 || records.length > 32) {
    throw new WebhookError('destination-dns', 422);
  }
  // Validate every answer before picking one. No secondary lookup or fallback.
  const approved = records.map(publicAddress);
  return { url, ...approved[0] };
}
