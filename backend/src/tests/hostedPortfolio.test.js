import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { validateHostedPortfolio } from '../shared/config/hostedPortfolio.js';
import { configuredProvider, controlledProvider } from '../modules/ai/copilot/provider.js';
import { copilotLimits } from '../modules/ai/copilot/agent.js';
import { extractStatement, formatInfo } from '../modules/statements/extractionService.js';

const url = new URL('postgresql://app_runtime@ep-portfolio-pooler.fixture.neon.tech/moneymind_portfolio?sslmode=require&sslaccept=strict');
url.password = randomBytes(24).toString('hex');
const env = { NODE_ENV: 'production', MONEYMIND_SKIP_ENV_FILE: '1',
  MONEYMIND_HOSTED_PORTFOLIO: '1', MONEYMIND_PORTFOLIO_INGRESS_KEY: randomBytes(32).toString('hex'),
  DATABASE_URL: url.toString() };

test('hosted portfolio requires production, verified TLS and the dedicated runtime identity', () => {
  assert.doesNotThrow(() => validateHostedPortfolio(env));
  for (const entry of [
    { NODE_ENV: 'development' },
    { MONEYMIND_SKIP_ENV_FILE: undefined },
    { MONEYMIND_HOSTED_PORTFOLIO: 'yes' },
    { MONEYMIND_PORTFOLIO_INGRESS_KEY: undefined },
    { MONEYMIND_PORTFOLIO_INGRESS_KEY: 'invalid' },
    { AUTH_ACCESS_TOKEN_KEY: env.MONEYMIND_PORTFOLIO_INGRESS_KEY },
    { WEBHOOK_ENCRYPTION_KEY: env.MONEYMIND_PORTFOLIO_INGRESS_KEY.toUpperCase() },
    { MONEYMIND_TRUSTED_PROXY_CIDRS: '192.0.2.0/24' },
    { DATABASE_URL: env.DATABASE_URL.replace('moneymind_portfolio', 'existing_database') },
    { DATABASE_URL: env.DATABASE_URL.replace('app_runtime', 'release_owner') },
    { DATABASE_URL: env.DATABASE_URL.replace('sslmode=require', 'sslmode=prefer') },
    { DATABASE_URL: env.DATABASE_URL.replace('sslaccept=strict', 'sslaccept=accept_invalid_certs') },
    { DATABASE_URL: env.DATABASE_URL + '&sslmode=disable' },
    { DATABASE_URL: env.DATABASE_URL + '&host=%2Ftmp' },
    { DATABASE_URL: env.DATABASE_URL + '&sslcert=%2Ftmp%2Fother-ca.crt' },
    { DATABASE_URL: env.DATABASE_URL + '&schema=other' },
    { DATABASE_URL: env.DATABASE_URL.replace('.neon.tech', '.example.org') },
    { DATABASE_URL: env.DATABASE_URL.replace('.neon.tech/', '.neon.tech:444/') },
    { GEMINI_API_KEY: 'sentinel' },
    { MONEYMIND_COPILOT_GEMINI_KEY: 'sentinel' },
    { MONEYMIND_COPILOT_PROVIDER: 'gemini' },
    { MONEYMIND_EXTERNAL_CATEGORIZATION: '1' },
    { GOOGLE_CLIENT_ID: 'sentinel' },
    { MONEYMIND_WORKER_ENABLED: '1' },
    { MONEYMIND_WORKER_WEBHOOKS: '1' }
  ]) assert.throws(() => validateHostedPortfolio({ ...env, ...entry }), /Hosted portfolio/);
  assert.doesNotThrow(() => validateHostedPortfolio({ NODE_ENV: 'production' }));
});

test('only the explicit production portfolio opt-in returns controlled Copilot and caps its proxy budget', () => {
  assert.equal(configuredProvider(env), controlledProvider);
  assert.equal(configuredProvider({ NODE_ENV: 'production', MONEYMIND_COPILOT_PROVIDER: 'mock' }), null);
  assert.equal(configuredProvider({ NODE_ENV: 'production', MONEYMIND_COPILOT_PROVIDER: 'gemini',
    MONEYMIND_COPILOT_LIVE: '1', MONEYMIND_COPILOT_GEMINI_KEY: 'sentinel',
    MONEYMIND_COPILOT_GEMINI_MODEL: 'gemini-fixture' }), null);
  assert.equal(copilotLimits({ ...env, MONEYMIND_COPILOT_TOTAL_MS: '30000' }).totalMs, 20000);
  assert.equal(copilotLimits({ NODE_ENV: 'production' }).totalMs, 30000);
});

test('portfolio rejects PDF before interpreting input or invoking the installed worker', async t => {
  const keys = ['NODE_ENV', 'MONEYMIND_HOSTED_PORTFOLIO', 'MONEYMIND_STATEMENT_PYTHON'];
  const previous = keys.map(key => [key, process.env[key]]);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = 'production';
  process.env.MONEYMIND_HOSTED_PORTFOLIO = '1';
  process.env.MONEYMIND_STATEMENT_PYTHON = '/fixture/python';
  assert.equal(formatInfo().pdfAvailable, false);
  await assert.rejects(extractStatement(1, { format: 'pdf' }), { code: 'PDF_ENGINE_UNAVAILABLE', status: 503 });
  delete process.env.MONEYMIND_HOSTED_PORTFOLIO;
  assert.equal(formatInfo().pdfAvailable, true);
});

test('the schema operator refuses an unapproved target and production migration remains blocked', () => {
  const targets = [
    ['scripts/portfolio-schema.mjs', '--apply-fresh-portfolio', 'localhost'],
    ['scripts/portfolio-schema.mjs', '--apply-fresh-portfolio', 'ep-test-pooler.fixture.neon.tech'],
    ['scripts/migration-release-blocked.js']
  ];
  for (const command of targets) {
    const result = spawnSync(process.execPath, command, { encoding: 'utf8', env });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /procedure stopped|Release migrations are blocked/);
    assert.ok(!result.stderr.includes(url.password));
  }
});
