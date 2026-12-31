import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { chatWithAI } from '../modules/ai/aiController.js';
import { getFinancialAdvice } from '../modules/ai/aiService.js';
import providerFactory from '../modules/ai/providers/ProviderFactory.js';
import FallbackAIProvider from '../modules/ai/providers/FallbackAIProvider.js';
import { calculateFinancialHealth } from '../modules/analytics/analyticsService.js';
import { fetchBudgetsWithForecast } from '../modules/budgets/budgetsService.js';
import { checkAndGenerateAlerts } from '../modules/notifications/notificationsService.js';
import InAppProvider from '../modules/notifications/providers/InAppProvider.js';
import notificationRegistry from '../modules/notifications/providers/Registry.js';
import { transactionData } from '../modules/transactions/transactionContract.js';
import { confirmLegacyCurrency } from '../modules/transactions/transactionReports.js';
import { getThreePeriods } from '../shared/utils/date.js';

test('the actual fallback explains positive, balanced, negative and empty reported activity', async t => {
  t.mock.method(providerFactory, 'getProvider', () => new FallbackAIProvider());
  const run = (income, expenses, savings) => getFinancialAdvice('Analyze my spending', {
    reporting: { currency: 'INR', complete: true },
    currentMonth: { income, expenses, savings }, budgets: [], goals: [], subscriptions: []
  });
  assert.match(await run('100.00', '40.00', '60.00'), /income exceeded expenses by ₹60\.00/);
  assert.match(await run('100.00', '100.00', '0.00'), /both ₹100\.00.*Net cash flow was ₹0\.00/);
  assert.match(await run('100.00', '140.00', '-40.00'), /expenses exceeded income by ₹40\.00/);
  assert.match(await run('0.00', '0.00', '0.00'), /do not see any financial activity yet/);
});

test('incomplete and mixed-currency advisor context returns a limitation before consulting a provider', async t => {
  const provider = t.mock.method(providerFactory, 'getProvider', () => assert.fail('provider called'));
  const unavailable = otherCurrencyCount =>
    getFinancialAdvice('Analyze my spending', { reporting: { complete: false, otherCurrencyCount } });
  assert.match(await unavailable(0), /incomplete.*unreconciled/i);
  assert.match(await unavailable(1), /cannot combine currencies/);
  assert.equal(provider.mock.callCount(), 0);
});

test('blank provider output uses the actual fallback', async t => {
  t.mock.method(providerFactory, 'getProvider', () => ({ generateResponse: async () => '  ' }));
  const advice = await getFinancialAdvice('Analyze my spending', {
    currentMonth: { income: '1.00', expenses: '1.00', savings: '0.00' },
    budgets: [], goals: [], subscriptions: []
  });
  assert.match(advice, /Net cash flow was ₹0\.00/);
});

test('financial health explanations distinguish positive, zero, negative and absent reported activity', () => {
  const period = { start: '2024-02-01', end: '2024-02-29' };
  const financialDate = new Date(period.start);
  const income = { amount: '100.00', kind: 'income', financialDate };
  const expense = amount => ({ amount, kind: 'expense', financialDate });
  const savings = rows => calculateFinancialHealth(rows, [], rows, [], [], period).components[0];
  assert.equal(savings([income, expense('80.00')]).score, 25);
  assert.match(savings([income, expense('90.00')]).explanation, /Positive net cash flow of ₹10\.00/);
  assert.match(savings([income, expense('100.00')]).explanation, /equal.*₹0\.00/);
  assert.equal(savings([income, expense('100.00')]).score, 0);
  assert.match(savings([income, expense('100.01')]).explanation, /Negative net cash flow.*₹0\.01/);
  assert.match(savings([expense('0.01')]).explanation, /Negative net cash flow.*₹0\.01/);
  assert.match(savings([]).explanation, /No financial activity recorded/);
});

test('budget actuals, alerts and outbox publication agree at the exact INR threshold', {
  skip: !process.env.DATABASE_URL
}, async t => {
  const db = new PrismaClient();
  const owners = [];
  const events = userId => db.outboxEvent.findMany({
    where: { userId }, select: { userId: true, eventType: true }
  });
  const provider = new InAppProvider(db);
  t.mock.method(notificationRegistry, 'dispatch', params => provider.send(params));
  const { current, previous } = getThreePeriods('current-month');
  const makeOwner = async () => {
    const { id } = await db.user.create({
      data: { name: 'Threshold fixture', email: randomUUID() + '@fixture.invalid' }
    });
    owners.push(id);
    return id;
  };
  const category = 'Food';
  const post = (userId, amount, date = current.start, currency = 'INR') =>
    db.transaction.create({ data: { userId, ...transactionData({
      amount, currency, date, type: 'expense', category
    }) } });
  const notices = userId => db.notification.findMany({ where: { userId }, orderBy: { id: 'asc' } });
  try {
    const userId = await makeOwner();
    const otherId = await makeOwner();
    await db.budget.create({ data: { userId, category, limit: '0.30' } });
    await post(otherId, '10.00');
    await post(userId, '2.00', previous.end);

    const historical = await db.transaction.create({ data: {
      userId, legacy: true, type: ' Expense ', date: current.start, category, amount: '0.20'
    } });
    const messages = async () => {
      await checkAndGenerateAlerts(userId);
      await checkAndGenerateAlerts(userId);
      return notices(userId);
    };
    const native = await post(userId, '0.09');
    await assert.rejects(checkAndGenerateAlerts(userId), { code: 'FINANCIAL_REPORT_UNSUPPORTED' });
    assert.deepEqual(await notices(userId), []);
    await confirmLegacyCurrency(db, historical.id, userId, { currency: 'INR' });

    const [below] = await fetchBudgetsWithForecast(userId);
    assert.equal(below.spent, '0.29');
    assert.equal(below.exceeded, false);
    assert.deepEqual((await messages()).map(row => row.type), ['budget_warning']);
    assert.deepEqual(await events(userId), []);

    await db.transaction.update({ where: { id: native.id, userId }, data: { amount: '0.10' } });
    const [equal] = await fetchBudgetsWithForecast(userId);
    assert.equal(equal.spent, '0.30');
    assert.equal(equal.exceeded, false);
    const atLimit = await messages();
    assert.deepEqual(atLimit.map(row => row.type), ['budget_warning', 'budget_warning']);
    assert.match(atLimit[1].title, /Limit Reached/);
    assert.deepEqual(await events(userId), []);

    await post(userId, '0.01');
    const [above] = await fetchBudgetsWithForecast(userId);
    assert.equal(above.spent, '0.31');
    assert.equal(above.exceeded, true);
    assert.deepEqual((await messages()).map(row => row.type), ['budget_warning', 'budget_warning', 'budget_exceeded']);
    assert.deepEqual(await events(userId), [{ userId, eventType: 'budget.exceeded' }]);
    assert.deepEqual(await notices(otherId), []);
  } finally {
    if (owners.length) await db.user.deleteMany({ where: { id: { in: owners } } });
    await db.$disconnect();
  }
});

test('the advisor route offers an explicit limitation for unresolved and other-currency history', {
  skip: !process.env.DATABASE_URL
}, async t => {
  const db = new PrismaClient();
  const provider = t.mock.method(providerFactory, 'getProvider', () => assert.fail('provider called'));
  let userId;
  try {
    ({ id: userId } = await db.user.create({
      data: { name: 'Advisor guard fixture', email: randomUUID() + '@fixture.invalid' }
    }));
    const date = getThreePeriods('current-month').current.start;
    const history = await db.transaction.create({ data: {
      userId, legacy: true, type: 'expense', date, category: 'Fixture', amount: '1.00'
    } });
    const reply = async () => {
      const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
      await chatWithAI({ user: { userId }, body: { message: 'Analyze my spending' } }, res);
      assert.equal(res.code, 409);
      assert.match(res.body.error, /INR-only report is unavailable/);
      return res.body.reporting;
    };
    assert.equal((await reply()).unresolvedCount, 1);
    await confirmLegacyCurrency(db, history.id, userId, { currency: 'USD' });
    assert.equal((await reply()).otherCurrencyCount, 1);
    assert.equal(provider.mock.callCount(), 0);
  } finally {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
