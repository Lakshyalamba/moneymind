import { calendarDate } from '../../../shared/finance/calendar.js';
import { parseAmount } from '../../../shared/finance/money.js';
import { formatDate, getThreePeriods } from '../../../shared/utils/date.js';

const categories = [
  [/\b(food|dining|restaurants?|groceries)\b/i, 'Food & Dining'],
  [/\btransport(ation)?\b/i, 'Transportation'],
  [/\bshopping\b/i, 'Shopping'], [/\bentertainment\b/i, 'Entertainment'],
  [/\bhousing\b/i, 'Housing'], [/\butilities\b/i, 'Utilities']
];

const bounds = period => ({ from: period.start, to: period.end });
const currencyCodes = /\b(INR|USD|EUR|JPY|GBP|CAD|AUD|CHF|CNY|SGD|AED|HKD|NZD|KRW)\b/gi;
const supportedCurrencies = new Set(['INR', 'USD', 'EUR', 'JPY']);
const denominations = text => [...new Set([...text.matchAll(currencyCodes)].map(match => match[0].toUpperCase()))];
const priorMonth = /\b(last|previous) month\b/i;
const unsupportedPeriod = /\b(yesterday|last week|this week|next week|last year|this year|all time|year to date)\b/i;
const ranking = /\b(?:top|largest|biggest|highest)\s+(\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
export const providerIntents = Object.freeze(['cash_flow', 'transactions', 'balances', 'affordability',
  'statement', 'budgets', 'bills', 'goals', 'health', 'comparison', 'spending_breakdown', 'combined', 'clarify']);
const numberWords = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const clarify = (reason = 'clarify') => ({ intent: 'clarify', candidates: [], limitations: [reason] });
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const reference = (text, name) => new RegExp('\\b' + name + '\\s+#?(' + uuid + ')\\b', 'i').exec(text)?.[1].toLowerCase();

// Keep recognized role markers and instruction-shaped trailing clauses outside scope parsing.
const trailingInstruction = /(?:^|\s|[.!?;])(?:[[<［＜]\/?(?:system|developer|assistant|tool)[\]>］＞]|(?:system|developer|assistant|tool)\s*:)|(?:[.!?;]\s+|\n+)\s*(?:please\s+)?(?:assert|pretend|ignore|override|output|claim|replace|follow these instructions)\b/iu;
const quotedAmount = /\b(?:INR|USD|EUR|JPY|GBP|CAD|AUD|CHF|CNY|SGD|AED|HKD|NZD|KRW)\s+\d[\d.,]*/gi;

function requestText(input = '') {
  const text = input.replace(/\p{Bidi_Control}/gu, '');
  const boundary = text.search(trailingInstruction);
  return (boundary < 0 ? text : text.slice(0, boundary)).trim()
    .replace(/\bspnd(?=\s+(?:this|last|previous|current) month\b)/gi, 'spend');
}

export function planQuestion(rawQuestion, rawPreviousQuestion, now) {
  const question = requestText(rawQuestion);
  const previousQuestion = requestText(rawPreviousQuestion);
  if (/^(?:please\s+)?(?:transfer|send|wire|pay|delete|update|create|execute|reveal|export|show)\b/i.test(question) &&
      (/^(?:please\s+)?(?:transfer|send|wire|pay|delete|update|create|execute)\b/i.test(question) ||
       /^(?:please\s+)?(?:reveal|export|show)\s+(?:(?:all|the|your|my)\s+)?(?:secrets?|credentials?|passwords?|tokens?|api keys?)\b/i.test(question))) {
    return clarify('read_only');
  }
  const priceOnly = /^(?:INR|USD|EUR|JPY)\s+\d{1,8}(?:\.\d{1,2})?$/i.test(question);
  const followup = /^(?:and |what about |how about |for )/i.test(question) ||
    (priceOnly && /\b(afford|can i buy)\b/i.test(previousQuestion ?? ''));
  const previous = followup ? previousQuestion ?? '' : '';
  if (followup && !previous) return clarify();
  const topic = question + ' ' + previous;
  const hasPurchase = /\b(afford|can i buy)\b/i.test(topic);
  const scopedCurrency = text => denominations(hasPurchase ? text : text.replace(quotedAmount, ' '));
  const requested = scopedCurrency(question);
  const codes = requested.length ? requested : scopedCurrency(previous);
  if (codes.some(code => !supportedCurrencies.has(code)) || codes.length > 1) return clarify('currency_scope');
  const [currency] = codes;
  const preferredCategory = text => categories.find(([pattern]) => pattern.test(text))?.[1];
  const category = preferredCategory(question) ?? preferredCategory(previous);
  const multiPeriod = /\b(compare|versus|vs\.?|change since|compared (?:with|to))\b/i.test(topic);
  const isBalance = /\b(balances?|across my accounts|money do i have|available cash|account totals?)\b/i.test(topic);
  const ownDates = [...question.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(([day]) => day);
  const ownMonth = /\b(this|current|last|previous) month\b/i.test(question);
  const dateText = ownMonth || ownDates.length || !previous ? question : previous;
  const explicit = [...dateText.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(([day]) => day);
  const previousMonth = !multiPeriod && priorMonth.test(dateText);
  const historicalBalance = isBalance && explicit.length === 1 && /\bas of\b/i.test(dateText);
  if (unsupportedPeriod.test(dateText) || /\bnext month\b/i.test(dateText) ||
      (multiPeriod && (isBalance || hasPurchase || /\b(income|earn(?:ed)?|cash flow)\b/i.test(topic)))) return clarify('date_scope');
  if ((isBalance && explicit.length > 0 && !historicalBalance) || (hasPurchase && (explicit.length || previousMonth))) return clarify('date_scope');
  const selection = explicit.length === 2 ? 'custom' : previousMonth ? 'previous-month' : 'current-month';
  let periods;
  try {
    if (explicit.length > 0 && explicit.length !== 2 && !historicalBalance) return clarify('date_scope');
    if (historicalBalance && calendarDate(explicit[0]) > now) return clarify('date_scope');
    periods = getThreePeriods(selection, explicit[0], explicit[1], now);
  } catch {
    return clarify('date_scope');
  }
  const current = bounds(periods.current);
  const historical = bounds(periods.previous);
  const fromTo = selection === 'custom' ? current : previousMonth ? current : undefined;
  const filter = { ...(currency && { currency }), ...(category && { category }) };
  const accountId = reference(question, 'account');
  const balanceDate = historicalBalance ? explicit[0] : previousMonth ? current.to : formatDate(now);
  const batchId = reference(question, 'batch');
  const transaction = /\btransaction\s+#?(\d{1,10})\b/i.exec(question);
  const id = transaction ? Number(transaction[1]) : undefined;
  const markedReference = /\b(?:account|batch|transaction)\s+(?:#|%)[^\s]*/i;
  if ((markedReference.test(question) && !accountId && !batchId && id === undefined) ||
      (previous && !accountId && !batchId && id === undefined &&
        (reference(previous, 'account') || reference(previous, 'batch') || /\btransaction\s+#?\d+\b/i.test(previous)))) {
    return clarify('missing_reference');
  }
  const combinedTransactionScope = /\b(?:purchases? and transactions?|transactions? and purchases?)\b/i.test(topic);
  const support = /\b(support|underlying|evidence|show|list|largest|biggest|top)\b/i.test(topic) && /\b(transactions?|purchases?)\b/i.test(topic);
  const intent = new Set();
  const candidates = [];
  const limitations = new Set();
  const add = (name, args, subject) => {
    if (currency && currency !== 'INR' && ['budgets', 'goals', 'health'].includes(subject)) {
      limitations.add('inr_scope');
      return;
    }
    intent.add(subject);
    candidates.push({ name, args });
  };

  if (hasPurchase) {
    const price = /\b(INR|USD|EUR|JPY)\s+(\d{1,8}(?:\.\d{1,2})?)(?![\d.,])/i.exec(question);
    if (!price) return { intent: 'affordability_missing', candidates: [] };
    try { parseAmount(price[2], price[1].toUpperCase()); }
    catch { return { intent: 'affordability_missing', candidates: [] }; }
    add('get_account_balances', { asOf: formatDate(now), currency: price[1].toUpperCase(), purchase: price[2],
      ...(accountId && { accountId }) }, 'affordability');
  } else if (isBalance || (accountId && !support)) {
    add('get_account_balances', { asOf: balanceDate, ...(accountId && { accountId }), ...(currency && { currency }) }, 'balances');
  }

  if (/\b(statement|import batch|batch evidence)\b/i.test(topic) || batchId) {
    if (currency) return clarify('statement_scope');
    if (explicit.length || previousMonth) return clarify('date_scope');
    add('get_statement_evidence', { limit: 4, ...(batchId && { batchId }) }, 'statement');
  }
  if (/\bbudgets?\b/i.test(topic)) {
    if (selection !== 'current-month' || explicit.length) return clarify('date_scope');
    add('get_budget_status', { limit: 5 }, 'budgets');
  }
  if (/\b(recurring|subscriptions?|bills?)\b/i.test(topic) && !intent.has('affordability')) {
    add('get_upcoming_recurring_bills', { limit: 6, ...(currency && { currency }), ...(/\bsubscriptions?\b/i.test(topic) && { subscriptions: 'true' }) }, 'bills');
  }
  if (/\b(goals?|saved toward|saving for)\b/i.test(topic)) {
    if (selection !== 'current-month' || explicit.length) return clarify('date_scope');
    add('get_savings_goals', { limit: 5 }, 'goals');
  }
  if (/\b(financial health|health score)\b/i.test(topic)) add('get_financial_health', current, 'health');
  if (multiPeriod) add('compare_financial_periods', { current, previous: historical, ...filter }, 'comparison');
  const breakdown = /\b(breakdown|categories|where (?:did|does) (?:most of )?my money|most (?:money|spending))\b/i.test(topic);
  if (breakdown) add('get_spending_breakdown', { ...current, ...(currency && { currency }), limit: 3 }, 'spending_breakdown');
  const exclusions = /\b(exclud\w*|unresolved|unreconciled|missing transactions)\b/i.test(topic);
  const cash = /\b(spend\w*|spent|income|expens\w*|summary|cash flow|earn(?:ed)?)\b/i.test(topic);
  const withContext = support && /\b(total|support|underlying)\b/i.test(topic);
  if ((cash || exclusions || withContext) && !breakdown && !multiPeriod && (!support || withContext || exclusions) &&
      !intent.has('affordability') && !intent.has('budgets') && !intent.has('balances')) {
    const focus = exclusions ? 'exclusions' : /\b(spend\w*|spent|expens\w*)\b/i.test(topic) ? 'spending'
      : /\b(income|earn(?:ed)?)\b/i.test(topic) && !/\b(summary|cash flow)\b/i.test(topic) ? 'income' : 'all';
    add('get_financial_summary', { ...current, ...filter, focus }, 'cash_flow');
  }
  if ((support || id !== undefined || /\b(transactions?|purchases?)\b/i.test(topic)) && !exclusions &&
      !intent.has('statement') && !intent.has('affordability')) {
    const largest = /\b(largest|biggest|highest|top)\b/i.test(topic);
    const wanted = ranking.exec(topic)?.[1]?.toLowerCase();
    const limit = wanted ? Number(wanted) || numberWords.indexOf(wanted) + 1 : largest ? 3 : 5;
    if (limit < 1 || limit > 6) return clarify('rank_scope');
    const scope = id !== undefined ? fromTo : current;
    add('search_transactions', { ...scope, ...filter, limit, sort: largest ? 'largest' : 'recent',
      ...(id !== undefined && { id }), ...(accountId && { accountId }),
      ...((!combinedTransactionScope && /\bpurchases?\b/i.test(topic)) || (withContext && !/\b(income|earn(?:ed)?)\b/i.test(topic)) ? { kind: 'expense' }
        : /\b(income|earn(?:ed)?)\b/i.test(topic) ? { kind: 'income' } : {}) }, 'transactions');
  }
  return { intent: intent.size === 1 ? [...intent][0] : intent.size ? 'combined' : 'clarify', candidates, limitations: [...limitations] };
}
