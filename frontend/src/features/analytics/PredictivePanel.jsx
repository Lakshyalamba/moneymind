import { useEffect, useState, useSyncExternalStore } from 'react';
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest, browserAuth } from '../../utils/auth';
import { useLatestRequest } from '../../utils/useLatestRequest';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { Badge } from '../../components/ui/Elements';
import '../../styles/predictive.css';

const reasonLabels = {
  no_history: 'No recorded transactions in this currency.',
  short_history: 'Add at least 28 days of recorded history for a forecast.',
  sparse_activity: 'A forecast needs expenses recorded on at least six separate days.',
  incomplete_records: 'Resolve unreconciled records before forecasting this currency.',
  no_tracked_accounts: 'Add a tracked account to estimate future balances.',
  sparse_tracked_nonrecurring_activity: 'A balance forecast needs more non-recurring income and spending on tracked accounts.',
  cutoff_changed: 'The UTC date changed during the request. Reload the forecast.',
  source_limit: 'This history exceeds the safe processing limit.',
  historical_snapshot_unavailable: 'Forecasts are available for the current UTC snapshot.'
};
const methods = {
  historical_mean: 'Historical mean', rolling_median: 'Rolling median',
  seasonal_naive_7: 'Same weekday last week', damped_trend: 'Damped trend'
};
const dateLabel = value => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(value);
const asTime = date => Date.parse(date + 'T00:00:00Z');

function SpendingChart({ data, currency }) {
  const recorded = data.history.daily.map(row => ({
    day: asTime(row.date), recorded: row.expense === null ? null : Number(row.expense)
  }));
  const forecast = (data.expense.daily ?? []).map(row => ({
    day: asTime(row.date), forecast: Number(row.estimate),
    band: row.lower === null ? undefined : [Number(row.lower), Number(row.upper)]
  }));
  if (!recorded.some(row => row.recorded !== null)) return null;
  return (
    <figure className="predictive-chart mm-chart">
      <figcaption>Daily spending in {currency}</figcaption>
      <p className="chart-description">Solid line shows recorded activity. Dashed line shows estimated spending.</p>
      <div className="predictive-plot" role="img" aria-label={'Daily recorded spending and forecast ranges in ' + currency}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={[...recorded, ...forecast]} margin={{ top: 8, right: 12, bottom: 0, left: 5 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="day" type="number" domain={['dataMin', 'dataMax']} tickFormatter={dateLabel} tickMargin={7} />
            <YAxis width={70} tickFormatter={value => Intl.NumberFormat('en', { notation: 'compact' }).format(value)} />
            <Tooltip labelFormatter={dateLabel} formatter={value => Array.isArray(value)
              ? value.map(amount => formatCurrency(amount, currency)).join(' – ') : formatCurrency(value, currency)} />
            <Legend />
            {forecast.some(row => row.band) && <Area dataKey="band" name="Observed error range"
              fill="var(--chart-band)" stroke="var(--chart-estimate)" strokeWidth={1} isAnimationActive={false} />}
            <Line dataKey="recorded" name="Recorded" stroke="var(--chart-actual)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="forecast" name="Estimated" stroke="var(--chart-estimate)" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

export default function PredictivePanel() {
  const [currency, setCurrency] = useState('INR');
  const [horizon, setHorizon] = useState('30d');
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState(null);
  const { start, cancel } = useLatestRequest();
  const generation = useSyncExternalStore(browserAuth.subscribe, browserAuth.getGeneration);
  const identity = generation + ':' + currency + ':' + horizon + ':' + revision;
  const current = state?.identity === identity ? state : null;

  useEffect(() => {
    const { signal, isCurrent } = start();
    const run = async () => {
      try {
        const query = new URLSearchParams({ currency, horizon });
        const response = await apiRequest('/api/predictive?' + query, { signal });
        const data = response.ok ? await response.json() : null;
        if (isCurrent()) setState({ identity, data, status: response.status });
      } catch {
        if (isCurrent()) setState({ identity, status: 0 });
      }
    };
    run();
    return cancel;
  }, [currency, horizon, identity, start, cancel]);

  const data = current?.data;
  const amounts = amount => formatCurrency(amount, currency);
  return (
    <section className="predictive-panel" id="predictive" tabIndex={-1} aria-labelledby="predictive-title" aria-busy={!current}>
      <header className="predictive-heading">
        <div><h2 id="predictive-title">Predictive intelligence</h2>
          <Badge tone="intelligence">Forecast</Badge>
          {data?.source && <p>As of {formatDate(data.asOf)} · {data.source.observations} observed days</p>}
        </div>
        <div className="predictive-filters">
          <label>Currency<select value={currency} onChange={event => setCurrency(event.target.value)}>
            {['INR', 'USD', 'EUR', 'JPY'].map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Horizon<select value={horizon} onChange={event => setHorizon(event.target.value)}>
            <option value="7d">Next 7 days</option>
            <option value="30d">Next 30 days</option>
            <option value="next-month">Next calendar month</option>
          </select></label>
        </div>
      </header>
      {!current ? <p role="status">Loading forecast…</p> : !data ? (
        <div role="status" className="predictive-notice">
          <p>{current.status === 429 ? 'Forecast request limit reached. Try again in a minute.'
            : 'Forecasts are temporarily unavailable.'}</p>
          <button type="button" onClick={() => setRevision(value => value + 1)}>Retry</button>
        </div>
      ) : !data.expense ? <p role="status">{reasonLabels[data.reason] ?? 'A forecast is unavailable.'}</p> : (
        <>
          <div className="predictive-metrics">
            <div><h3>Estimated spending</h3>
              {data.expense.status === 'ready' ? <>
                <strong data-testid="predictive-estimate">{amounts(data.expense.estimate)}</strong>
                <p>{methods[data.expense.method]} · {data.expense.lower === null ? 'Full-horizon range unavailable'
                  : amounts(data.expense.lower) + ' – ' + amounts(data.expense.upper)}</p>
              </> : <p>{reasonLabels[data.expense.reason]}</p>}
            </div>
            <div><h3>Estimated tracked closing balance</h3>
              {data.cash.status !== 'insufficient_data' ? <>
                <strong>{amounts(data.cash.estimatedClosingBalance)}</strong>
                <p>{amounts(data.cash.estimatedNet)} estimated net through {formatDate(data.window.end)}</p>
                {data.cash.status === 'partial' && <p>Some activity falls outside tracked cash flow.</p>}
              </> : <p>{reasonLabels[data.cash.reason]}</p>}
            </div>
            <div><h3>Confirmed upcoming</h3>
              <strong>{amounts(data.obligations.expense)} out</strong><p>{amounts(data.obligations.income)} in</p>

            </div>
          </div>
          {data.obligations.overdueCount > 0 && <div className="predictive-overdue">
            <h3>Overdue scheduled activity</h3>
            <p>These items are excluded from the estimated closing balance. Review the full backlog under Recurring.</p>
            <ul>{data.obligations.overdue.map(item => <li key={item.id + item.due}>{item.name}
              {' · '}{formatDate(item.due)}{' · '}{amounts(item.amount)} {item.kind === 'income' ? 'in' : 'out'}</li>)}</ul>
            <p>Showing the earliest pending item per schedule, up to 12 schedules.</p>
          </div>}
          <SpendingChart data={data} currency={currency} />
          {data.obligations.items.length > 0 && <details><summary>Upcoming schedule dates</summary>
            <ul>{data.obligations.items.map(item => <li key={item.id + item.due}>{item.name} · {formatDate(item.due)}
              {' · '}{amounts(item.amount)} {item.kind === 'income' ? 'in' : 'out'}</li>)}</ul>
            {data.obligations.count > data.obligations.items.length && <p>Showing the earliest 12 scheduled items.</p>}
          </details>}
          <div className="predictive-insights"><h3>Unusual activity</h3>
            {data.anomalies.status !== 'ready' ? <p>{reasonLabels[data.anomalies.reason] ?? 'More recorded history is needed.'}</p>
              : data.anomalies.items.length === 0 ? <p>No unusually high activity in the last seven complete days.</p> : (
                <ul>{data.anomalies.items.map(item => <li key={JSON.stringify([item.type, item.date, item.category, item.evidence])}>
                  <strong>{item.category ? item.category + ' · ' : ''}{formatDate(item.date)}</strong>
                  <p>{item.explanation} {item.type === 'transaction_frequency'
                    ? item.observed + ' transactions' : amounts(item.observed)}. Usual range{' '}
                    {item.type === 'transaction_frequency' ? item.range.low + '–' + item.range.high : amounts(item.range.low) + ' – ' + amounts(item.range.high)}.</p>
                </li>)}</ul>
              )}
          </div>
          <details><summary>Forecast limitations</summary><ul>{data.limitations.map(note => <li key={note}>{note}</li>)}</ul></details>
        </>
      )}
    </section>
  );
}
