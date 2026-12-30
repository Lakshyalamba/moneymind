import { calendarDate } from '../../../shared/finance/calendar.js';
import { currencyScale } from '../../../shared/finance/money.js';
import { matches, array, choice, integer, object, string } from './schema.js';

export const currencies = Object.freeze(['INR', 'USD', 'EUR', 'JPY']);
export const currency = choice(...currencies);
export const calendarDay = string(10, { pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
export const decimal = string(36, { pattern: '^-?\\d{1,30}(?:\\.\\d{1,4})?$' });
export const uuid = string(36, { pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' });
export const period = object({ from: calendarDay, to: calendarDay });
export const count = integer(2147483647);
export const timestamp = string(24, { pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' });
export const maxFacts = 32;
export const notices = Object.freeze({
  legacy: 'Some recorded transactions have unresolved financial fields and are excluded from these totals.',
  journal: 'Tracked balances omit unassigned or unresolved activity. They do not represent your full net worth.',
  truncated: 'Only a bounded set of matching records is shown.',
  separate_snapshots: 'The tools read independently. Concurrent changes may make a total and its supporting records differ.',
  incomplete_inr: 'This INR-only report needs reconciled INR activity. It is unavailable while unresolved or other-currency activity affects it.',
  empty: 'No relevant verified records were found for this request.',
  invalid_action: 'The requested action or evidence could not be verified.',
  missing_reference: 'No matching authorized record is available.',
  zero_baseline: 'Percentage change is undefined when the earlier amount is zero.',
  goals: 'Savings goals use the existing INR goal convention.',
  health: 'The financial health score is the existing heuristic, based on the records and signals available.',
  upcoming: 'Scheduled amounts are planned obligations. They do not include unrecorded bills.',
  statement: 'Statement rows are review evidence. They may not represent posted transactions.',
  read_only: 'This Copilot can review financial records. It cannot perform account changes, transfers, payments or secret lookups.',
  conflicting: 'The available evidence contained conflicting values for the same fact.',
  affordability: 'Tracked balances omit future bills, reserves, debt and other commitments. This is a balance comparison only.',
  inr_scope: 'Budgets, savings goals and financial health currently use INR. A different denomination cannot be inferred.',
  currency_scope: 'Specify one supported denomination: INR, USD, EUR or JPY. For unfiltered totals, the currencies are shown separately.',
  date_scope: 'Specify this month, last month or an inclusive ISO date pair where supported. For a historical balance, use as of YYYY-MM-DD.',
  statement_scope: 'Look up statement evidence by batch reference. Current statement evidence does not filter by denomination.',
  rank_scope: 'Request at most six ranked transactions per denomination.',
  clarify: 'Ask about a financial topic and specify a currency, date range or record reference where needed.'
});

const metricKinds = Object.freeze({
  amount: ['income', 'expense', 'expenses', 'net_cash_flow', 'balance', 'purchase_cost', 'balance_after_price', 'category_spend', 'current_expense', 'previous_expense', 'expense_difference', 'budget_spent', 'budget_limit', 'budget_remaining', 'bill', 'goal_saved', 'goal_target', 'statement_row'],
  percent: ['expense_change', 'goal_progress'],
  count: ['excluded', 'unassigned'],
  score: ['health_score']
});
export const evidenceMetric = choice(...Object.values(metricKinds).flat());
export const factSchema = object({
  kind: choice('amount', 'percent', 'count', 'score'), metric: evidenceMetric,
  value: decimal, label: string(150), currency, period, comparedTo: period, asOf: calendarDay, count,
  source: choice('transactions', 'account_journal', 'budget', 'recurrence', 'goal', 'financial_health', 'statement_review'),
  recordRefs: array(string(64, { pattern: '^[a-z]+:[a-z0-9-]+$' }), 3)
}, ['currency', 'period', 'comparedTo', 'asOf', 'count']);

export const packetSchema = object({
  facts: array(factSchema, maxFacts),
  completeness: choice('complete', 'partial', 'unavailable'),
  notices: array(choice(...Object.keys(notices)), 8)
});

export function validEvidencePacket(packet, limit) {
  if (!matches(packetSchema, packet) || packet.facts.length > limit ||
      (packet.completeness === 'unavailable') !== !packet.facts.length) return false;
  return packet.facts.every(fact => {
    if (!metricKinds[fact.kind].includes(fact.metric)) return false;
    if (fact.kind === 'amount' && (!fact.currency || (fact.value.split('.')[1]?.length ?? 0) !== currencyScale(fact.currency))) return false;
    if (fact.kind === 'count' && !/^\d+$/.test(fact.value)) return false;
    try {
      if (fact.asOf) calendarDate(fact.asOf);
      for (const period of [fact.period, fact.comparedTo]) {
        if (period && calendarDate(period.from) > calendarDate(period.to)) return false;
      }
      return true;
    } catch { return false; }
  });
}

export const requestSchema = object({
  question: string(1200),
  previousQuestion: string(1200)
}, ['previousQuestion']);

const evidence = object({
  ...factSchema.properties,
  evidenceId: string(48), executionId: uuid, observedAt: timestamp,
  completeness: packetSchema.properties.completeness
}, ['currency', 'period', 'comparedTo', 'asOf', 'count']);

export function evidenceConflicts(facts) {
  const values = new Map();
  for (const fact of facts) {
    const identity = JSON.stringify([fact.source, fact.metric, fact.kind, fact.currency,
      fact.period?.from, fact.period?.to, fact.comparedTo?.from, fact.comparedTo?.to, fact.asOf,
      fact.recordRefs.length ? [...fact.recordRefs].sort() : fact.label]);
    const value = JSON.stringify([fact.value, fact.count]);
    if (values.has(identity) && values.get(identity) !== value) return true;
    values.set(identity, value);
  }
  return false;
}

export const responseSchema = object({
  version: choice('1'), status: choice('answered', 'partial', 'abstained'),
  mode: choice('gemini', 'controlled'), answer: string(340),
  facts: array(evidence, 24),
  limitations: array(string(180), 12),
  nextSteps: array(string(130), 3)
});
