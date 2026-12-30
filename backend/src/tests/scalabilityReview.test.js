import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { exportTransactionsData } from '../modules/transactions/transactionsService.js';

test('export accepts its documented maximum and reports an explicit range error above it', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  let userId;
  try {
    ({ id: userId } = await db.user.create({
      data: { name: 'Synthetic export fixture', email: randomUUID() + '@fixture.invalid' }
    }));
    await db.$executeRaw`
      INSERT INTO "Transaction" ("userId", amount, type, category, date, "updatedAt", currency, kind, "financialDate")
      SELECT ${userId}, 0.01, 'expense', 'Synthetic export', '2024-02-28', statement_timestamp(),
        'INR', 'expense', DATE '2024-02-28' FROM generate_series(1, 10000)
    `;
    const output = JSON.parse(await exportTransactionsData(userId, 'json', { from: '2024-02-28', to: '2024-02-28' }));
    assert.equal(output.length, 10000);
    assert.ok(output.every(row => row.date === '2024-02-28' && row.amount === '0.01' && row.currency === 'INR'));
    await db.transaction.create({ data: {
      userId, amount: '0.01', date: '2024-02-29', financialDate: new Date('2024-02-29'),
      type: 'expense', kind: 'expense', category: 'Synthetic export', currency: 'INR'
    } });
    await assert.rejects(exportTransactionsData(userId, 'json'), { code: 'EXPORT_RANGE_REQUIRED', status: 422 });
  } finally {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});

test('bounded dashboard details preserve the exact sum of every category and exclude unresolved rows', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  const owners = [];
  try {
    for (let i = 0; i < 2; i++) owners.push((await db.user.create({
      data: { name: 'Synthetic decimal fixture', email: randomUUID() + '@fixture.invalid' }
    })).id);
    const [userId, other] = owners;
    const date = new Date().toISOString().slice(0, 7) + '-01';
    const { transactionData } = await import('../modules/transactions/transactionContract.js');
    const { confirmLegacyCurrency, summarizeTransactions } = await import('../modules/transactions/transactionReports.js');
    const { fetchAnalyticsData, fetchFinancialHealthScore } = await import('../modules/analytics/analyticsService.js');
    const { fetchBudgetsWithForecast } = await import('../modules/budgets/budgetsService.js');
    const { aggregateFinancialContext } = await import('../modules/ai/aiService.js');
    const row = (amount, type, currency, category) => transactionData({ amount, type, currency, date, category });

    const uncategorized = await db.transaction.create({ data: {
      userId, legacy: true, type: ' Expense ', date, amount: '10.00', category: 'Case Budget'
    } });
    await db.transaction.createMany({ data: [
      { userId, ...row('100.00', 'income', 'INR', 'Income') },
      { userId: other, ...row('200.00', 'expense', 'USD', 'Foreign owner') },
      ...Array.from({ length: 30 }, (_, index) => ({
        userId, ...row('1.00', 'expense', 'INR', 'Detail ' + index)
      }))
    ] });
    await db.budget.create({ data: { userId, category: 'case budget', limit: '10.00' } });
    const unresolved = await summarizeTransactions(db, userId, {});
    assert.equal(unresolved.excludedCount, 1);
    assert.equal(unresolved.totals[0].expenses, '30.00');
    await assert.rejects(fetchAnalyticsData(userId, {}), { code: 'FINANCIAL_REPORT_UNSUPPORTED' });
    await confirmLegacyCurrency(db, uncategorized.id, userId, { currency: 'INR' });

    const [dashboard, health, [budget], advisor] = await Promise.all([
      fetchAnalyticsData(userId, {}), fetchFinancialHealthScore(userId, {}),
      fetchBudgetsWithForecast(userId), aggregateFinancialContext(userId)
    ]);
    // Independently calculated from 10,000 cents income, 1,000 legacy cents and thirty 100-cent expenses.
    assert.deepEqual([dashboard.summary.totalIncome, dashboard.summary.totalExpense, dashboard.summary.netSavings],
      ['100.00', '40.00', '60.00']);
    assert.equal(dashboard.categoryBreakdown.length, 25);
    assert.equal(dashboard.detailLimits.categoriesTruncated, true);
    assert.equal(dashboard.monthlyTrend.at(-1).expense, 40);
    assert.equal(health.components.find(component => component.name === 'Budget Discipline').score, 25);
    assert.deepEqual([budget.spent, budget.remaining, budget.exceeded], ['10.00', '0.00', false]);
    assert.deepEqual([advisor.currentMonth.income, advisor.currentMonth.expenses, advisor.currentMonth.savings],
      ['100.00', '40.00', '60.00']);
  } finally {
    if (owners.length) await db.user.deleteMany({ where: { id: { in: owners } } });
    await db.$disconnect();
  }
});
