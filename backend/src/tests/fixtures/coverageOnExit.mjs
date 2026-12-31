import { takeCoverage } from 'node:v8';

if (process.env.NODE_V8_COVERAGE) {
  process.once('SIGTERM', () => {
    takeCoverage();
    process.exit(0);
  });
}
