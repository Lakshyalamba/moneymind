import dns from 'node:dns/promises';
import tls from 'node:tls';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync } from 'node:fs';

if (!process.env.WEBHOOK_TEST_ATTEMPTS) throw new Error('Synthetic webhook fixture path required');

dns.Resolver.prototype.resolve4 = async host => {
  if (!host.endsWith('.fixture.invalid')) throw new Error('Outbound DNS blocked by fixture');
  return ['8.8.8.8'];
};
dns.Resolver.prototype.resolve6 = async () => { throw Object.assign(new Error('No fixture AAAA'), { code: 'ENODATA' }); };
tls.connect = () => {
  appendFileSync(process.env.WEBHOOK_TEST_ATTEMPTS, 'attempt\n');
  throw new Error('Outbound TLS blocked by fixture');
};
syncBuiltinESMExports();
