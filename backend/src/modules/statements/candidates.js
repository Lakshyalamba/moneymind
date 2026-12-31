import { calendarDate } from '../../shared/finance/calendar.js';
import { add, compare, currencyScale, parseAmount, serializeAmount, subtract } from '../../shared/finance/money.js';
import { GlobalMerchantRuleCategorizer } from '../transactions/categorization/GlobalMerchantRuleCategorizer.js';
import { day, today } from '../ledger/ledgerContract.js';

const globalRules = new GlobalMerchantRuleCategorizer({ quiet: true }).rules;
const currencies = ['INR', 'USD', 'EUR', 'JPY'];
const alias = { 'amazon pay': 'Amazon', 'amzn': 'Amazon', 'uber trip': 'Uber', 'flipkart': 'Flipkart' };
const normalizeWords = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();

export function safeEvidence(value) {
  return value.replace(/\b(account(?:\s+(?:number|no))?|a\/c)\s*[:#-]?\s*\d(?:[ -]?\d){5,19}\b/gi, '$1 [masked]');
}

export function merchantEvidence(note, sourceCategory, ownerRules = new Map()) {
  const clean = normalizeWords(note);
  const tokens = ' ' + clean + ' ';
  const channel = /\b(upi|neft|imps|rtgs|card|atm)\b/i.exec(clean)?.[1].toUpperCase() ?? null;
  const narration = clean.replace(/^(?:upi|neft|imps|rtgs|card)\s+/, '');
  const descriptiveRules = new Set(['salary', 'rent', 'freelance', 'bank charges', 'tax refund']);
  const hits = globalRules.filter(rule => !descriptiveRules.has(normalizeWords(rule.pattern)) &&
    tokens.includes(' ' + normalizeWords(rule.pattern) + ' '));
  for (const [pattern, name] of Object.entries(alias)) {
    if (!tokens.includes(' ' + pattern + ' ')) continue;
    const category = globalRules.find(rule => rule.pattern.toLowerCase() === name.toLowerCase())?.category;
    if (category) hits.push({ pattern, category });
  }
  const merchants = [...new Set(hits.map(({ pattern }) => alias[pattern.toLowerCase()] ?? pattern
    .split(' ').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')))];
  const merchant = merchants.length === 1 ? merchants[0] : null;
  const owner = ownerRules.get(merchant?.toLowerCase()?.replace(/[^a-z0-9]/g, '')) ??
    ownerRules.get(clean.split(' ')[0]);
  const generic = globalRules.find(rule => descriptiveRules.has(normalizeWords(rule.pattern)) &&
    (narration === normalizeWords(rule.pattern) || narration.startsWith(normalizeWords(rule.pattern) + ' ')));
  const fallback = generic?.category ?? (/^(?:bank charges|atm withdrawal|refund)\b/.test(narration) ? 'Other' : null);
  const category = sourceCategory ? { value: sourceCategory, basis: 'source', reason: 'Statement category field' }
    : owner ? { value: owner, basis: 'owner-rule', reason: 'Existing rule confirmed by the owner' }
      : merchant ? { value: hits[0].category, basis: 'merchant-rule', reason: 'Matched a bounded merchant alias' }
        : fallback ? { value: fallback, basis: 'description-rule', reason: 'Matched a known narration pattern' }
          : { value: null, basis: merchants.length > 1 ? 'ambiguous' : 'unresolved', reason: 'No unique merchant category' };
  return { channel, merchant, category, ambiguous: merchants.length > 1 };
}

export function financialDay(value, format, { future = false } = {}) {
  let date = value?.trim();
  if (date && ['DMY', 'MDY'].includes(format) && /^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
    const [a, b, year] = date.split('/');
    date = [year, ...(format === 'DMY' ? [b, a] : [a, b])].join('-');
  }
  try {
    const canonical = day(calendarDate(date));
    return future || canonical <= today() ? canonical : null;
  } catch {
    return null;
  }
}

export function amountText(source, grouping, currency) {
  if (typeof source !== 'string' || !source.trim()) return null;
  let text = source.trim();
  let marker;
  const marked = /\s*(DR|CR)$/i.exec(text);
  if (marked) {
    marker = marked[1].toUpperCase() === 'DR' ? 'expense' : 'income';
    text = text.slice(0, marked.index).trim();
  }
  let sign;
  if (text.startsWith('(') && text.endsWith(')')) {
    if (grouping === 'plain') return null;
    sign = 'expense';
    text = text.slice(1, -1).trim();
  } else if (/^[+-]/.test(text)) {
    sign = text[0] === '-' ? 'expense' : 'income';
    text = text.slice(1);
  }
  const symbol = /^([₹€$¥])\s*/u.exec(text);
  if (symbol) {
    if ({ '₹': 'INR', '€': 'EUR', '$': 'USD', '¥': 'JPY' }[symbol[1]] !== currency) return null;
    text = text.slice(symbol[0].length);
  }
  if (sign && marker && sign !== marker) return null;
  const pattern = grouping === 'indian' ? /^(?:\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/
    : grouping === 'international' ? /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/
      : /^\d+(?:\.\d{1,2})?$/;
  if (!pattern.test(text)) return null;
  const number = text.replaceAll(',', '');
  const [whole, decimals = ''] = number.split('.');
  if (whole.length > 14 || (currency && decimals.length > currencyScale(currency))) return null;
  return { number, sign, marker, direction: sign ?? marker, signed: sign === 'expense' || marker === 'expense' ? '-' + number : number };
}

function direction(value) {
  const type = (value ?? '').trim().toLowerCase();
  if (['dr', 'debit', 'expense', 'withdrawal'].includes(type)) return 'expense';
  if (['cr', 'credit', 'income', 'deposit'].includes(type)) return 'income';
  if (/^(?:internal|own)(?:[ _-]+(?:bank[ _-]+)?transfer)?$|^transfer$/.test(type)) return 'transfer';
  return type || null;
}

function currencyOf(row, meta, config) {
  const explicit = row.currency?.trim().toUpperCase() || meta.currency?.toUpperCase();
  if (explicit) return currencies.includes(explicit) ? explicit : null;
  return config.currency;
}

const nonzero = value => value && !/^0+(?:\.0+)?$/.test(value);

function flow(row, grouping, currency, config) {
  const type = direction(row.direction);
  const debit = amountText(row.debit, grouping, currency);
  const credit = amountText(row.credit, grouping, currency);
  const amount = amountText(row.amount, grouping, currency);
  if (type === 'transfer' || /\b(?:internal transfer|transfer to own account|own account transfer|self transfer)\b/i.test(row.description)) {
    return { type: 'transfer', amount: row.amount, debit: row.debit, credit: row.credit, issue: 'INTERNAL_MOVEMENT' };
  }
  const hasDebit = nonzero(debit?.number);
  const hasCredit = nonzero(credit?.number);
  if ((row.debit && !debit) || (row.credit && !credit) || (row.amount && !amount)) {
    return { issue: 'AMOUNT_UNRESOLVED', type, amount: row.amount, debit: row.debit, credit: row.credit };
  }
  const signedDirection = amount && config.signed ? amount.sign ?? 'income' : type ? amount?.sign : null;
  const kinds = [type, amount?.marker, signedDirection, hasDebit ? 'expense' : null, hasCredit ? 'income' : null].filter(Boolean);
  if (new Set(kinds).size > 1 || (hasDebit || hasCredit) && nonzero(amount?.number) ||
      (debit?.direction && debit.direction !== 'expense') || (credit?.direction && credit.direction !== 'income')) {
    return { issue: 'CONTRADICTORY_DIRECTION', type: 'unresolved direction', amount: row.amount, debit: row.debit, credit: row.credit };
  }
  const kind = kinds[0] ?? null;
  const magnitude = hasDebit ? debit.number : hasCredit ? credit.number : amount?.number;
  let exactAmount;
  try {
    if (magnitude && currency) exactAmount = serializeAmount(parseAmount(magnitude, currency), currency);
  } catch {
    // A candidate with invalid precision or range remains unresolved.
  }
  return { amount: exactAmount ?? magnitude ?? row.amount, type: kind,
    ...(!exactAmount && currency ? { issue: 'AMOUNT_UNRESOLVED' } : !['income', 'expense'].includes(kind) ? { issue: 'KIND_UNRESOLVED' } : {}) };
}

const formatFrom = value => ({ 'DD/MM/YYYY': 'DMY', 'MM/DD/YYYY': 'MDY', 'YYYY-MM-DD': 'ISO' })[value?.toUpperCase()];

export function toCandidates(table, config, options, ownerRules) {
  const format = config.dateFormat !== 'ISO' ? config.dateFormat : formatFrom(table.meta.dateFormat) ?? 'ISO';
  const grouping = options.grouping ?? table.profile.grouping;
  return table.rows.map((raw, index) => {
    const { location, ...fields } = raw;
    const rawAccount = table.meta.account?.replace(/\D/g, '');
    const source = Object.fromEntries(Object.entries(fields).map(([name, value]) => [
      name, safeEvidence(rawAccount?.length >= 8 && ['description', 'reference', 'category'].includes(name)
        ? value.replace(/\b\d(?:[ -]?\d){7,24}\b/g, text => text.replace(/\D/g, '') === rawAccount ? '[masked]' : text)
        : value)
    ]));
    const currency = currencyOf(source, table.meta, config);
    const candidateDate = financialDay(source.date, format);
    const valueDate = financialDay(source.valueDate, format);
    const { issue, ...money } = flow(source, grouping, currency, config);
    const attributes = merchantEvidence(source.description, source.category, ownerRules);
    const category = attributes.category.value;
    const issues = [issue, !candidateDate && 'DATE_UNRESOLVED', !currency && 'CURRENCY_UNRESOLVED',
      source.valueDate && !valueDate && 'VALUE_DATE_UNRESOLVED', !category && 'CATEGORY_UNRESOLVED'].filter(Boolean);
    const rawCurrency = source.currency?.trim().toUpperCase() || table.meta.currency?.toUpperCase();
    const canonical = Object.fromEntries(Object.entries({
      ...money, date: candidateDate ?? source.date,
      currency: rawCurrency ?? undefined,
      description: source.description.trim(),
      category,
      sourceReference: source.reference && !source.reference.includes('[masked]') ? source.reference : undefined
    }).filter(([, value]) => typeof value === 'string' && value !== ''));
    return {
      id: (location.page ? 'p' + location.page + '-y' + location.y : 'r' + location.row) + '-' + (index + 1),
      location, evidence: source, canonical, date: candidateDate, valueDate, currency,
      amount: ['income', 'expense'].includes(money.type) && !issue ? money.amount : null, kind: money.type,
      runningBalance: currency ? balanceOf(source.balance, grouping, currency) : null,
      ...attributes, issues, status: issues.length ? 'UNRESOLVED' : 'EXTRACTED'
    };
  });
}

function balanceOf(source, grouping, currency) {
  const parsed = amountText(source, grouping, currency);
  return parsed ? serializeAmount(parsed.signed, currency) : null;
}

export function statementFacts(table, rows, config, grouping) {
  const meta = table.meta;
  const currency = meta.currency?.toUpperCase() ?? config.currency;
  const validCurrency = currencies.includes(currency);
  const opening = validCurrency ? balanceOf(meta.opening, grouping, currency) : null;
  const closing = validCurrency ? balanceOf(meta.closing, grouping, currency) : null;
  const period = /^\s*(\d{4}-\d\d-\d\d)\s+(?:to|through)\s+(\d{4}-\d\d-\d\d)\s*$/i.exec(meta.period ?? '');
  const from = financialDay(period?.[1], 'ISO', { future: true });
  const to = financialDay(period?.[2], 'ISO', { future: true });
  const dateRange = from && to && from <= to ? { from, to } : null;
  const digits = meta.account?.replace(/\D/g, '') ?? '';
  const scope = { currency: validCurrency ? currency : null, opening, closing };
  const warnings = [];
  if (!dateRange) warnings.push('PERIOD_UNAVAILABLE');
  else if (rows.some(row => row.date && (row.date < from || row.date > to))) warnings.push('ROW_OUTSIDE_PERIOD');
  const references = rows.map(row => row.canonical.sourceReference).filter(Boolean);
  if (new Set(references).size !== references.length) warnings.push('REPEATED_SOURCE_REFERENCE');
  const eligible = rows.every(row => row.date && row.amount && row.currency === currency) &&
    !warnings.includes('REPEATED_SOURCE_REFERENCE') && !warnings.includes('ROW_OUTSIDE_PERIOD');
  const movement = (total, row) => row.kind === 'income' ? add(total, row.amount) : subtract(total, row.amount);
  let reconciliation = { ...scope, status: 'INSUFFICIENT', running: 'INSUFFICIENT' };
  if (opening !== null && closing !== null && eligible) {
    const computed = rows.reduce(movement, opening);
    const reverse = rows.every((row, index) => !index || rows[index - 1].date >= row.date);
    const forward = rows.every((row, index) => !index || rows[index - 1].date <= row.date);
    const declared = meta.order?.toLowerCase();
    const order = declared === 'reverse chronological' ? (reverse ? 'REVERSE' : null)
      : declared === 'chronological' ? (forward ? 'FORWARD' : null)
        : forward !== reverse ? (forward ? 'FORWARD' : 'REVERSE') : rows.length === 1 ? 'FORWARD' : null;
    let running = 'INSUFFICIENT';
    const discrepancies = [];
    if (order && rows.every(row => row.runningBalance !== null)) {
      const sequence = order === 'REVERSE' ? [...rows].reverse() : rows;
      let previous = opening;
      for (const row of sequence) {
        if (compare(movement(previous, row), row.runningBalance)) discrepancies.push(row.id);
        previous = row.runningBalance;
      }
      running = discrepancies.length ? 'MISMATCH' : 'MATCHED';
    }
    reconciliation = { ...scope, status: compare(computed, closing) ? 'MISMATCH' : 'MATCHED',
      calculated: serializeAmount(computed, currency), discrepancy: serializeAmount(subtract(computed, closing), currency),
      running, order, discrepancies };
  }
  return { period: dateRange, maskedAccount: digits.length >= 4 ? '••••' + digits.slice(-4) : null,
    currency: scope.currency, reconciliation, warnings };
}
