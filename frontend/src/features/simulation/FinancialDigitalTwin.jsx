import { useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../../utils/auth';
import { useLatestRequest } from '../../utils/useLatestRequest';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { Badge, Notice, PageHeading } from '../../components/ui/Elements';
import '../../styles/simulation.css';

const variants = {
  purchase: 'Purchase', expense: 'One-time expense', recurringExpense: 'Recurring expense',
  recurringIncome: 'Recurring income', incomeChange: 'Change income', expenseChange: 'Change rent or expenses',
  allocation: 'Savings or reserve transfer', settleOverdue: 'Settle an overdue item'
};
const reasons = {
  historical_snapshot_unavailable: 'Earlier account snapshots are unavailable. Use today or choose an assumption-only baseline.',
  continuation_required: 'Enter explicit daily income and spending for the period after the first 30 days.',
  continuation_scope_required: 'Confirm that your daily assumptions exclude confirmed scheduled flows.',
  starting_balance_unavailable: 'There is no tracked account balance in this currency. You can enter a hypothetical balance.',
  incomplete_records: 'Unresolved financial records prevent an account-based simulation. Resolve them or use an assumption-only baseline.',
  forecast_history_insufficient: 'There is insufficient tracked income or spending history. Enter explicit daily amounts in assumption-only mode.',
  source_limit: 'The source exceeds this simulator’s safe processing limit.',
  cutoff_changed: 'The UTC date changed. Please reload and run the comparison again.'
};
const utcDay = () => new Date().toISOString().slice(0, 10);
const freshBaseline = () => ({ currency: 'INR', horizon: '30d', mode: 'account', manual: {}, continuation: {}, reserves: {} });
const newAssumption = type => ({ id: crypto.randomUUID().replaceAll('-', ''), type, start: utcDay(),
  operation: type === 'incomeChange' ? 'pause' : 'replace', frequency: type === 'allocation' ? 'ONCE' : 'MONTHLY',
  direction: 'deposit', amount: '' });
const newScenario = (index, type = 'purchase') => ({ name: 'Scenario ' + index, kind: type, assumptions: [newAssumption(type)] });
const omitEmpty = values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '' && value !== undefined));

function toAssumption(item) {
  const { id, type, start, end, amount, frequency, direction, operation, scheduleId, basisPoints, overdueRef } = item;
  if (type === 'settleOverdue') {
    const [key, due] = (overdueRef ?? '').split(':');
    return { id, type, date: start, scheduleId: key, due };
  }
  if (type === 'purchase' || type === 'expense') return { id, type, date: start, amount };
  if (type === 'allocation' || type.startsWith('recurring')) {
    return omitEmpty({ id, type, start, end: frequency === 'ONCE' ? undefined : end, amount, frequency,
      direction: type === 'allocation' ? direction : undefined });
  }
  return omitEmpty({ id, type, start, end, scope: scheduleId ? 'schedule' : 'estimated', scheduleId, operation,
    amount: operation === 'pause' || operation === 'percent' ? undefined : amount,
    basisPoints: operation === 'percent' ? Number(basisPoints) : undefined });
}

function ValueField({ label, value = '', onChange, type = 'text', required = false, ...rest }) {
  return <label>{label}<input value={value} type={type} onChange={event => onChange(event.target.value)}
    required={required} {...rest} /></label>;
}

function Options({ label, value, onChange, options, required = false }) {
  return <label>{label}<select value={value} required={required} onChange={event => onChange(event.target.value)}>
    {options.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
  </select></label>;
}

function CashFields({ legend, values, onChange, showBalance = false }) {
  const keys = [['dailyIncome', 'Daily income'], ['dailyExpense', 'Daily expenses']];
  if (showBalance) keys.unshift(['startingBalance', 'Opening tracked balance']);
  return <fieldset className="simulation-fieldset"><legend>{legend}</legend>
    <div className="simulation-fields">{keys.map(([key, label]) => <ValueField key={key} label={label}
      inputMode="decimal" required value={values[key]} onChange={value => onChange({ ...values, [key]: value })} />)}</div>
    {!showBalance && <label className="simulation-check">
      <input type="checkbox" required checked={values.excludesConfirmed ?? false}
        onChange={event => onChange({ ...values, excludesConfirmed: event.target.checked })} />
      My daily amounts exclude confirmed scheduled income and expenses.
    </label>}
    <p>Enter zero explicitly for any flow you assume will be absent.</p>
  </fieldset>;
}

function AssumptionFields({ item, update, catalog, mode, remove }) {
  const set = key => value => update({ ...item, [key]: value });
  const change = item.type.endsWith('Change');
  const recurring = item.type.startsWith('recurring');
  const allocation = item.type === 'allocation';
  const settle = item.type === 'settleOverdue';
  const endDate = change || recurring || (allocation && item.frequency !== 'ONCE');
  const amount = !settle && (!change || ['increase', 'decrease', 'replace'].includes(item.operation));
  const schedules = (catalog?.schedules ?? []).filter(row => row.kind === (item.type === 'incomeChange' ? 'income' : 'expense'));
  return <fieldset className="simulation-assumption">
    <legend>{variants[item.type]}</legend>
    <div className="simulation-fields">
      <ValueField label={endDate ? 'Effective start' : 'Date'} required type="date" value={item.start} onChange={set('start')} />
      {endDate && <ValueField label="Effective end (optional)" type="date" value={item.end} onChange={set('end')} />}
      {change && <>
        {mode === 'account' && <Options label="Affected flow" value={item.scheduleId ?? ''} onChange={set('scheduleId')}
          options={[['', 'Aggregate estimated flow'], ...schedules.map(row => [row.id, row.name])]} />}
        <Options label="Adjustment" value={item.operation} onChange={set('operation')} options={[
          ['increase', 'Increase by amount'], ['decrease', 'Reduce by amount'], ['replace', 'Replace amount'],
          ['percent', 'Percentage change'], ['pause', 'Interrupt flow']
        ]} />
      </>}
      {change && item.operation === 'percent' && <ValueField label="Change in basis points (100 = 1%)" required
        type="number" step="1" min="-10000" max="100000" value={item.basisPoints} onChange={set('basisPoints')} />}
      {amount && <ValueField label="Amount" inputMode="decimal" required value={item.amount} onChange={set('amount')} />}
      {(recurring || allocation) && <Options label="Frequency" value={item.frequency} onChange={set('frequency')}
        options={allocation ? [['ONCE', 'One time'], ['MONTHLY', 'Monthly']] :
          [['DAILY', 'Daily'], ['WEEKLY', 'Weekly'], ['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']]} />}
      {allocation && <Options label="Transfer direction" value={item.direction} onChange={set('direction')}
        options={[['deposit', 'Into designated reserve'], ['withdraw', 'Out of designated reserve']]} />}
      {settle && <Options label="Overdue item" required value={item.overdueRef ?? ''} onChange={set('overdueRef')}
        options={[['', 'Choose an item'], ...(catalog?.overdue ?? []).map(row => [row.id + ':' + row.due, row.name + ' · ' + row.due])]} />}
    </div>
    {change && !item.scheduleId && <p>Aggregate changes apply on dates with positive estimated activity. Add a recurring flow to model a new source.</p>}
    <button type="button" className="simulation-text-button" onClick={remove}>Remove {variants[item.type].toLowerCase()}</button>
  </fieldset>;
}

function Comparison({ result }) {
  const money = value => value === null ? 'Unavailable' : formatCurrency(value, result.currency);
  const paths = [result.baseline, ...result.scenarios];
  const data = result.baseline.path.map((point, index) => Object.fromEntries([['date', point.date],
    ...paths.map((row, i) => ['path' + i, Number(row.path[index].tracked)])]));
  const colors = ['var(--chart-actual)', 'var(--chart-estimate)', 'var(--chart-third)', 'var(--chart-fourth)'];
  const dashes = ['7 4', undefined, '3 3', '10 3 2 3'];
  const actions = new Map(result.obligations.schedules.map(item => [item.id, item.name]));
  return <section className="simulation-results" aria-labelledby="comparison-heading" tabIndex="-1">
    <h2 id="comparison-heading">Baseline and scenario comparison</h2>
    <div><Badge tone="intelligence">Conditional estimate</Badge></div>
    <p>{result.currency} · {formatDate(result.asOf)} to {formatDate(result.end)} · {
      result.source.quality.status === 'assumption_only' ? 'Assumption-only baseline'
        : result.source.quality.status === 'partial' ? 'Partial account evidence' : 'Account snapshot'}</p>
    <p>Opening tracked balance {money(result.source.startingBalance)}.
      {result.source.forecastThrough && <> P4 forecast through {formatDate(result.source.forecastThrough)}.</>}
      {result.assumptions.continuation && <> Later daily assumptions are {money(result.assumptions.continuation.dailyIncome)} income and {money(result.assumptions.continuation.dailyExpense)} expenses, plus confirmed dated flows.</>}
    </p>
    <figure className="simulation-figure mm-chart">
      <figcaption>Estimated tracked closing balance by day</figcaption>
      <div className="simulation-plot" role="img" aria-label="Baseline and scenario estimated tracked balances. Exact summaries follow the chart.">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 14, left: 8, bottom: 0 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="date" minTickGap={35} tickFormatter={date => date.slice(5)} />
            <YAxis width={80} tickFormatter={value => Intl.NumberFormat('en', { notation: 'compact' }).format(value)} />
            <Tooltip labelFormatter={date => formatDate(date)} formatter={value => formatCurrency(value, result.currency)} />
            <Legend />
            {result.assumptions.threshold !== null && result.baseline.summary.thresholdBasis === 'tracked' &&
              <ReferenceLine y={Number(result.assumptions.threshold)} stroke="var(--warning)" strokeDasharray="4 4" />}
            {paths.map((row, index) => <Line key={index} dataKey={'path' + index} name={row.name}
              stroke={colors[index]} strokeWidth={2} dot={false} strokeDasharray={dashes[index]} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
    <div className="simulation-cards">{paths.map((row, index) => <article className="simulation-card" key={index}>
      <h3>{row.name}</h3><strong data-testid={index === 0 ? 'simulation-baseline' : 'simulation-closing'}>{money(row.summary.closing)}</strong>
      {index > 0 && <p>{money(row.closingDifference)} versus baseline</p>}
      <dl>
        <div><dt>Minimum tracked balance</dt><dd>{money(row.summary.minimum)}</dd></div>
        <div><dt>First tracked shortfall</dt><dd>{row.summary.shortfall ? formatDate(row.summary.shortfall) : 'None in horizon'}</dd></div>
        <div><dt>Closing spendable cash</dt><dd>{money(row.summary.finalSpendable)}</dd></div>
        {result.assumptions.initialSpendable !== null && <div><dt>First spendable shortfall</dt>
          <dd>{row.summary.spendableShortfall ? formatDate(row.summary.spendableShortfall) : 'None in horizon'}</dd></div>}
        <div><dt>Designated reserve</dt><dd>{money(row.summary.finalReserve)}</dd></div>
        {row.summary.reserveFundingGap !== null && <>
          <div><dt>Backed reserve</dt><dd>{money(row.summary.backedReserve)}</dd></div>
          <div><dt>Unfunded reserve at close</dt><dd>{money(row.summary.reserveFundingGap)}</dd></div>
        </>}
        <div><dt>First reserve threshold breach</dt><dd>{result.assumptions.threshold === null ? 'Threshold unset'
          : row.summary.thresholdDate ? formatDate(row.summary.thresholdDate) : 'None in horizon'}</dd></div>
        <div><dt>Savings goal</dt><dd>{row.summary.goalDate ? formatDate(row.summary.goalDate) +
          (row.summary.goalMetAtClose ? '' : ' · Below goal at close')
          : row.summary.goalStatus === 'not_requested' ? 'Goal unset' : 'Not reached in horizon'}</dd></div>
      </dl>
      {row.summary.unmatchedAllocations > 0 && <p>Skipped reserve transfers without sufficient funds.</p>}
      {(row.purchases?.length > 0 || row.effects?.length > 0) && <details><summary>Assumptions and their effects</summary><ul>
        {row.purchases?.map(item => <li key={item.id}>{formatDate(item.date)} purchase · modeled tracked balance {money(item.before)} before the purchase and {money(item.after)} after.</li>)}
        {row.effects?.filter(item => item.type !== 'purchase').map(item => <li key={item.id}>{variants[item.type]}
          {item.scheduleId && actions.has(item.scheduleId) ? ' · ' + actions.get(item.scheduleId) : ''}
          {' · '}{item.start === item.end ? formatDate(item.start) : formatDate(item.start) + ' to ' + formatDate(item.end)}
          {item.amount !== undefined && <> · {money(item.amount)} assumed</>}
          {item.basisPoints !== undefined && <> · {item.basisPoints / 100}% change</>}
          {' · '}{item.applied} applied, {item.skipped} skipped. Income {money(item.incomeDelta)}, expenses {money(item.expenseDelta)}, reserve {money(item.reserveDelta)}.</li>)}
      </ul></details>}
    </article>)}</div>
    <details open><summary>Confirmed schedules and overdue items</summary>
      {result.obligations.schedules.length ? <ul>{result.obligations.schedules.map(item => <li key={item.id}>{item.name}
        {' · '}{item.occurrences} occurrence{item.occurrences === 1 ? '' : 's'} · {money(item.total)} {item.kind === 'income' ? 'in' : 'out'}</li>)}</ul>
        : <p>No confirmed schedule flows in this baseline.</p>}
      {result.obligations.overdue.length > 0 && <><p>Overdue items are excluded unless you add an explicit settlement.</p>
        <ul>{result.obligations.overdue.map(item => <li key={item.id + item.due}>{item.name} · {formatDate(item.due)} · {money(item.amount)}</li>)}</ul></>}
    </details>
    <details><summary>Data completeness and limitations</summary>
      {result.source.quality.status === 'partial' && <p>Unassigned records: {result.source.quality.unassigned}.
        Unresolved schedules: {result.source.quality.unresolvedSchedules}. Archived-account schedules: {result.source.quality.archivedSchedules}.</p>}
      <p>{result.assumptions.initialSpendable === null
        ? 'Designated reserve backing is measured against tracked funds. Spendable cash is unknown.'
        : 'Reserve backing uses your assumed liquid funds. Unfunded reserves remain earmarked.'}</p>
      <p>{result.assumptions.threshold === null ? 'No reserve threshold was supplied.'
        : 'Reserve threshold ' + money(result.assumptions.threshold) + ' on ' +
          (result.baseline.summary.thresholdBasis === 'tracked' ? 'the tracked balance.' : 'the assumed spendable balance.')}</p>
      <ul>{result.limitations.map(note => <li key={note}>{note}</li>)}</ul>
    </details>
  </section>;
}

export default function FinancialDigitalTwin() {
  const [baseline, setBaseline] = useState(freshBaseline);
  const [scenarios, setScenarios] = useState(() => [newScenario(1)]);
  const [catalog, setCatalog] = useState(null);
  const [state, setState] = useState(null);
  const [needsRun, setNeedsRun] = useState(false);
  const { start, cancel } = useLatestRequest();
  const clear = (edited = true) => {
    cancel();
    setState(null);
    if (!edited) setNeedsRun(false);
    else if (state?.result || state?.pending) setNeedsRun(true);
  };
  const changeBaseline = (key, value) => {
    clear();
    if (key === 'mode' || key === 'currency') {
      setCatalog(null);
      setScenarios(rows => rows.map(row => ({ ...row, kind: row.kind === 'settleOverdue' ? 'purchase' : row.kind, assumptions: row.assumptions
        .filter(item => item.type !== 'settleOverdue').map(item => ({ ...item, scheduleId: undefined })) })));
    }
    setBaseline({ ...baseline, [key]: value });
  };
  const changeScenarios = rows => { clear(); setScenarios(rows); };
  const changeScenario = (index, value) => changeScenarios(scenarios.map((row, i) => i === index ? value : row));
  const extended = ['90d', '12m'].includes(baseline.horizon);
  const addScenario = () => {
    const next = [1, 2, 3].find(number => !scenarios.some(row => row.name === 'Scenario ' + number));
    changeScenarios([...scenarios, newScenario(next)]);
  };
  const run = async payload => {
    const { signal, isCurrent } = start();
    setNeedsRun(false);
    setState({ pending: true, payload });
    try {
      const response = await apiRequest('/api/simulations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal
      });
      const data = await response.json().catch(() => null);
      if (!isCurrent()) return;
      if (!response.ok || !data) {
        const message = response.status === 429 ? 'Simulation request limit reached. Try again in a minute.'
          : response.status === 409 ? data?.error ?? 'The browser session changed.'
            : response.status >= 500 ? 'The simulation is temporarily unavailable.'
              : (data?.error ?? 'Check the simulation inputs.') + (data?.field ? ' Check ' + data.field + '.' : '');
        setState({ error: message, payload });
      } else {
        setState({ result: data, payload });
        if (data.obligations && baseline.mode === 'account') setCatalog(data.obligations);
      }
    } catch {
      if (isCurrent()) setState({ error: 'The simulation could not be loaded.', payload });
    }
  };
  const submit = event => {
    event.preventDefault();
    const { currency, mode, horizon, reserves, manual, continuation } = baseline;
    run({ currency, mode, horizon, reserves: omitEmpty(reserves),
      scenarios: scenarios.map(row => ({ name: row.name, assumptions: row.assumptions.map(toAssumption) })),
      ...(mode === 'assumptions' && { manual }), ...(mode === 'account' && extended && { continuation }) });
  };
  return <div className="simulation-workspace">
    <PageHeading title="Financial Digital Twin" subtitle="Compare how purchases, income changes, bills, or reserve contributions could affect your tracked balance." />
    {needsRun && <Notice tone="warning" status>Inputs changed. Run the comparison to see updated results.</Notice>}
    <form onSubmit={submit} className="simulation-form">
      <fieldset className="simulation-fieldset">
        <legend>Baseline</legend><div className="simulation-fields">
          <Options label="Source" value={baseline.mode} onChange={value => changeBaseline('mode', value)}
            options={[['account', 'Tracked accounts and P4 forecast'], ['assumptions', 'Assumption-only baseline']]} />
          <Options label="Currency" value={baseline.currency} onChange={value => changeBaseline('currency', value)}
            options={['INR', 'USD', 'EUR', 'JPY'].map(value => [value, value])} />
          <Options label="Horizon" value={baseline.horizon} onChange={value => changeBaseline('horizon', value)}
            options={ [['7d', 'Next 7 days'], ['30d', 'Next 30 days'], ['next-month', 'Through next calendar month'],
              ['90d', '90 days with assumptions'], ['12m', '12 months with assumptions']] } />
        </div>
      </fieldset>
      {baseline.mode === 'assumptions' && <CashFields legend="Hypothetical opening and daily flows" showBalance
        values={baseline.manual} onChange={value => changeBaseline('manual', value)} />}
      {baseline.mode === 'account' && extended && <CashFields legend="Daily assumptions after 30 days"
        values={baseline.continuation} onChange={value => changeBaseline('continuation', value)} />}
      <fieldset className="simulation-fieldset"><legend>Runway and savings (optional)</legend>
        <div className="simulation-fields">{[['initialSpendable', 'Starting spendable cash'], ['initial', 'Initial designated reserve'],
          ['threshold', 'Minimum reserve threshold'], ['goal', 'Designated savings goal']].map(([key, label]) =>
          <ValueField key={key} label={label} inputMode="decimal" value={baseline.reserves[key]}
            onChange={value => changeBaseline('reserves', { ...baseline.reserves, [key]: value })} />)}</div>
        <p>Supply starting spendable cash to estimate liquid runway. Without it, thresholds refer to the tracked balance.</p>
      </fieldset>
      {scenarios.map((row, index) => <fieldset className="simulation-fieldset simulation-scenario" key={index}>
        <legend>Scenario {index + 1}</legend>
        <div className="simulation-fields">
          <ValueField label="Scenario name" value={row.name} required maxLength={60} onChange={value => changeScenario(index, { ...row, name: value })} />
          <Options label="Assumption template" value={row.kind} onChange={value => changeScenario(index, { ...row, kind: value })}
            options={Object.entries(variants).filter(([type]) => type !== 'settleOverdue' || baseline.mode === 'account' && catalog?.overdue.length)} />
          <button type="button" disabled={row.assumptions.length >= 8} onClick={() => changeScenario(index,
            { ...row, assumptions: [...row.assumptions, newAssumption(row.kind)] })}>Add assumption</button>
          {scenarios.length > 1 && <button type="button" onClick={() => changeScenarios(scenarios.filter((_, i) => i !== index))}>
            Remove scenario</button>}
        </div>
        {row.assumptions.map(item => <AssumptionFields key={item.id} item={item} catalog={catalog} mode={baseline.mode}
          update={value => changeScenario(index, { ...row, assumptions: row.assumptions.map(other => item.id === other.id ? value : other) })}
          remove={() => changeScenario(index, { ...row, assumptions: row.assumptions.filter(other => other.id !== item.id) })} />)}
        {row.assumptions.length === 0 && <p>This scenario repeats the baseline. Run it to see the current schedules and select a replacement.</p>}
      </fieldset>)}
      <div className="simulation-actions">
        <button className="simulation-primary" type="submit" disabled={state?.pending}>Run comparison</button>
        <button type="button" disabled={scenarios.length >= 3} onClick={addScenario}>Add scenario</button>
        <button type="button" onClick={() => { clear(false); setBaseline(freshBaseline()); setScenarios([newScenario(1)]); setCatalog(null); }}>Reset</button>
      </div>
    </form>
    {state?.pending && <p role="status">Running the comparison…</p>}
    {state?.error && <div role="alert" className="simulation-notice"><p>{state.error}</p>
      <button type="button" onClick={() => run(state.payload)}>Retry</button></div>}
    {state?.result?.status === 'unavailable' && <p role="status" className="simulation-notice">
      {reasons[state.result.reason] ?? 'The simulation is unavailable.'}</p>}
    {state?.result?.status === 'ready' && <Comparison result={state.result} />}
  </div>;
}
