export const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
export function quantile(sorted, ratio) {
  return sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];
}
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const methods = {
  historical_mean: { minimum: 28, fit: values => constant(average(values)) },
  rolling_median: { minimum: 28, fit: values => constant(median(values.slice(-28))) },
  seasonal_naive_7: {
    minimum: 56, fit: values => {
      const week = values.slice(-7);
      return offset => week[offset % 7];
    }
  },
  damped_trend: {
    minimum: 56, fit: values => {
      const level = average(values.slice(-14));
      const prior = average(values.slice(-28, -14));
      return offset => Math.max(0, level + (level - prior) * Math.min(2, (offset + 1) / 28));
    }
  }
};
const constant = value => () => value;
export const methodNames = Object.keys(methods);

export function predict(method, values, days) {
  if (values.length < methods[method].minimum) return null;
  const estimate = methods[method].fit(values);
  return Array.from({ length: days }, (_, offset) => Math.round(estimate(offset)));
}

const sum = values => values.reduce((total, value) => total + value, 0);

export function historicalOrigins(length, offset, days, minimum, stride = 7) {
  const origins = [];
  for (let end = length - (offset + days); end >= minimum && origins.length < 12; end -= stride) origins.push(end);
  return origins.reverse();
}

function residuals(name, values, origins, offset, days) {
  return origins.map(end => {
    const expected = predict(name, values.slice(0, end), days + offset);
    return sum(values.slice(end + offset, end + offset + days)) - sum(expected.slice(offset));
  });
}

// Origin-aligned errors remain in minor units. For each forecast, compare candidates on identical cutoffs.
export function fitForecast(values, { days, offset = 0, minimum = 28, fixedMethod, dailyIntervals = false } = {}) {
  if (values.length < minimum || !values.every(Number.isSafeInteger)) return null;
  const eligible = methodNames.filter(name => values.length >= methods[name].minimum);
  const commonMinimum = Math.max(minimum, ...eligible.map(name => methods[name].minimum));
  const origins = historicalOrigins(values.length, offset, days, commonMinimum);
  let method = fixedMethod ?? 'historical_mean';
  if (!eligible.includes(method)) return null;
  if (!fixedMethod && origins.length >= 4) {
    const scores = eligible.map(name => [name, average(residuals(name, values, origins, offset, days).map(Math.abs))]);
    const base = scores[0][1];
    // Retain the simplest baseline for marginal improvements or when validation is underpowered.
    scores.sort((a, b) => a[1] - b[1]);
    if (scores[0][1] < base * 0.95) method = scores[0][0];
  }
  const daily = predict(method, values, days + offset);
  if (!daily.every(Number.isSafeInteger)) return null;
  return {
    method, daily, origins: origins.length,
    dailyBands: dailyIntervals ? daily.map((_, lead) => errorEnvelope(method, values, lead, 1)) : [],
    horizonBand: errorEnvelope(method, values, offset, days)
  };
}

export function errorEnvelope(method, values, offset, days) {
  const minimum = methods[method].minimum;
  const origins = historicalOrigins(values.length, offset, days, minimum);
  if (origins.length < 8) return null;
  const errors = residuals(method, values, origins, offset, days).sort((a, b) => a - b);
  return { low: Math.min(0, quantile(errors, 0.1)), high: Math.max(0, quantile(errors, 0.9)), samples: errors.length };
}

export function estimateBand(center, errors) {
  return {
    low: errors ? Math.max(0, center + errors.low) : null,
    high: errors ? center + errors.high : null,
    samples: errors?.samples ?? 0
  };
}
