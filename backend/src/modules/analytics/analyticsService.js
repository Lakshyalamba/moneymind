import { completeINRReport, readLegacyINR } from '../../shared/finance/legacyReports.js';
import { PrismaClient } from '@prisma/client';
import { getThreePeriods, formatDate, monthStart, monthToDate, shiftDays } from '../../shared/utils/date.js';
import { compare, percentage, serializeAmount, sum } from '../../shared/finance/money.js';
import { budgetActual, budgetCategory, cashFlow, expenseTotals, reportingFields, reportingWhere } from '../transactions/transactionReports.js';

const prisma = new PrismaClient();

export const calculateFinancialHealth = (current, previous, allTime, budgets, goals, period) => {
  const { income: curIncome, expenses: curExpense, netCashFlow: savings } = cashFlow(current);
  const { expenses: prevExpense } = cashFlow(previous);

  const components = [];

  // 1. Savings Rate (25 pts)
  const savingsRate = Number(percentage(savings, curIncome) ?? 0);
  let savingsRateScore = 0;
  let savingsRateExplanation = '';
  if (current.length === 0) {
    savingsRateExplanation = 'No financial activity recorded in this period.';
  } else if (savings.isNegative()) {
    savingsRateExplanation = `Negative net cash flow. Recorded expenses exceeded income by ₹${serializeAmount(savings.abs(), 'INR')}.`;
  } else if (savings.isZero()) {
    savingsRateExplanation = 'Recorded income and expenses were equal. Net cash flow was ₹0.00.';
  } else if (savingsRate >= 20) {
    savingsRateScore = 25;
    savingsRateExplanation = `Excellent savings rate of ${savingsRate.toFixed(0)}% (target is 20%+).`;
  } else {
    savingsRateScore = parseFloat(((savingsRate / 20) * 25).toFixed(1));
    savingsRateExplanation = `Positive net cash flow of ₹${serializeAmount(savings, 'INR')}. The recorded savings rate is ${savingsRate.toFixed(1)}%.`;
  }

  components.push({
    name: 'Savings Rate',
    score: savingsRateScore,
    maxScore: 25,
    explanation: savingsRateExplanation,
    status: 'active'
  });

  // 2. Budget Discipline (25 pts)
  let budgetScore = 0;
  let budgetExplanation = '';
  let budgetStatus = 'active';

  if (budgets.length === 0) {
    budgetStatus = 'unavailable';
    budgetExplanation = 'Configure category budgets to track discipline scoring.';
  } else if (!period.start.endsWith('-01') || period.start.slice(0, 7) !== period.end.slice(0, 7)) {
    budgetStatus = 'unavailable';
    budgetExplanation = 'Budget discipline compares spending from the start of one calendar month to monthly limits.';
  } else {
    let totalBudgetScore = 0;
    const spending = expenseTotals(current, budgetCategory);
    budgets.forEach(budget => {
      const spent = spending.get(budgetCategory(budget));
      const overLimit = budget.limit.gt(0) && spent?.gt(budget.limit);
      totalBudgetScore += overLimit ? Math.max(0, 2 - spent.div(budget.limit).toNumber()) : 1;
    });

    const avgScore = totalBudgetScore / budgets.length;
    budgetScore = parseFloat((avgScore * 25).toFixed(1));
    budgetExplanation = `Tracking ${budgets.length} category budgets. Average limit adherence is ${(avgScore * 100).toFixed(0)}%.`;
  }

  components.push({
    name: 'Budget Discipline',
    score: budgetScore,
    maxScore: 25,
    explanation: budgetExplanation,
    status: budgetStatus
  });

  // 3. Expense Stability (20 pts)
  let stabilityScore = 0;
  let stabilityExplanation = '';
  let stabilityStatus = 'active';

  if (previous.length === 0) {
    stabilityStatus = 'unavailable';
    stabilityExplanation = 'Stability score requires transaction history from the previous period.';
  } else if (prevExpense.isZero() && curExpense.gt(0)) {
    stabilityStatus = 'unavailable';
    stabilityExplanation = 'The previous period had no expenses to use as a baseline.';
  } else {
    const expenseIncrease = Number(percentage(curExpense.minus(prevExpense), prevExpense) ?? 0);

    if (curExpense.lte(prevExpense)) {
      stabilityScore = 20;
      stabilityExplanation = `Expenses remained stable or decreased MoM (reduced by ${Math.abs(expenseIncrease).toFixed(0)}%).`;
    } else if (expenseIncrease <= 10) {
      stabilityScore = 15;
      stabilityExplanation = `Minor expense increase of ${expenseIncrease.toFixed(0)}% compared to last period.`;
    } else if (expenseIncrease <= 30) {
      stabilityScore = 10;
      stabilityExplanation = `Moderate expense increase of ${expenseIncrease.toFixed(0)}% MoM. Control discretionary spending.`;
    } else if (expenseIncrease <= 50) {
      stabilityScore = 5;
      stabilityExplanation = `High expense spike of ${expenseIncrease.toFixed(0)}% MoM. Review recent purchases.`;
    } else {
      stabilityScore = 0;
      stabilityExplanation = `Expenses increased by over 50% (${expenseIncrease.toFixed(0)}%) MoM. Immediate review recommended.`;
    }
  }

  components.push({
    name: 'Expense Stability',
    score: stabilityScore,
    maxScore: 20,
    explanation: stabilityExplanation,
    status: stabilityStatus
  });

  // 4. Goal Progress (15 pts)
  let goalScore = 0;
  let goalExplanation = '';
  let goalStatus = 'active';

  if (goals.length === 0) {
    goalStatus = 'unavailable';
    goalExplanation = 'Configure active savings goals to evaluate goal progress score.';
  } else {
    let totalGoalProgress = 0;
    goals.forEach(g => {
      const progress = g.targetAmount.gt(0) ? Math.min(1, g.currentAmount.div(g.targetAmount).toNumber()) : 0;
      totalGoalProgress += progress;
    });

    const avgGoalProgress = totalGoalProgress / goals.length;
    goalScore = parseFloat((avgGoalProgress * 15).toFixed(1));
    goalExplanation = `Monitoring ${goals.length} active savings goals. Average progress is ${(avgGoalProgress * 100).toFixed(0)}%.`;
  }

  components.push({
    name: 'Goal Progress',
    score: goalScore,
    maxScore: 15,
    explanation: goalExplanation,
    status: goalStatus
  });

  // 5. Emergency Buffer (15 pts)
  const { netCashFlow } = cashFlow(allTime);
  const expenseMonths = expenseTotals(allTime, row => formatDate(row.financialDate).slice(0, 7));
  if (expenseMonths.size > 0) {
    const bufferMonths = netCashFlow.times(expenseMonths.size).div(sum([...expenseMonths.values()])).toNumber();

    let bufferScore = 0;
    let bufferExplanation = '';
    if (bufferMonths >= 3) {
      bufferScore = 15;
      bufferExplanation = `Net savings cover ${bufferMonths.toFixed(1)} months of average expenses (Target is 3+ months).`;
    } else if (bufferMonths > 0) {
      bufferScore = parseFloat(((bufferMonths / 3) * 15).toFixed(1));
      bufferExplanation = `Savings cover only ${bufferMonths.toFixed(1)} months of expenses. Target is 3+ months.`;
    } else {
      bufferScore = 0;
      bufferExplanation = netCashFlow.isZero()
        ? 'Recorded net cash flow was zero. Emergency savings buffer is unavailable.'
        : 'Negative recorded net cash flow. Emergency savings buffer is unavailable.';
    }

    components.push({
      name: 'Emergency Buffer',
      score: bufferScore,
      maxScore: 15,
      explanation: bufferExplanation,
      status: 'active'
    });
  } else {
    components.push({
      name: 'Emergency Buffer',
      score: 15,
      maxScore: 15,
      explanation: 'No historical expenses recorded yet. Buffer score is at maximum.',
      status: 'active'
    });
  }

  // Calculate normalized overall score
  const activeComponents = components.filter(c => c.status === 'active');
  const sumScores = activeComponents.reduce((sum, c) => sum + c.score, 0);
  const sumMaxScores = activeComponents.reduce((sum, c) => sum + c.maxScore, 0);

  const rawScore = sumMaxScores > 0 ? (sumScores / sumMaxScores) * 100 : 0;
  const score = Math.round(rawScore);

  return {
    score,
    components
  };
};

function readAnalyticsData(userId, periods) {
  return readLegacyINR(prisma, userId, db => Promise.all([
    ...periods.map(period => db.transaction.findMany({
      where: reportingWhere(userId, period, 'INR'), select: { ...reportingFields, recurringOccurrence: { select: { scheduleId: true } } }
    })),
    db.goal.findMany({ where: { userId } }),
    db.budget.findMany({ where: { userId } })
  ]));
}

const amountString = amount => serializeAmount(amount, 'INR');
const percentNumber = (part, whole) => Number(percentage(part, whole) ?? 0);
const change = (current, previous) => previous.isZero() ? null :
  percentNumber(current.minus(previous), previous.abs());

export const fetchAnalyticsData = async (userId, queryParams) => {
  const { period = 'current-month', startDate, endDate } = queryParams;
  const today = new Date();
  const periods = getThreePeriods(period, startDate, endDate, today);
  const [current, previous, allTime, goals, budgets] = await readAnalyticsData(
    userId, [periods.current, periods.previous, undefined]
  );
  const selected = cashFlow(current);
  const prior = cashFlow(previous);
  const { netCashFlow } = cashFlow(allTime);
  const { start, end } = periods.current;
  const savingsRate = percentNumber(selected.netCashFlow, selected.income);
  const incomeChange = change(selected.income, prior.income);
  const expenseChange = change(selected.expenses, prior.expenses);
  const savingsChange = change(selected.netCashFlow, prior.netCashFlow);

  const byCategory = expenseTotals(current, row => row.category);
  const categoryBreakdown = [...byCategory].sort(([, a], [, b]) => compare(b, a))
    .map(([category, amount]) => ({
      category, amount: amountString(amount), percentage: percentNumber(amount, selected.expenses)
    }));
  const topCategories = categoryBreakdown.slice(0, 5);

  // Numeric series are projections for charts. Sum each bucket in Decimal first.
  const byDay = expenseTotals(current, row => formatDate(row.financialDate));
  const dailyTrend = [];
  const lastDay = new Date(end);
  for (let day = new Date(start); day <= lastDay; day = shiftDays(day, 1)) {
    const date = formatDate(day);
    dailyTrend.push({ date, amount: Number(byDay.get(date) ?? 0) });
  }
  const monthlyTrend = [];
  const byMonth = Map.groupBy(
    allTime.filter(row => row.financialDate <= today),
    row => formatDate(row.financialDate).slice(0, 7)
  );
  for (let offset = -5; offset <= 0; offset++) {
    const first = monthStart(today, offset);
    const yearMonth = formatDate(first).slice(0, 7);
    const totals = cashFlow(byMonth.get(yearMonth) ?? []);
    monthlyTrend.push({
      yearMonth,
      month: first.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
      income: totals.income.toNumber(),
      expense: totals.expenses.toNumber(),
      savings: totals.netCashFlow.toNumber()
    });
  }

  const expenses = current.filter(row => row.kind === 'expense');
  const fixed = row => ['housing', 'utilities'].includes(budgetCategory(row));
  const periodicNotes = /subscription|monthly|recurring/;
  const fixedExpenses = sum(expenses.filter(fixed).map(row => row.amount));
  const recurringExpenses = sum(expenses.filter(row => row.recurringOccurrence || fixed(row) || periodicNotes.test((row.note ?? '').toLowerCase()))
    .map(row => row.amount));
  const first = new Date(start);
  const last = new Date(end);
  const months = (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth() + 1;

  const budgetPeriod = monthToDate(today);
  const budgetRows = allTime.filter(row => {
    const date = formatDate(row.financialDate);
    return date >= budgetPeriod.start && date <= budgetPeriod.end;
  });
  const spending = expenseTotals(budgetRows, budgetCategory);
  const budgetUtilization = budgets.map(budget => {
    const actual = budgetActual(budget, spending);
    return { id: budget.id, category: budget.category, ...actual, period: budgetPeriod,
      percentage: actual.percentageUsed };
  });
  const goalProgress = goals.map(goal => ({
    id: goal.id,
    title: goal.title,
    targetAmount: amountString(goal.targetAmount),
    currentAmount: amountString(goal.currentAmount),
    percentage: goal.targetAmount.gt(0) ? percentNumber(goal.currentAmount, goal.targetAmount) : 0,
    deadline: goal.deadline
  }));

  const insights = [];
  if (savingsRate > 20) {
    insights.push(`Your savings rate is ${savingsRate.toFixed(1)}% this period, which is higher than the recommended 20% budget benchmark.`);
  } else if (savingsRate > 0) {
    insights.push(`Your savings rate is ${savingsRate.toFixed(1)}% this period. Consider reducing variable expenses to reach the recommended 20% benchmark.`);
  } else if (selected.netCashFlow.lt(0)) {
    insights.push('You spent more than you earned this period. Review your top spending categories to identify areas to cut back.');
  }

  if (topCategories.length > 0) {
    insights.push(`Your highest expense category is ${topCategories[0].category}, accounting for ${topCategories[0].percentage.toFixed(1)}% of your total spending.`);
  }

  const highUtilizedBudget = budgetUtilization.find(budget => budget.percentage > 90);
  if (highUtilizedBudget) {
    insights.push(`Warning: You have utilized ${highUtilizedBudget.percentage.toFixed(0)}% of your month-to-date budget for ${highUtilizedBudget.category}.`);
  }

  if (expenseChange !== null && expenseChange > 10) {
    insights.push(`Your expenses increased by ${expenseChange.toFixed(1)}% compared to the previous period.`);
  } else if (expenseChange !== null && expenseChange < -10) {
    insights.push(`Great job! Your spending decreased by ${Math.abs(expenseChange).toFixed(1)}% compared to the previous period.`);
  }

  return {
    reporting: completeINRReport,
    period: periods.current,
    summary: {
      totalIncome: amountString(selected.income),
      totalExpense: amountString(selected.expenses),
      netSavings: amountString(selected.netCashFlow),
      savingsRate,
      netCashFlow: amountString(netCashFlow)
    },
    comparison: { incomeChange, expenseChange, savingsChange },
    categoryBreakdown, topCategories, dailyTrend, monthlyTrend,
    averages: {
      averageDailySpending: selected.expenses.div(dailyTrend.length).toFixed(2),
      averageMonthlySpending: selected.expenses.div(months).toFixed(2)
    },
    breakdowns: {
      fixedExpenses: amountString(fixedExpenses),
      variableExpenses: amountString(selected.expenses.minus(fixedExpenses)),
      recurringExpenses: amountString(recurringExpenses),
      oneTimeExpenses: amountString(selected.expenses.minus(recurringExpenses))
    },
    budgetUtilization, goalProgress, insights
  };
};

export const fetchFinancialHealthScore = async (userId, queryParams) => {
  const { period = 'current-month', startDate, endDate } = queryParams;
  const periods = getThreePeriods(period, startDate, endDate);

  const [current, previous, prePrevious, allTime, goals, budgets] = await readAnalyticsData(
    userId, [periods.current, periods.previous, periods.prePrevious, undefined]
  );
  const through = end => allTime.filter(row => formatDate(row.financialDate) <= end);
  const currentResult = calculateFinancialHealth(current, previous, through(periods.current.end), budgets, goals, periods.current);
  const previousResult = calculateFinancialHealth(previous, prePrevious, through(periods.previous.end), budgets, goals, periods.previous);

  const currentScore = currentResult.score;
  const previousScore = previousResult.score;
  const scoreChange = previousScore !== null ? currentScore - previousScore : null;

  let grade = 'Fair';
  if (currentScore >= 85) grade = 'Excellent';
  else if (currentScore >= 70) grade = 'Good';
  else if (currentScore >= 50) grade = 'Fair';
  else grade = 'Needs Attention';

  const recommendations = [];
  const savingsComp = currentResult.components.find(c => c.name === 'Savings Rate');
  const budgetComp = currentResult.components.find(c => c.name === 'Budget Discipline');
  const stabilityComp = currentResult.components.find(c => c.name === 'Expense Stability');
  const goalComp = currentResult.components.find(c => c.name === 'Goal Progress');
  const bufferComp = currentResult.components.find(c => c.name === 'Emergency Buffer');

  if (savingsComp && savingsComp.score < 15) {
    recommendations.push('Consider cutting down on dining out or entertainment variable expenses to boost your monthly savings rate.');
  }
  if (budgetComp && budgetComp.status === 'active' && budgetComp.score < 20) {
    recommendations.push('You exceeded some category budgets. Review your category limits and set alerts to control overspending.');
  }
  if (stabilityComp && stabilityComp.status === 'active' && stabilityComp.score < 15) {
    recommendations.push('Your spending rose significantly this period. Focus on stabilizing discretionary purchases.');
  }
  if (goalComp && goalComp.status === 'active' && goalComp.score < 10) {
    recommendations.push('Track your progress towards savings goals and allocate a portion of your income directly to them on payday.');
  }
  if (bufferComp && bufferComp.score < 10) {
    recommendations.push('Create an Emergency Fund goal and aim to save at least 3 months of basic living expenses for financial safety.');
  }

  if (recommendations.length === 0 && currentScore >= 85) {
    recommendations.push('Great job! Keep up the healthy habits by maintaining your budget discipline and savings buffer.');
  }

  return {
    reporting: completeINRReport,
    period: periods.current,
    score: currentScore,
    previousScore,
    change: scoreChange,
    grade,
    components: currentResult.components,
    recommendations
  };
};

export const fetchAnomalies = async (userId) => {
  const anomalies = await readLegacyINR(prisma, userId, db => db.transaction.findMany({
    where: { ...reportingWhere(userId, undefined, 'INR'), kind: 'expense', isAnomaly: true, legacy: false },
    orderBy: { financialDate: 'desc' }
  }));
  return anomalies.map(t => ({
    ...t,
    date: formatDate(t.financialDate),
    amount: amountString(t.amount)
  }));
};
