import AIProvider from './AIProvider.js';
import { compare, serializeAmount } from '../../../shared/finance/money.js';

const formatCurrency = amount => `₹${serializeAmount(String(amount), 'INR')}`;

export function buildLocalFinancialAdvice(userMessage, financialContext) {
  if (financialContext.reporting?.complete === false) {
    if (financialContext.reporting.otherCurrencyCount > 0) {
      return 'This INR-only report cannot combine currencies. See Transactions for separate currency totals.';
    }
    return 'Financial data is incomplete. Review unreconciled transactions before asking for INR totals.';
  }

  const cur = financialContext.currentMonth;
  const balance = String(cur.savings);
  const advice = [];

  if (compare(String(cur.income), '0') === 0 && compare(String(cur.expenses), '0') === 0) {
    advice.push('I do not see any financial activity yet for this period.');
  } else if (compare(balance, '0') < 0) {
    advice.push(`Recorded expenses exceeded income by ${formatCurrency(balance.slice(1))} for this period.`);
  } else if (compare(balance, '0') > 0) {
    advice.push(`Recorded income exceeded expenses by ${formatCurrency(balance)} for this period.`);
  } else {
    advice.push(`Recorded income and expenses were both ${formatCurrency(cur.income)} for this period. Net cash flow was ${formatCurrency(balance)}.`);
  }

  const normalizedMessage = userMessage.toLowerCase();
  if (normalizedMessage.includes('budget') || normalizedMessage.includes('limit')) {
    const exceeded = financialContext.budgets.filter(b => b.exceeded);
    if (exceeded.length > 0) {
      advice.push(`Warning: You have exceeded budgets for ${exceeded.map(e => e.category).join(', ')}.`);
    } else if (financialContext.budgets.length > 0) {
      advice.push('No over-budget categories were found among the reviewed budgets this month.');
    } else {
      advice.push('No category budgets are configured.');
    }
  } else if (normalizedMessage.includes('save') || normalizedMessage.includes('goal')) {
    if (financialContext.goals.length > 0) {
      const lowGoal = [...financialContext.goals].sort((a, b) => a.progressPercent - b.progressPercent)[0];
      advice.push(`Focus on savings goal "${lowGoal.title}" which is currently at ${lowGoal.progressPercent.toFixed(0)}% completion.`);
    } else {
      advice.push('Consider setting up savings goals to automatically track targets and deadlines.');
    }
  } else if (normalizedMessage.includes('subscription') || normalizedMessage.includes('recurring')) {
    if (financialContext.subscriptions.length > 0) {
      const next = financialContext.subscriptions[0];
      if (next.currency && next.expectedAmount) {
        advice.push(`The next tracked subscription in this view is ${next.name} for ${next.currency} ${next.expectedAmount}, scheduled on ${next.nextOccurrence}.`);
      }
      if (financialContext.unresolvedSubscriptions) advice.push('Some legacy subscription costs still need verification.');
    } else if (financialContext.unresolvedSubscriptions) {
      advice.push('Legacy subscription costs still need verification before they can be included.');
    } else {
      advice.push('No active subscriptions configured. Add them to monitor merchant renewals.');
    }
  }

  return advice.slice(0, 2).join(' ');
}


export class FallbackAIProvider extends AIProvider {
  async generateResponse(prompt, systemInstruction) {
    // Basic static fallback
    return 'MoneyMind Advisor: Please configure a valid AI Provider (e.g. Gemini API Key) to get real-time tailored financial advice.';
  }

  async generateContextualAdvice(userMessage, financialContext) {
    return buildLocalFinancialAdvice(userMessage, financialContext);
  }

  async categorizeTransaction(note, categories) {
    // Deterministic fallback: default to 'Other' or first available category
    const cleanNote = note.toLowerCase();
    if (cleanNote.includes('salary') && categories.includes('Salary')) return 'Salary';
    if (cleanNote.includes('rent') && categories.includes('Housing')) return 'Housing';
    return categories.includes('Other') ? 'Other' : categories[0];
  }

  async analyzeSpending(transactions) {
    return 'Summary: Expenses tracked. Add budgets to categorize and analyze anomalies.';
  }

  async generateInsights(financialContext) {
    return 'Emergency fund is recommended. Monitor your active subscriptions.';
  }
}
export default FallbackAIProvider;
