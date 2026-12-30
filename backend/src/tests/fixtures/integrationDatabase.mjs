import { basename } from 'node:path';

const routes = JSON.parse(process.env.MONEYMIND_TEST_DATABASES ?? '{}');
const fixture = basename(process.argv[1] ?? '');
if (Object.hasOwn(routes, fixture)) process.env.DATABASE_URL = routes[fixture];
