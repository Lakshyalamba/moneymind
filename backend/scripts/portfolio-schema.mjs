import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { hasStrictPortfolioTls, isNeonEndpoint } from '../src/shared/config/hostedPortfolio.js';

const [, , action, expectedHost] = process.argv;
const backend = fileURLToPath(new URL('../', import.meta.url));

function target(value) {
  const url = new URL(value);
  if (action !== '--apply-fresh-portfolio' ||
      !isNeonEndpoint(expectedHost) ||
      expectedHost.split('.')[0].endsWith('-pooler') || url.hostname !== expectedHost ||
      url.protocol !== 'postgresql:' || (url.port && url.port !== '5432') ||
      url.username !== 'release_owner' || !url.password || url.pathname !== '/moneymind_portfolio' || url.hash ||
      !hasStrictPortfolioTls(url)) {
    throw new Error('Target refused');
  }
  return url.toString();
}

async function checkFreshDatabase(datasourceUrl) {
  const db = new PrismaClient({ datasourceUrl });
  try {
    const [identity] = await db.$queryRaw`
      SELECT current_database() = 'moneymind_portfolio' AND current_user = 'release_owner'
        AND session_user = current_user
        AND d.datdba = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        AND current_setting('server_version_num')::integer / 10000 IN (16, 18)
        AND NOT pg_is_in_recovery()
        AND has_schema_privilege('public', 'CREATE')
        AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace)
        AND NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
        AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace = 'public'::regnamespace)
        AND EXISTS (
          SELECT FROM pg_roles runtime
          WHERE rolname = 'app_runtime' AND rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole
            OR rolreplication OR rolbypassrls)
            AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member = runtime.oid)
        ) AS valid
      FROM pg_database d WHERE d.datname = current_database()
    `;
    if (identity?.valid !== true) throw new Error('Database preflight refused');
  } finally {
    await db.$disconnect();
  }
}

try {
  const datasource = target(process.env.MONEYMIND_PORTFOLIO_SCHEMA_URL);
  await checkFreshDatabase(datasource);
  for (const args of [
    ['migrate', 'deploy', '--schema', 'prisma/schema.prisma'],
    ['migrate', 'status', '--schema', 'prisma/schema.prisma'],
    ['migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma',
      '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code']
  ]) {
    const result = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', ...args], {
      cwd: backend,
      env: { PATH: process.env.PATH, DATABASE_URL: datasource, CHECKPOINT_DISABLE: '1' },
      stdio: 'ignore'
    });
    if (result.status !== 0) throw new Error('Prisma step failed');
    console.log('Portfolio schema ' + args[1] + ' passed.');
  }
} catch {
  console.error('Portfolio schema procedure stopped. Verify the approved empty target, TLS, roles and migration status before proceeding.');
  process.exitCode = 1;
}
