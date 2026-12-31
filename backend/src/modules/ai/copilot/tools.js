import { Prisma } from '@prisma/client';
import { prisma } from '../../../shared/database/client.js';
import { calendarDate } from '../../../shared/finance/calendar.js';
import { compare, parseAmount, percentage, serializeAmount, subtract } from '../../../shared/finance/money.js';
import { formatDate, getThreePeriods } from '../../../shared/utils/date.js';
import { fetchFinancialHealthScore } from '../../analytics/analyticsService.js';
import { readBudgetActual } from '../../budgets/budgetsService.js';
import { readGoals } from '../../goals/goalsService.js';
import { importRows, listImports } from '../../imports/importService.js';
import { getBalance, listAccounts } from '../../ledger/ledgerReads.js';
import { upcoming } from '../../recurrence/reads.js';
import {
  canonicalTransactionEvidence, spendingByCurrency, summarizeComparison, summarizeTransactions
} from '../../transactions/transactionReports.js';
import { calendarDay, currency, currencies, decimal, packetSchema, period, uuid, validEvidencePacket } from './contracts.js';
import { choice, CopilotError, integer, matches, object, string } from './schema.js';

const category = string(100);
const range = { ...period.properties, currency, category };
const optionalRange = ['currency', 'category'];
const rowLimit = integer(6, 1);
const cleanLabel = (label, fallback) => String(label ?? '').replace(/\p{Bidi_Control}/gu, '').replace(/\s+/g, ' ').trim().slice(0, 120) || fallback;
const periodOf = ({ from, to }) => ({ from, to });
const byDate = asOf => ({ asOf });
const atPeriod = ({ start, end }) => ({ period: { from: start, to: end } });

function amount(metric, label, value, currencyCode, source, extra = {}) {
  const { recordRefs = [], ...fields } = extra;
  return { kind: 'amount', metric, label, value: serializeAmount(value, currencyCode), currency: currencyCode, source, recordRefs, ...fields };
}

function scalar(kind, metric, label, value, source, extra = {}) {
  const { recordRefs = [], ...fields } = extra;
  return { kind, metric, label, value: String(value), source, recordRefs, ...fields };
}

function packet(facts, { missing = 0, flags = [], truncated = false } = {}) {
  const notices = [...flags];
  if (missing) notices.push('legacy');
  if (truncated) notices.push('truncated');
  if (!facts.length && !notices.length) notices.push('empty');
  return { facts, notices, completeness: !facts.length ? 'unavailable' : missing || truncated ? 'partial' : 'complete' };
}

function counts(value, source, extra = {}, includeZero = false) {
  return (value || includeZero) ? [scalar('count', 'excluded', 'Unresolved records across your history', value, source, extra)] : [];
}

function checkRange({ from, to }) {
  try {
    if (!from && !to) return;
    const length = (calendarDate(to) - calendarDate(from)) / 86_400_000 + 1;
    if (length < 1 || length > 366) throw new RangeError();
  } catch {
    throw new CopilotError('INVALID_TOOL_ARGUMENTS');
  }
}

const tools = {
  get_financial_summary: {
    description: 'Read exact income, expenses and net cash flow for a financial period.',
    input: object({ ...range, focus: choice('spending', 'income', 'all', 'exclusions') }, optionalRange),
    maxFacts: 13,
    async read(owner, args) {
      const result = await summarizeTransactions(prisma, owner, periodOf(args), { currency: args.currency, category: args.category });
      const metrics = {
        spending: [['expenses', 'Recorded expenses']], income: [['income', 'Recorded income']],
        all: [['income', 'Recorded income'], ['expenses', 'Recorded expenses'], ['netCashFlow', 'Recorded net cash flow']],
        exclusions: []
      }[args.focus];
      const facts = result.totals.flatMap(row => metrics.map(([key, label]) =>
        amount(key === 'netCashFlow' ? 'net_cash_flow' : key,
          args.category ? cleanLabel(args.category, 'Category') + ' · ' + label : label, row[key], row.currency, 'transactions',
          { period: periodOf(args), count: row.count })));
      return packet([...facts, ...counts(result.excludedCount, 'transactions', {}, args.focus === 'exclusions')], { missing: result.excludedCount });
    }
  },

  search_transactions: {
    description: 'Read a bounded page of canonical transactions, recent or largest per denomination.',
    input: object({
      ...range, limit: rowLimit, sort: choice('recent', 'largest'), kind: choice('income', 'expense'),
      id: integer(2147483647, 1), accountId: uuid
    }, [...optionalRange, 'from', 'to', 'kind', 'id', 'accountId']),
    maxFacts: 25,
    async read(owner, args) {
      if (args.id === undefined && (!args.from || !args.to)) throw new CopilotError('INVALID_TOOL_ARGUMENTS');
      const result = await canonicalTransactionEvidence(prisma, owner, args);
      if (!result) return packet([], { flags: ['missing_reference'] });
      const facts = result.rows.map(row => amount(row.kind, cleanLabel(row.category, 'Transaction'), row.amount,
        row.currency, 'transactions', { asOf: formatDate(row.financialDate), recordRefs: ['transaction:' + row.id] }));
      return packet([...facts, ...counts(result.excludedCount, 'transactions')], { missing: result.excludedCount, truncated: result.truncated });
    }
  },

  get_account_balances: {
    description: 'Read exact tracked journal balances grouped only within each currency.',
    input: object({ asOf: calendarDay, accountId: uuid, currency, purchase: decimal }, ['accountId', 'currency', 'purchase']),
    maxFacts: 7,
    async read(owner, args) {
      calendarDate(args.asOf);
      if (args.purchase !== undefined && !args.currency) throw new CopilotError('INVALID_TOOL_ARGUMENTS');
      const price = args.purchase === undefined ? undefined : parseAmount(args.purchase, args.currency);
      const result = args.accountId ? await getBalance(owner, args.accountId, byDate(args.asOf))
        : await listAccounts(owner, { asOf: args.asOf, limit: '1' });
      const rows = args.accountId ? [result] : result.trackedAssets;
      const matching = rows.filter(row => !args.currency || row.currency === args.currency);
      const current = byDate(args.asOf);
      const ref = args.accountId ? ['account:' + args.accountId] : [];
      const facts = matching.map(row => amount('balance', 'Tracked account balance', row.balance, row.currency,
        'account_journal', { ...current, recordRefs: ref }));
      if (price && matching.length) {
        facts.push(amount('purchase_cost', 'Purchase price you supplied', price, args.currency, 'account_journal', current));
        facts.push(amount('balance_after_price', 'Tracked balance minus purchase price', subtract(matching[0].balance, price),
          args.currency, 'account_journal', current));
      }
      const { unresolvedCount, unassignedCount } = result.completeness;
      if (unassignedCount) facts.push(scalar('count', 'unassigned', 'Unassigned records as of this date', unassignedCount, 'account_journal', current));
      return packet([...facts, ...counts(unresolvedCount, 'account_journal', current)], {
        missing: unresolvedCount, truncated: false,
        flags: [...(result.completeness.complete ? [] : ['journal']), ...(args.purchase ? ['affordability'] : [])]
      });
    }
  },

  get_spending_breakdown: {
    description: 'Read the top recorded categories within each denomination.',
    input: object({ ...period.properties, currency, limit: integer(5, 1) }, ['currency']),
    maxFacts: 21,
    async read(owner, args) {
      const result = await spendingByCurrency(prisma, owner, args, args.currency ? [args.currency] : currencies);
      const facts = result.rows.map(row => amount('category_spend', cleanLabel(row.category, 'Spending category'),
        row.amount, row.currency, 'transactions', { period: periodOf(args), count: row.count }));
      return packet([...facts, ...counts(result.excludedCount, 'transactions')], { missing: result.excludedCount, truncated: result.truncated });
    }
  },

  compare_financial_periods: {
    description: 'Compare exact recorded spending in two explicit periods, optionally by category.',
    input: object({ current: period, previous: period, currency, category }, optionalRange),
    maxFacts: 17,
    async read(owner, args) {
      checkRange(args.current);
      checkRange(args.previous);
      if (args.previous.to >= args.current.from) throw new CopilotError('INVALID_TOOL_ARGUMENTS');
      const { current, previous } = await summarizeComparison(prisma, owner, args.current, args.previous, args);
      const codes = [...new Set([...current.totals, ...previous.totals].map(row => row.currency))];
      const facts = [];
      let zeroBaseline = false;
      for (const code of codes) {
        const now = current.totals.find(row => row.currency === code);
        const then = previous.totals.find(row => row.currency === code);
        const delta = subtract(now?.expenses ?? '0', then?.expenses ?? '0');
        const ratio = percentage(delta, then?.expenses ?? '0');
        const prefix = args.category ? cleanLabel(args.category, 'Category') + ' · ' : '';
        facts.push(
          amount('current_expense', prefix + 'Later period recorded expenses', now?.expenses ?? '0', code, 'transactions',
            { period: args.current, count: now?.count ?? 0 }),
          amount('previous_expense', prefix + 'Earlier period recorded expenses', then?.expenses ?? '0', code, 'transactions',
            { period: args.previous, count: then?.count ?? 0 }),
          amount('expense_difference', prefix + 'Change in recorded expenses', delta, code, 'transactions', { period: args.current, comparedTo: args.previous })
        );
        if (ratio === null) zeroBaseline = true;
        else facts.push(scalar('percent', 'expense_change', prefix + 'Percentage change', ratio, 'transactions',
          { currency: code, period: args.current, comparedTo: args.previous }));
      }
      return packet([...facts, ...counts(current.excludedCount, 'transactions')], {
        missing: current.excludedCount, flags: zeroBaseline ? ['zero_baseline'] : []
      });
    }
  },

  get_budget_status: {
    description: 'Read current INR budget limits, spending and remaining funds.',
    input: object({ limit: rowLimit }),
    maxFacts: 18,
    async read(owner, args, now) {
      const range = getThreePeriods('current-month', undefined, undefined, now).current;
      const { period, items, truncated } = await readBudgetActual(owner, args.limit, range);
      const facts = items.flatMap(item => {
        const used = percentage(item.spent, item.limit);
        const nearLimit = used !== null && new Prisma.Decimal(item.spent).mul(100).gte(new Prisma.Decimal(item.limit).mul(80));
        const status = item.exceeded ? 'over limit' : nearLimit ? 'near limit' : 'within limit';
        const label = cleanLabel(item.category, 'Budget');
        const extra = { ...atPeriod(period), recordRefs: ['budget:' + item.id] };
        return [
          amount('budget_spent', label + ' · ' + status + ' · spent', item.spent, 'INR', 'budget', extra),
          amount('budget_limit', label + ' · limit', item.limit, 'INR', 'budget', extra),
          amount('budget_remaining', label + ' · remaining', item.remaining, 'INR', 'budget', extra)
        ];
      });
      return packet(facts, { truncated });
    }
  },

  get_upcoming_recurring_bills: {
    description: 'Read next scheduled expenses and overdue items from active recurring schedules.',
    input: object({ limit: rowLimit, subscriptions: choice('true'), currency }, ['subscriptions', 'currency']),
    maxFacts: 6,
    async read(owner, args) {
      const { items, hasMore } = await upcoming(owner, { limit: String(args.limit), isSubscription: args.subscriptions },
        { bills: true, currency: args.currency });
      const facts = items.filter(row => row.dates.length).map(row => amount('bill',
        cleanLabel(row.name, 'Recurring bill') + (row.accountUnavailable ? ' · account inactive' : ''),
        row.amount, row.currency, 'recurrence', { asOf: row.dates[0].scheduledDate, recordRefs: ['schedule:' + row.id] }));
      return packet(facts, { truncated: hasMore, flags: ['upcoming'] });
    }
  },

  get_savings_goals: {
    description: 'Read exact current savings, targets and progress using the existing INR goal convention.',
    input: object({ limit: rowLimit }),
    maxFacts: 18,
    async read(owner, args, now) {
      const rows = await readGoals(owner, args.limit + 1);
      const facts = rows.slice(0, args.limit).flatMap(row => {
        const extra = { asOf: formatDate(now), recordRefs: ['goal:' + row.id] };
        const label = cleanLabel(row.title, 'Savings goal');
        const progress = compare(row.targetAmount, '0') > 0 ? percentage(row.currentAmount, row.targetAmount) : null;
        return [
          amount('goal_saved', label + ' · saved', row.currentAmount, 'INR', 'goal', extra),
          amount('goal_target', label + ' · target', row.targetAmount, 'INR', 'goal', extra),
          ...(progress === null ? [] : [scalar('percent', 'goal_progress', label + ' · progress', progress, 'goal', extra)])
        ];
      });
      return packet(facts, { truncated: rows.length > args.limit, flags: ['goals'] });
    }
  },

  get_financial_health: {
    description: 'Read the existing INR financial health score for a specified period.',
    input: period,
    maxFacts: 1,
    async read(owner, args) {
      const result = await fetchFinancialHealthScore(owner, { period: 'custom', startDate: args.from, endDate: args.to }, { withEvidence: true });
      if (!result.supportingTransactionCount) return packet([], { flags: ['empty'] });
      return packet([scalar('score', 'health_score', 'Financial health score out of 100', result.score,
        'financial_health', { ...atPeriod(result.period), count: result.supportingTransactionCount })], { flags: ['health'] });
    }
  },

  get_statement_evidence: {
    description: 'Read minimum reviewed fields from a specified statement batch or the latest owner batch.',
    input: object({ batchId: uuid, limit: rowLimit }, ['batchId']),
    maxFacts: 6,
    async read(owner, args) {
      const batchId = args.batchId ?? (await listImports(owner, { limit: '1' })).items[0]?.id;
      if (!batchId) return packet([], { flags: ['empty'] });
      const result = await importRows(owner, batchId, { limit: String(args.limit) });
      const facts = result.items.filter(row => row.data?.amount && row.data.currency && row.data.date).map(row =>
        amount('statement_row', 'Statement preview row', row.data.amount, row.data.currency, 'statement_review',
          { asOf: row.data.date, recordRefs: ['batch:' + batchId, 'row:' + row.id] }));
      return packet(facts, {
        truncated: result.hasMore || facts.length !== result.items.length,
        flags: ['statement', ...(args.batchId ? [] : ['separate_snapshots'])]
      });
    }
  }
};

export const toolContracts = Object.freeze(Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, Object.freeze({
  name, description: tool.description, input: tool.input, output: packetSchema, maxFacts: tool.maxFacts, timeoutMs: 5000
})])));

export async function executeFinancialTool(owner, name, args, now) {
  if (!Number.isSafeInteger(owner) || owner < 1) throw new CopilotError('OWNER_REQUIRED');
  if (!Object.hasOwn(tools, name)) throw new CopilotError('UNKNOWN_TOOL');
  const tool = tools[name];
  if (!matches(tool.input, args)) throw new CopilotError('INVALID_TOOL_ARGUMENTS');
  checkRange(args);
  let result;
  try {
    result = await tool.read(owner, args, now);
  } catch (error) {
    if (error?.status === 404) return packet([], { flags: ['missing_reference'] });
    if (error?.code === 'FINANCIAL_REPORT_UNSUPPORTED') return packet([], { flags: ['incomplete_inr'] });
    if (error?.status === 400 || error instanceof RangeError) throw new CopilotError('INVALID_TOOL_ARGUMENTS');
    if (error instanceof CopilotError) throw error;
    throw new CopilotError('TOOL_UNAVAILABLE');
  }
  if (!validEvidencePacket(result, tool.maxFacts)) throw new CopilotError('INVALID_TOOL_OUTPUT');
  if (result.notices.includes('journal') && result.facts.length) result.completeness = 'partial';
  return result;
}
