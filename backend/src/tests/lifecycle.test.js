import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const backend = new URL('../../', import.meta.url);
const packageJson = JSON.parse(readFileSync(new URL('package.json', backend), 'utf8'));
const prismaScript = new URL('scripts/prisma-offline.js', backend);

test('application lifecycle entry points are separated from schema operations and seeding', () => {
    assert.equal(packageJson.scripts.build, 'npm run prisma:generate');
    assert.equal(packageJson.scripts.start, 'node src/bootstrap.js');
    assert.equal(packageJson.scripts['prisma:generate'], 'node scripts/prisma-offline.js generate');
    assert.equal(packageJson.scripts['db:migrate:deploy'], 'node scripts/migration-release-blocked.js');
    assert.equal(packageJson.scripts.postinstall, undefined);
    assert.equal(packageJson.prisma?.seed, undefined);
});

test('release migration refuses before opening a datasource, even with an explicit URL', () => {
    const result = spawnSync(process.execPath, ['scripts/migration-release-blocked.js'], {
        cwd: backend,
        env: { NODE_ENV: 'production', DATABASE_URL: 'postgresql://unused:unused@example.invalid/db' },
        encoding: 'utf8'
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Release migrations are blocked/);
    assert.doesNotMatch(result.stderr, /postgresql:/);
});

test('offline Prisma launcher rejects schema mutation before reaching Prisma', () => {
    for (const args of [['db', 'push'], ['migrate', 'deploy'], ['generate', '--watch']]) {
        const result = spawnSync(process.execPath, [fileURLToPath(prismaScript), ...args], {
            encoding: 'utf8',
            env: {}
        });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /only supports Prisma client generation and schema validation/);
    }
});

const safeSeedEnv = {
    NODE_ENV: 'development',
    MONEYMIND_ALLOW_DEMO_SEED: '1',
    MONEYMIND_DEMO_DATABASE_URL: 'postgresql://moneymind_demo:synthetic@127.0.0.1:1/moneymind_demo',
    MONEYMIND_DEMO_PASSWORD: 'synthetic-example-password'
};

test('demo seed entry point refuses unauthorized contexts and targets before querying', async t => {
    const cases = [
        ['production', { NODE_ENV: 'production' }, /local development or test/],
        ['CI', { CI: 'true' }, /outside CI/],
        ['unspecified environment', { NODE_ENV: '' }, /local development or test/],
        ['no opt-in', { MONEYMIND_ALLOW_DEMO_SEED: '' }, /explicit authorization/],
        ['ordinary runtime URL only', { MONEYMIND_DEMO_DATABASE_URL: '', DATABASE_URL: safeSeedEnv.MONEYMIND_DEMO_DATABASE_URL }, /dedicated demo database URL/],
        ['remote destination', { MONEYMIND_DEMO_DATABASE_URL: safeSeedEnv.MONEYMIND_DEMO_DATABASE_URL.replace('127.0.0.1', 'example.invalid') }, /dedicated loopback/],
        ['unexpected role', { MONEYMIND_DEMO_DATABASE_URL: safeSeedEnv.MONEYMIND_DEMO_DATABASE_URL.replace('moneymind_demo:', 'postgres:') }, /dedicated loopback/],
        ['connection override', { MONEYMIND_DEMO_DATABASE_URL: safeSeedEnv.MONEYMIND_DEMO_DATABASE_URL + '?host=other' }, /dedicated loopback/]
    ];

    for (const [name, overrides, expectedError] of cases) {
        await t.test(name, () => {
            const result = spawnSync(process.execPath, ['prisma/seed.js'], {
                cwd: new URL('.', backend),
                encoding: 'utf8',
                env: { ...safeSeedEnv, ...overrides },
                timeout: 5000
            });
            assert.equal(result.status, 1);
            assert.match(result.stderr, expectedError);
            assert.doesNotMatch(result.stderr, /postgresql:|synthetic/);
        });
    }
});

test('environment loading preserves precedence and can be disabled before reading dotenv', t => {
    const temp = mkdtempSync(join(tmpdir(), 'moneymind-env-'));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    mkdirSync(join(temp, 'src'));
    writeFileSync(join(temp, 'package.json'), '{"type":"module"}');
    writeFileSync(join(temp, 'src', 'loadEnv.js'), readFileSync(new URL('src/loadEnv.js', backend)));
    writeFileSync(join(temp, '.env'), 'DATABASE_URL=synthetic-file-value\nLOCAL_ONLY=yes\n');

    function load(env) {
        const result = spawnSync(process.execPath, ['--input-type=module', '-e',
            "import './src/loadEnv.js'; console.log(JSON.stringify([process.env.DATABASE_URL, process.env.LOCAL_ONLY]));"
        ], { cwd: temp, env, encoding: 'utf8' });
        assert.equal(result.status, 0, result.stderr);
        return JSON.parse(result.stdout);
    }

    assert.deepEqual(load({}), ['synthetic-file-value', 'yes']);
    assert.deepEqual(load({ DATABASE_URL: 'explicit-value' }), ['explicit-value', 'yes']);
    assert.deepEqual(load({ DATABASE_URL: '' }), ['', 'yes']);
    assert.deepEqual(load({ MONEYMIND_SKIP_ENV_FILE: '1' }), [null, null]);
    assert.deepEqual(load({ NODE_ENV: 'test' }), [null, null]);
});
