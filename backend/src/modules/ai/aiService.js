import { reportCash, reportExpensesByCategory } from '../transactions/reportingQueries.js';
import { prisma } from '../../shared/database/client.js';
import { completeINRReport, readLegacyINR } from '../../shared/finance/legacyReports.js';
import aiProviderFactory from './providers/ProviderFactory.js';
import FallbackAIProvider, { buildLocalFinancialAdvice } from './providers/FallbackAIProvider.js';
import { percentage, serializeAmount } from '../../shared/finance/money.js';
import { getThreePeriods } from '../../shared/utils/date.js';
import { budgetActual } from '../transactions/transactionReports.js';


/**
 * Strips PII (emails, phone numbers) from text strings.
 */
export function sanitizePII(text) {
  if (typeof text !== 'string') return text;
  
  // Strip emails
  let clean = text.replace(/(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[EMAIL]');
  // Strip standard phone numbers (6-15 digits with optional symbols)
  clean = clean.replace(/(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4,}/g, '[PHONE]');
  
  return clean;
}

// Sanitize user-authored labels only. Decimal strings and calendar periods come from validated data.
function sanitizeFinancialContext(context) {
  return {
    ...context,
    budgets: context.budgets.map(row => ({ ...row, category: sanitizePII(row.category) })),
    goals: context.goals.map(row => ({ ...row, title: sanitizePII(row.title), deadline: sanitizePII(row.deadline) })),
    recurringTransactions: context.recurringTransactions?.map(row => ({
      ...row, name: sanitizePII(row.name), frequency: sanitizePII(row.frequency), nextOccurrence: sanitizePII(row.nextOccurrence)
    })),
    subscriptions: context.subscriptions.map(row => ({
      ...row, name: sanitizePII(row.name), provider: sanitizePII(row.provider),
      frequency: sanitizePII(row.frequency), nextOccurrence: sanitizePII(row.nextOccurrence)
    }))
  };
}

export { buildLocalFinancialAdvice };

export async function getFinancialAdvice(userMessage, financialContext) {
  if (financialContext.reporting?.complete === false) {
    return buildLocalFinancialAdvice(userMessage, financialContext);
  }
  // 1. Sanitize user data to remove PII
  const cleanMessage = sanitizePII(userMessage);
  const cleanContext = sanitizeFinancialContext(financialContext);

  // 2. Load the active AI Provider from the factory
  const provider = aiProviderFactory.getProvider();

  // 3. Fallback check
  if (provider instanceof FallbackAIProvider) {
    return buildLocalFinancialAdvice(cleanMessage, cleanContext);
  }

  try {
    const prompt = `You are a helpful, professional, and knowledgeable AI personal finance advisor for the MoneyMind platform.
You have secure access to the user's real, aggregated financial summary.

User's Real Financial Summary:
${JSON.stringify(cleanContext, null, 2)}

User's Question: ${cleanMessage}

INSTRUCTIONS & CONSTRAINTS:
1. Base your answer STRICTLY on these server-computed financial values. Quote totals exactly with their currency and period.
2. Distinguish posted financial facts, expected schedule entries, and general suggestions. Expected schedule amounts are not recorded spending or income.
3. Do NOT fabricate, invent, or hallucinate financial numbers. If the data is missing or incomplete, explicitly say that you do not have access to that information.
4. Provide safe, practical educational personal finance suggestions (e.g. cutting discretionary spending, building emergency buffers).
5. Never promise specific investment returns, make speculative market predictions, or give guaranteed financial outcomes.
6. Keep your response SHORT, ACTIONABLE, and CONCISE - maximum 3 sentences. No lengthy greetings or unnecessary text.`;

    const system = 'You are a professional personal finance advisor.';
    const textResponse = await provider.generateResponse(prompt, system);

    if (typeof textResponse === 'string' && textResponse.trim()) {
      return textResponse.trim();
    }
  } catch {
    console.error('[aiService]: Provider failed, falling back to local advisor.');
  }

  // Fallback to local advisor if anything failed
  return buildLocalFinancialAdvice(cleanMessage, cleanContext);
}

export const aggregateFinancialContext = async userId => {
  const periods = getThreePeriods('current-month');
  const [current, previous, byCategory, budgets, goals, recurring, unresolvedSubscriptions] = await readLegacyINR(prisma, userId, db => Promise.all([
    reportCash(db, userId, periods.current),
    reportCash(db, userId, periods.previous),
    reportExpensesByCategory(db, userId, periods.current),
    db.budget.findMany({ where: { userId }, orderBy: { id: 'asc' }, take: 25, select: { category: true, limit: true } }),
    db.goal.findMany({ where: { userId }, orderBy: { id: 'asc' }, take: 25, select: { title: true, targetAmount: true, currentAmount: true, deadline: true } }),
    db.recurringSchedule.findMany({ where: { userId, status: 'ACTIVE' }, orderBy: [{ nextDue: 'asc' }, { id: 'asc' }], take: 25,
      select: { name: true, frequency: true, nextDue: true, amount: true, currency: true, subscription: true, provider: true } }),
    db.recurringTransaction.count({ where: { userId, isSubscription: true, adoptedSchedule: { is: null } } })
  ]));
  const money = amount => serializeAmount(amount, 'INR');
  const summary = ({ income, expenses, netCashFlow }, period) => {
    return { period, income: money(income), expenses: money(expenses), savings: money(netCashFlow),
      savingsRate: percentage(netCashFlow, income) ?? '0.0000' };
  };
  const schedule = row => ({
    name: row.name, frequency: row.frequency, nextOccurrence: row.nextDue.toISOString().slice(0, 10),
    expectedAmount: serializeAmount(row.amount, row.currency), currency: row.currency
  });
  return {
    reporting: completeINRReport,
    currentMonth: summary(current, periods.current),
    previousMonth: summary(previous, periods.previous),
    budgets: budgets.map(budget => ({ category: budget.category, ...budgetActual(budget, byCategory) })),
    goals: goals.map(goal => ({
      title: goal.title,
      targetAmount: money(goal.targetAmount),
      currentAmount: money(goal.currentAmount),
      progressPercent: goal.targetAmount.gt(0) ? Number(percentage(goal.currentAmount, goal.targetAmount)) : 0,
      deadline: goal.deadline
    })),
    unresolvedSubscriptions,
    recurringTransactions: recurring.filter(row => !row.subscription).map(schedule),
    subscriptions: recurring.filter(row => row.subscription).map(row => ({ ...schedule(row), provider: row.provider }))
  };
};
