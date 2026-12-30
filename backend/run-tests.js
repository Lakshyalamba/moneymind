import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const getTestFiles = (dir) => {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);
    if (stat && stat.isDirectory()) {
      results = results.concat(getTestFiles(filePath));
    } else if (file.endsWith('.test.js')) {
      results.push(filePath);
    }
  });
  return results;
};

const testFiles = getTestFiles(path.resolve('src/tests'));
if (testFiles.length === 0) {
  console.log('No test files found.');
  process.exit(1);
}

// Convert absolute paths to relative paths for cleaner output
const relativeTestFiles = testFiles.map(f => path.relative(path.resolve('.'), f));

console.log(`Running ${relativeTestFiles.length} test files:`);
console.log(relativeTestFiles.map(f => `  - ${f}`).join('\n'));

const result = spawnSync(process.execPath, [
  '--test-reporter=tap',
  '--test',
  '--import', './src/tests/fixtures/integrationDatabase.mjs',
  ...relativeTestFiles
], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'test',
    MONEYMIND_SKIP_ENV_FILE: '1',
    DATABASE_URL: process.env.MONEYMIND_TEST_DATABASE_URL || '',
    GEMINI_API_KEY: ''
  }
});

if (result.error) {
  console.error('Could not launch backend tests:', result.error.message);
}
process.exitCode = result.status ?? 1;
