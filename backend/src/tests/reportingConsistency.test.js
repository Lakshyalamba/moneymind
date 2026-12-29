import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Prisma, PrismaClient } from '@prisma/client';
import { aggregateFinancialContext, getFinancialAdvice } from '../modules/ai/aiService.js';
import providerFactory from '../modules/ai/providers/ProviderFactory.js';
import { fetchBudgetsWithForecast } from '../modules/budgets/budgetsService.js';
import { getThreePeriods } from '../shared/utils/date.js';
import { readLegacyINR } from '../shared/finance/legacyReports.js';
import { fetchAnalyticsData, fetchFinancialHealthScore } from '../modules/analytics/analyticsService.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { cashFlow, confirmLegacyCurrency, reportingWhere, summarizeTransactions } from '../modules/transactions/transactionReports.js';

test('confirmed historical INR expenses agree across transaction, dashboard and advisor reports', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  let userId;
  try {
    ({ id: userId } = await db.user.create({
      data: { name: 'Reporting fixture', email: randomUUID() + '@fixture.invalid' }
    }));
    const date = new Date().toISOString().slice(0, 7) + '-01';
    await db.transaction.create({ data: { userId, ...transactionData({
      amount: '100.00', currency: 'INR', type: 'income', date, category: 'Fixture'
    }) } });
    const legacy = await db.transaction.create({ data: {
      userId, legacy: true, amount: '40.00', type: ' Expense ', date, category: 'Fixture'
    } });
    assert.equal((await summarizeTransactions(db, userId, {})).complete, false);
    await assert.rejects(fetchAnalyticsData(userId, {}), { code: 'FINANCIAL_REPORT_UNSUPPORTED' });
    await assert.rejects(aggregateFinancialContext(userId), { code: 'FINANCIAL_REPORT_UNSUPPORTED' });

    const confirmed = await confirmLegacyCurrency(db, legacy.id, userId, { currency: 'INR' });
    assert.deepEqual(await confirmLegacyCurrency(db, legacy.id, userId, { currency: 'INR' }), confirmed);
    const row = await db.transaction.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.equal(row.type, ' Expense ');
    assert.equal(row.kind, 'expense');
    assert.equal(row.date, date);
    assert.equal(row.financialDate.toISOString().slice(0, 10), date);

    const exact = await summarizeTransactions(db, userId, {});
    const { summary, period, reporting, categoryBreakdown, dailyTrend } = await fetchAnalyticsData(userId, {});
    const { currentMonth } = await aggregateFinancialContext(userId);
    assert.equal(exact.complete, true);
    assert.deepEqual(exact.totals, [
      { currency: 'INR', income: '100.00', expenses: '40.00', netCashFlow: '60.00', count: 2 }
    ]);
    const money = value => new Prisma.Decimal(value).toFixed(2);
    assert.deepEqual({
      dashboard: [summary.totalIncome, summary.totalExpense, summary.netCashFlow].map(money),
      advisor: [currentMonth.income, currentMonth.expenses, currentMonth.savings].map(money)
    }, {
      dashboard: ['100.00', '40.00', '60.00'],
      advisor: ['100.00', '40.00', '60.00']
    });
    assert.equal(summary.totalExpense, '40.00');
    assert.equal(currentMonth.expenses, '40.00');
    assert.deepEqual(currentMonth.period, period);
    assert.deepEqual((await summarizeTransactions(db, userId, { from: period.start, to: period.end })).totals, exact.totals);
    assert.equal(summary.netSavings, '60.00');
    assert.equal(reporting.complete, true);
    assert.deepEqual(categoryBreakdown, [{ category: 'Fixture', amount: '40.00', percentage: 100 }]);
    assert.equal(dailyTrend.find(point => point.date === date).amount, 40);
  } finally {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});


test('UTC report periods use real calendar dates and preserve leap-day comparisons', () => {
  const now = new Date('2024-03-01T00:05:00Z');
  assert.deepEqual(getThreePeriods('current-month', undefined, undefined, now), {
    current: { start: '2024-03-01', end: '2024-03-01' },
    previous: { start: '2024-02-01', end: '2024-02-29' },
    prePrevious: { start: '2024-01-01', end: '2024-01-31' }
  });
  assert.deepEqual(getThreePeriods('custom', '2024-02-29', '2024-03-01', now).previous,
    { start: '2024-02-27', end: '2024-02-28' });
  assert.throws(() => getThreePeriods('custom', '2023-02-29', '2023-03-01', now), { code: 'INVALID_REPORT_PERIOD' });
  assert.throws(() => getThreePeriods('custom', '2024-02-29T00:00:00Z', '2024-03-01', now), { code: 'INVALID_REPORT_PERIOD' });
});

test('reporting uses scoped decimal amounts through health, categories, budgets and provider context', {
  skip: !process.env.DATABASE_URL
}, async t => {
  const db = new PrismaClient();
  const owners = [];
  try {
    for (const name of ['reporting owner', 'separate owner']) {
      const user = await db.user.create({ data: { name, email: randomUUID() + '@fixture.invalid' } });
      owners.push(user.id);
    }
    const [userId, otherId] = owners;
    const period = getThreePeriods('current-month').current;
    const date = period.start;
    const record = { userId, date, category: 'constructor', type: 'expense', currency: 'INR' };
    const post = ({ userId: owner, ...data }) => db.transaction.create({
      data: { userId: owner, ...transactionData(data) }
    });
    const history = await db.transaction.create({ data: {
      userId, legacy: true, amount: '0.20', type: ' Income ', date, category: 'Fixture', note: 'Retain original'
    } });
    await confirmLegacyCurrency(db, history.id, userId, { currency: 'INR' });
    await post({ ...record, type: 'income', amount: '0.10' });
    for (const amount of ['0.10', '0.20']) await post({ ...record, amount });
    await post({ ...record, date: getThreePeriods('current-month').previous.end, amount: '7.00' });
    await post({ ...record, userId: otherId, amount: '500.00' });
    const budget = await db.budget.create({ data: { userId, category: 'CONSTRUCTOR', limit: '0.29' } });

    const exact = await summarizeTransactions(db, userId, { from: period.start, to: period.end });
    assert.deepEqual(exact.totals, [
      { currency: 'INR', income: '0.30', expenses: '0.30', netCashFlow: '0.00', count: 4 }
    ]);
    const analytics = await fetchAnalyticsData(userId, {});
    assert.deepEqual(analytics.period, period);
    assert.deepEqual(analytics.summary, {
      totalIncome: '0.30', totalExpense: '0.30', netSavings: '0.00', savingsRate: 0, netCashFlow: '-7.00'
    });
    assert.deepEqual(analytics.categoryBreakdown, [{ category: 'constructor', amount: '0.30', percentage: 100 }]);
    assert.equal(analytics.budgetUtilization[0].spent, '0.30');
    assert.equal(analytics.budgetUtilization[0].exceeded, true);
    const health = await fetchFinancialHealthScore(userId, {});
    assert.equal(health.reporting.complete, true);
    assert.equal(health.components.find(component => component.name === 'Savings Rate').score, 0);
    assert.doesNotMatch(health.components[0].explanation, /No income/);
    const [actual] = await fetchBudgetsWithForecast(userId);
    assert.equal(actual.spent, '0.30');
    assert.equal(actual.remaining, '-0.01');
    assert.equal(actual.exceeded, true);

    const historical = await fetchAnalyticsData(userId, { period: 'previous-month' });
    assert.equal(historical.summary.totalExpense, '7.00');
    assert.equal(historical.budgetUtilization[0].spent, '0.30');
    assert.deepEqual(historical.budgetUtilization[0].period, period);
    assert.equal(health.components.find(component => component.name === 'Expense Stability').status, 'active');
    const extendedHealth = await fetchFinancialHealthScore(userId, { period: 'last-3-months' });
    assert.equal(extendedHealth.components.find(component => component.name === 'Budget Discipline').status, 'unavailable');
    const context = await aggregateFinancialContext(userId);
    assert.deepEqual(context.currentMonth, {
      period, income: '0.30', expenses: '0.30', savings: '0.00', savingsRate: '0.0000'
    });
    assert.equal(context.previousMonth.expenses, '7.00');
    assert.equal(context.budgets[0].spent, '0.30');

    // Ten digits would otherwise be mistaken for a phone number by the text redactor.
    for (let i = 0; i < 11; i++) await post({ ...record, type: 'income', amount: '99999999.99' });
    await post({ ...record, type: 'income', date: getThreePeriods('current-month').prePrevious.end, amount: '1.00' });
    const prior = await fetchFinancialHealthScore(userId, { period: 'previous-month' });
    assert.equal(prior.components.find(component => component.name === 'Expense Stability').status, 'unavailable');
    const buffer = prior.components.find(component => component.name === 'Emergency Buffer');
    assert.equal(buffer.score, 0);
    assert.match(buffer.explanation, /Negative recorded net cash flow/);
    await db.budget.update({ where: { id: budget.id }, data: { category: 'alerts@example.invalid' } });
    const promptContext = await aggregateFinancialContext(userId);
    let captured;
    t.mock.method(providerFactory, 'getProvider', () => ({
      generateResponse: async prompt => {
        captured = JSON.parse(prompt.split("User's Real Financial Summary:\n")[1].split("\n\nUser's Question:")[0]);
        return 'Controlled response';
      }
    }));
    assert.equal(await getFinancialAdvice('Show my totals', promptContext), 'Controlled response');
    assert.equal(captured.currentMonth.income, '1100000000.19');
    assert.equal(captured.budgets[0].category, '[EMAIL]');
    assert.deepEqual(captured.reporting, { currency: 'INR', complete: true, excludedCount: 0 });

    await post({ ...record, currency: 'USD', amount: '1.00' });
    await db.transaction.create({ data: {
      userId, legacy: true, amount: '2.00', date: '2024-02-29T23:00:00-03:00', type: 'expense', category: 'Fixture'
    } });
    const mixed = await summarizeTransactions(db, userId, {});
    assert.equal(mixed.complete, false);
    assert.equal(mixed.excludedCount, 1);
    assert.deepEqual(mixed.totals.map(total => total.currency), ['INR', 'USD']);
    for (const operation of [() => fetchAnalyticsData(userId, {}), () => aggregateFinancialContext(userId),
      () => fetchBudgetsWithForecast(userId), () => fetchFinancialHealthScore(userId, {})]) {
      await assert.rejects(operation, {
        code: 'FINANCIAL_REPORT_UNSUPPORTED',
        reporting: { currency: 'INR', complete: false, excludedCount: 2, unresolvedCount: 1, otherCurrencyCount: 1 }
      });
    }
    assert.equal((await summarizeTransactions(db, otherId, {})).totals[0].expenses, '500.00');
    assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: history.id } })).note, 'Retain original');
  } finally {
    if (owners.length) await db.user.deleteMany({ where: { id: { in: owners } } });
    await db.$disconnect();
  }
});


test('an INR report keeps the guard and report rows in one snapshot during concurrent writes', {
  skip: !process.env.DATABASE_URL
}, async () => {
  const db = new PrismaClient();
  let userId;
  try {
    ({ id: userId } = await db.user.create({
      data: { name: 'Snapshot fixture', email: randomUUID() + '@fixture.invalid' }
    }));
    const period = getThreePeriods('current-month').current;
    const date = period.start;
    const post = (amount, type, currency) => db.transaction.create({ data: {
      userId, ...transactionData({ amount, type, currency, date, category: 'Snapshot' })
    } });
    await post('100.00', 'income', 'INR');

    // The separately scoped writer commits after the first guard read, before the report continues.
    const guardWithConcurrentWrite = write => db.$extends({
      query: { transaction: { async findFirst({ args, query }) {
        const result = await query(args);
        await write();
        return result;
      } } }
    });
    const readRows = tx => tx.transaction.findMany({ where: reportingWhere(userId, period, 'INR') });

    const beforeInsert = await readLegacyINR(guardWithConcurrentWrite(() =>
      post('2.00', 'expense', 'INR')
    ), userId, readRows);
    assert.equal(cashFlow(beforeInsert).expenses.toFixed(2), '0.00');
    assert.equal((await fetchAnalyticsData(userId, {})).summary.totalExpense, '2.00');

    const original = await db.transaction.create({ data: {
      userId, legacy: true, type: ' Expense ', date, amount: '40.00', category: 'Snapshot'
    } });
    await assert.rejects(readLegacyINR(guardWithConcurrentWrite(() =>
      confirmLegacyCurrency(db, original.id, userId, { currency: 'INR' })
    ), userId, readRows), {
      code: 'FINANCIAL_REPORT_UNSUPPORTED',
      reporting: { currency: 'INR', complete: false, excludedCount: 1, unresolvedCount: 1, otherCurrencyCount: 0 }
    });
    assert.equal((await fetchAnalyticsData(userId, {})).summary.totalExpense, '42.00');

    const beforeUSD = await readLegacyINR(guardWithConcurrentWrite(() =>
      post('5.00', 'expense', 'USD')
    ), userId, readRows);
    assert.equal(cashFlow(beforeUSD).expenses.toFixed(2), '42.00');
    await assert.rejects(fetchAnalyticsData(userId, {}), {
      code: 'FINANCIAL_REPORT_UNSUPPORTED',
      reporting: { currency: 'INR', complete: false, excludedCount: 1, unresolvedCount: 0, otherCurrencyCount: 1 }
    });
  } finally {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
