import { PrismaClient } from '@prisma/client';

const configured = process.env.DATABASE_URL;
let datasource;
try {
  if (configured) datasource = new URL(configured);
} catch {
  throw new Error('Invalid database configuration');
}
if (datasource) {
  datasource.searchParams.set('connection_limit', '8');
  datasource.searchParams.set('pool_timeout', '3');
  datasource.searchParams.set('connect_timeout', '3');
}

export const prisma = new PrismaClient({
  ...(datasource && { datasourceUrl: datasource.toString() }),
  transactionOptions: { maxWait: 2000, timeout: 5000 }
});
