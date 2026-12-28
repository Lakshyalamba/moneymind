import { Prisma } from '@prisma/client';

const Decimal = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_EVEN });
export const currencyScales = Object.freeze({ INR: 2, USD: 2, EUR: 2, JPY: 0 });
export const maximumAmount = '99999999.99';

export function currencyScale(currency) {
  if (typeof currency !== 'string' || !Object.hasOwn(currencyScales, currency)) {
    throw new RangeError('Use a supported currency: INR, USD, EUR or JPY');
  }
  return currencyScales[currency];
}

function decimal(input) {
  const value = typeof input === 'string' ? input : Prisma.Decimal.isDecimal(input) ? input.toString() : '';
  if (value.length > 34 || !/^-?\d{1,30}(?:\.\d{1,2})?$/.test(value)) {
    throw new RangeError('Use a plain decimal string');
  }
  return new Decimal(value);
}

export function validateScale(amount, currency) {
  if (decimal(amount).decimalPlaces() > currencyScale(currency)) {
    throw new RangeError('Amount exceeds the currency precision');
  }
}

export function parseAmount(input, currency) {
  const scale = currencyScale(currency);
  if (typeof input !== 'string' || input.trim() !== input || !/^\d{1,8}(?:\.\d{1,2})?$/.test(input) ||
      (input.split('.')[1]?.length ?? 0) > scale) {
    throw new RangeError(`Use a positive decimal string with at most ${scale} fractional digits and eight whole digits`);
  }
  const amount = decimal(input);
  if (amount.lte(0) || amount.gt(maximumAmount)) throw new RangeError('Amount is outside the positive transaction range');
  return amount;
}

export const add = (a, b) => decimal(a).plus(decimal(b));
export const subtract = (a, b) => decimal(a).minus(decimal(b));
export const compare = (a, b) => decimal(a).comparedTo(decimal(b));
export const sum = values => values.reduce(add, new Decimal(0));

export function serializeAmount(amount, currency) {
  validateScale(amount, currency);
  return decimal(amount).toFixed(currencyScale(currency));
}

export function roundAmount(amount, currency) {
  if (typeof amount !== 'string' || amount.trim() !== amount || !/^-?\d{1,30}(?:\.\d{1,18})?$/.test(amount)) {
    throw new RangeError('Use a finite decimal string for rounding');
  }
  return new Decimal(amount).toFixed(currencyScale(currency));
}

// Percentage results are rounded once to four decimal places. An absent ratio is null.
export function percentage(part, whole) {
  const denominator = decimal(whole);
  return denominator.isZero() ? null : decimal(part).times(100).div(denominator).toFixed(4);
}

export function totalsByCurrency(groups) {
  const totals = new Map();
  for (const { currency, kind, amount, count } of groups) {
    currencyScale(currency);
    if (kind !== 'income' && kind !== 'expense') throw new RangeError('Unknown transaction type');
    const total = totals.get(currency) ?? { currency, income: '0', expense: '0', count: 0 };
    total[kind] = add(total[kind], amount);
    total.count += count;
    totals.set(currency, total);
  }
  return [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)).map(total => ({
    currency: total.currency,
    income: serializeAmount(total.income, total.currency),
    expenses: serializeAmount(total.expense, total.currency),
    netCashFlow: serializeAmount(subtract(total.income, total.expense), total.currency),
    count: total.count
  }));
}
