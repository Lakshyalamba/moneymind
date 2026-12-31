import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import bcrypt from 'bcryptjs';
import { prisma } from '../../src/shared/database/client.js';
import { createAccount, postTransaction } from '../../src/modules/ledger/postingService.js';
import { createSchedule } from '../../src/modules/recurrence/scheduleService.js';
import { transactionData } from '../../src/modules/transactions/transactionContract.js';
import { formatDate, shiftDays } from '../../src/shared/utils/date.js';

const accessFile = process.argv[2];
const socket = new URL(process.env.DATABASE_URL).searchParams.get('host');
if (process.env.NODE_ENV !== 'development' || basename(accessFile) !== 'access.json' ||
    socket !== join(dirname(accessFile), 'socket') || !/^mm-portfolio-/.test(basename(dirname(accessFile)))) {
  throw new Error('Demo fixtures require the new private portfolio cluster');
}
const { email, password } = JSON.parse(await readFile(accessFile, 'utf8'));
const today = new Date();
const day = offset => formatDate(shiftDays(today, offset));
const categories = ['Food & Dining', 'Shopping', 'Transport', 'Utilities', 'Groceries'];

try {
  const [identity] = await prisma.$queryRaw`SELECT current_database() AS database, current_user AS role`;
  if (identity.database !== 'portfolio' || identity.role !== 'app_runtime' || await prisma.user.count() !== 0) {
    throw new Error('Demo fixtures require an empty portfolio database and its restricted runtime role');
  }

  const owner = await prisma.user.create({ data: {
    name: 'Avery Morgan', email, password: await bcrypt.hash(password, 12)
  } });
  const open = (name, type, openingBalance) => createAccount(owner.id, {
    name, type, currency: 'INR', openingBalance, openingDate: day(-132)
  }, randomUUID(), prisma);
  const checking = await open('Daily spending', 'CHECKING', '32000.00');
  await open('Emergency savings', 'SAVINGS', '25000.00');

  for (let offset = 86; offset >= 1; offset--) {
    const income = offset % 11 === 0;
    const data = transactionData({
      date: day(-offset), currency: 'INR', type: income ? 'income' : 'expense',
      amount: income ? '12650.00' : (220 + offset % 13 * 91).toFixed(2),
      category: income ? 'Salary' : categories[offset % categories.length]
    });
    await postTransaction(prisma, owner.id, checking.id, randomUUID(), randomUUID(), data);
  }

  for (const [name, category, amount, offset, subscription] of [
    ['Apartment rent', 'Housing', '13250.00', 4, false],
    ['Home internet', 'Utilities', '1199.00', 9, true],
    ['Mobile plan', 'Utilities', '399.00', -2, true]
  ]) {
    await createSchedule(owner.id, {
      name, category, amount, currency: 'INR', kind: 'expense', frequency: 'MONTHLY',
      accountId: checking.id, startDate: day(offset), subscription
    }, randomUUID(), prisma);
  }

  await prisma.budget.createMany({ data: [
    { userId: owner.id, category: 'Food & Dining', limit: '6500.00' },
    { userId: owner.id, category: 'Transport', limit: '3200.00' }
  ] });
  await prisma.goal.createMany({ data: [
    { userId: owner.id, title: 'Emergency fund', targetAmount: '75000.00', currentAmount: '25000.00', deadline: day(165) },
    { userId: owner.id, title: 'Travel reserve', targetAmount: '28000.00', currentAmount: '10750.00', deadline: day(85) }
  ] });
} finally {
  await prisma.$disconnect();
}
