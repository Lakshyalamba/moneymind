import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const command = process.argv[2];
if (!['generate', 'validate'].includes(command) || process.argv.length !== 3) {
    console.error('This command only supports Prisma client generation and schema validation.');
    process.exit(1);
}

const require = createRequire(import.meta.url);
const result = spawnSync(process.execPath, [require.resolve('prisma'), command], {
    stdio: 'inherit',
    env: {
        ...process.env,
        // Prisma loads dotenv itself. An explicit value takes precedence over file values.
        DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
        PRISMA_GENERATE_SKIP_AUTOINSTALL: 'true'
    }
});

if (result.error) {
    console.error('Could not launch Prisma:', result.error.message);
}
process.exitCode = result.status ?? 1;
