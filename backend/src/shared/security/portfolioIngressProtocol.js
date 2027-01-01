import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const ingressHeader = 'x-moneymind-ingress';

const keyFormat = /^[a-f0-9]{64}$/i;
const proofFormat = /^v1;([0-9]{10});([0-9a-fA-F:.]{2,45});([a-f0-9]{64})$/;
const previousSeconds = 45;
const futureSeconds = 5;

export function validIngressKey(value) {
  return typeof value === 'string' && keyFormat.test(value);
}

function signature(key, method, target, issued, ip) {
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(JSON.stringify(['moneymind-netlify-ingress-v1', method, target, issued, ip]))
    .digest();
}

export function signIngress(key, method, target, ip, now = Date.now()) {
  if (!validIngressKey(key) || typeof ip !== 'string' || !isIP(ip) || !/^[a-f0-9:.]{2,45}$/i.test(ip)) {
    throw new Error('Portfolio ingress identity unavailable');
  }
  const issued = String(Math.floor(now / 1000));
  return ['v1', issued, ip, signature(key, method, target, issued, ip).toString('hex')].join(';');
}

export function verifiedIngressIp(key, method, target, proof, now = Date.now()) {
  if (typeof proof !== 'string' || proof.length > 124) return;
  const parsed = proofFormat.exec(proof);
  if (!parsed) return;
  const [, issued, ip, mac] = parsed;
  const age = Math.floor(now / 1000) - Number(issued);
  if (age > previousSeconds || age < -futureSeconds || !isIP(ip)) return;
  if (timingSafeEqual(signature(key, method, target, issued, ip), Buffer.from(mac, 'hex'))) return ip;
}
