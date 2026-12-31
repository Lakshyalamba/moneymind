import { Badge, PageHeading } from '../../components/ui/Elements';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAccountChoices, useLedgerAction, useLedgerRead, utcToday } from '../accounts/ledgerClient';
import '../accounts/accounts.css';
import './recurrence.css';

const frequencies = { DAILY: 'Daily', WEEKLY: 'Weekly', MONTHLY: 'Monthly', YEARLY: 'Yearly' };
const exact = (currency, amount) => `${currency} ${amount}`;
const jobText = {
  PENDING: 'Pending', RUNNING: 'Processing', RETRY: 'Waiting to retry', SUCCEEDED: 'Completed',
  CANCELLED: 'Cancelled', DEAD: 'Failed'
};
const statusText = { ACTIVE: 'Active', PAUSED: 'Paused', ENDED: 'Ended' };

function tomorrow() {
  const date = new Date(utcToday() + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function ReadState({ result, name }) {
  return result.error ? <p role="alert">{result.error}</p> :
    !result.data ? <p role="status">Loading {name}…</p> : null;
}

function Pages({ page, choose, data, label }) {
  if (!data?.hasMore && page === 1) return null;
  return <nav className="ledger-paging" aria-label={label}>
    <button type="button" disabled={page === 1} onClick={() => choose(page - 1)}>Previous</button>
    <span>Page {page}</span>
    <button type="button" disabled={!data?.hasMore} onClick={() => choose(page + 1)}>Next</button>
  </nav>;
}

function RequestForm({ path, method, build, finished, label, children, unavailable }) {
  const action = useLedgerAction();
  return <form className="ledger-form" onSubmit={event => {
    event.preventDefault();
    if (unavailable) return;
    void action.submit(path, build(new FormData(event.currentTarget)), finished, method);
  }}>
    {children}
    {action.error && <p role="alert">{action.error}</p>}
    <div className="ledger-actions">
      <button type="submit" disabled={unavailable || action.pending}>{action.pending ? 'Saving…' : label}</button>
    </div>
  </form>;
}

function AccountPicker({ accounts, accountId, setAccountId, currency }) {
  return <label>Financial account
    <select name="accountId" required value={accountId} onChange={e => setAccountId(e.target.value)}>
      <option value="">Choose an account</option>
      {accounts.filter(a => !currency || a.currency === currency).map(a =>
        <option value={a.id} key={a.id}>{a.name} ({a.currency})</option>
      )}
    </select>
  </label>;
}

function ScheduleForm({ subscription, accounts, schedule, legacy, done }) {
  const [accountId, setAccountId] = useState(schedule?.accountId ?? '');
  const [currency, setCurrency] = useState(schedule?.currency ?? '');
  const [frequency, setFrequency] = useState(schedule?.frequency ?? 'MONTHLY');
  const editing = Boolean(schedule);
  const account = accounts.find(a => a.id === accountId);
  const startField = editing ? 'anchorDate' : 'startDate';
  const path = schedule ? '/api/recurring/' + schedule.id :
    legacy ? '/api/recurring/legacy/' + legacy.id + '/resolve' : '/api/recurring';
  function payload(form) {
    const fields = Object.fromEntries(form);
    const details = {
      name: fields.name, category: fields.category, amount: fields.amount, description: fields.description,
      provider: subscription ? fields.provider || null : null, accountId, frequency, endDate: fields.endDate || null
    };
    if (editing) return {
      ...details, version: schedule.version, ...(fields.anchorDate && { anchorDate: fields.anchorDate })
    };
    return {
      ...details, subscription, currency, startDate: fields.startDate, kind: subscription ? 'expense' : fields.kind,
      ...(legacy && { confirmed: form.has('confirmed') })
    };
  }
  return <RequestForm path={path} method={editing ? 'PUT' : 'POST'} build={payload} finished={done}
    label={editing ? 'Save schedule' : legacy ? 'Confirm and activate' : 'Create schedule'}
    unavailable={!account || (!editing && !currency)}>
    {legacy && <p>The original record stays in history. Confirm the denomination and choose the first future occurrence you know was never posted.</p>}
    <div className="ledger-fields">
      <label>Name<input name="name" defaultValue={schedule?.name ?? legacy?.name ?? ''} required maxLength={100} /></label>
      {!editing && <label>Currency
        <select name="currency" required value={currency} onChange={e => { setCurrency(e.target.value); setAccountId(''); }}>
          <option value="">Confirm currency</option>
          {['INR','USD','EUR','JPY'].map(code => <option key={code}>{code}</option>)}
        </select>
      </label>}
      <AccountPicker accounts={accounts} accountId={accountId} setAccountId={setAccountId} currency={currency} />
      <label>Amount {currency && '(' + currency + ')'}
        <input name="amount" defaultValue={schedule?.amount ?? ''} inputMode="decimal" required />
      </label>
      {!editing && !subscription && <label>Kind<select name="kind"><option value="expense">Expense</option><option value="income">Income</option></select></label>}
      <label>Category<input name="category" defaultValue={schedule?.category ?? legacy?.category ?? (subscription ? 'Subscriptions' : '')} maxLength={100} required /></label>
      <label>Frequency<select name="frequency" value={frequency} onChange={e => setFrequency(e.target.value)}>
        {Object.entries(frequencies).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
      </select></label>
      <label>{editing ? 'New first date (only to reset the anchor)' : 'First occurrence date'}
        <input type="date" name={startField} min={editing || legacy ? tomorrow() : undefined}
          defaultValue={editing ? undefined : legacy ? tomorrow() : utcToday()}
          required={!editing || frequency !== schedule.frequency} />
      </label>
      <label>End date (inclusive)<input type="date" name="endDate" defaultValue={schedule?.endDate ?? ''} /></label>
      {subscription && <label>Provider<input name="provider" defaultValue={schedule?.provider ?? legacy?.provider ?? ''} maxLength={100} /></label>}
      <label>Description<input name="description" defaultValue={schedule?.description ?? legacy?.notes ?? ''} maxLength={1000} /></label>
    </div>
    {legacy && <label><input type="checkbox" name="confirmed" required /> I verified the account, currency, and first eligible date. Leave earlier activity untouched.</label>}
  </RequestForm>;
}

function ScheduleDetails({ schedule, accounts, revision, changed }) {
  const [page, setPage] = useState(1);
  const action = useLedgerAction();
  const history = useLedgerRead('/api/recurring/' + schedule.id + '/occurrences?page=' + page, revision);
  const jobs = useLedgerRead('/api/processing/jobs?scheduleId=' + schedule.id, revision);
  const latestJob = jobs.data?.items[0];
  const prefix = '/api/recurring/' + schedule.id;
  const account = accounts.find(row => row.id === schedule.accountId);
  const send = (path, payload, message) => void action.submit(path, payload, result => changed(message(result)));
  return <section className="ledger-card" aria-label="Schedule details">
    <h2>{schedule.name}</h2>
    <p>{exact(schedule.currency, schedule.amount)} · {frequencies[schedule.frequency]} · {statusText[schedule.status]}</p>
    <p>Next due {schedule.nextDue ?? '—'}. Anchor {schedule.anchorDate}.{schedule.backlog && ' Unposted activity remains.'}</p>
    {schedule.endReason && <p>Ended: {schedule.endReason}{schedule.unprocessedFrom && ' · Unposted from ' + schedule.unprocessedFrom}</p>}
    {schedule.status !== 'ENDED' && !account && <p role="status">The linked account is unavailable. Reactivate it or choose an eligible replacement. The due date is preserved.</p>}
    {schedule.status !== 'ENDED' && <>
      <div className="ledger-actions">
        <button type="button" disabled={action.pending} onClick={() => send(prefix + (schedule.status === 'PAUSED' ? '/resume' : '/pause'),
          { version: schedule.version }, () => schedule.status === 'PAUSED' ? 'Schedule resumed. Paused occurrences remain due.' : 'Schedule paused. Unposted dates are retained.')}>
          {schedule.status === 'PAUSED' ? 'Resume schedule' : 'Pause schedule'}
        </button>
        <button type="button" disabled={action.pending || !schedule.backlog || !account || schedule.status !== 'ACTIVE'}
          onClick={() => send('/api/recurring/process', { scheduleId: schedule.id },
            result => `Recorded ${result.posted.length} ${result.posted.length === 1 ? 'occurrence' : 'occurrences'}.${result.backlog ? ' More activity remains due.' : ''}`)}>
          Record due occurrences
        </button>
      </div>
      <p>This records up to three due items in MoneyMind. It does not initiate payments.</p>
      {action.error && <p role="alert">{action.error}</p>}
      {!schedule.backlog && <details className="ledger-correction"><summary>Edit future schedule</summary>
        <ScheduleForm key={schedule.version} accounts={accounts} subscription={schedule.subscription} schedule={schedule}
          done={() => changed('Future schedule updated.')} />
      </details>}
      {!account && <details className="ledger-correction"><summary>Choose a replacement account</summary>
        <RequestForm path={prefix} method="PUT" label="Repair account"
          build={fields => ({ version: schedule.version, accountId: fields.get('replacement'), repairAccount: true })}
          finished={() => changed('Account repaired. Unposted dates were retained.')}>
          <label>Replacement account<select name="replacement" required defaultValue="">
            <option value="">Choose account</option>
            {accounts.filter(a => a.currency === schedule.currency).map(a =>
              <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
          </select></label>
        </RequestForm>
      </details>}
      <details className="ledger-correction"><summary>End schedule</summary>
        <RequestForm path={prefix + '/end'} label="End schedule"
          build={fields => ({ version: schedule.version, reason: fields.get('reason'), forfeitBacklog: fields.has('forfeitBacklog') })}
          finished={() => changed('Schedule ended. Posted history was retained.')}>
          <label>Reason<input name="reason" required maxLength={500} /></label>
          {schedule.backlog && <label><input name="forfeitBacklog" type="checkbox" required /> Leave existing due occurrences unposted.</label>}
        </RequestForm>
      </details>
    </>}
    <h3>Background processing</h3>
    <ReadState result={jobs} name="background activity" />
    {jobs.data && <p role="status">{latestJob ? jobText[latestJob.state] : 'No background runs yet'}
      {latestJob?.state === 'SUCCEEDED' && ` · ${latestJob.resultCount} recorded`}
      {latestJob?.reason === 'account_archived' && ' · Reactivate the linked account or choose a replacement.'}
    </p>}
    <button type="button" onClick={() => changed('')}>Refresh schedule and history</button>
    <h3>Occurrence history</h3>
    <ReadState result={history} name="occurrence history" />
    {history.data?.items.length === 0 && <p>No recorded occurrences.</p>}
    <ul className="ledger-list">{history.data?.items.map(row => <li key={row.scheduledDate}>
      <strong>{row.scheduledDate}</strong><span>{exact(row.currency, row.amount)} · {row.kind}</span>
      <span>{row.reversed ? 'Reversed' : 'Recorded'} · {row.processedAt.slice(0, 10)} UTC</span>
    </li>)}</ul>
    <Pages page={page} choose={setPage} data={history.data} label="Occurrence history pages" />
  </section>;
}

export default function RecurrenceScreen({ subscription }) {
  const [revision, setRevision] = useState(0);
  const [page, choose] = useState(1);
  const [previewPage, choosePreview] = useState(1);
  const [legacyPage, chooseLegacy] = useState(1);
  const [selected, select] = useState('');
  const [message, notify] = useState('');
  const [form, reset] = useState(0);
  const choices = useAccountChoices(true, revision);
  const filter = 'isSubscription=' + subscription;
  const list = useLedgerRead('/api/recurring?' + filter + '&page=' + page, revision);
  const upcoming = useLedgerRead('/api/recurring/upcoming?' + filter + '&page=' + previewPage, revision);
  const legacy = useLedgerRead('/api/recurring/legacy?' + filter + '&page=' + legacyPage, revision);
  const details = useLedgerRead(selected ? '/api/recurring/' + selected : null, revision);
  const totals = useLedgerRead(subscription ? '/api/recurring/subscription-totals' : null, revision);
  const accounts = choices.accounts ?? [];
  function changed(message) {
    notify(message);
    setRevision(value => value + 1);
  }
  function created(item) {
    select(item.id);
    reset(value => value + 1);
    changed('Schedule saved.');
  }
  return <div className="ledger-page recurrence-page">
    <PageHeading title={subscription ? 'Subscriptions' : 'Recurring bills'}
      subtitle={subscription ? 'Review renewals and recorded subscription costs by currency.' : 'Review upcoming and overdue account-linked income and expenses.'} />
    {message && <p role="status">{message}</p>}
    <ReadState result={choices.accounts ? { data: choices.accounts } : choices} name="accounts" />
    {choices.accounts?.length === 0 && <p><Link to="/accounts">Create or reactivate an account</Link> before scheduling activity.</p>}
    <details className="ledger-card"><summary>{subscription ? 'Add subscription' : 'Add recurring schedule'}</summary>
      <ScheduleForm key={form} accounts={accounts} subscription={subscription} done={created} />
    </details>
    {subscription && <section className="ledger-card"><h2>Subscription costs</h2>
      <ReadState result={totals} name="subscription costs" />
      {totals.data?.unresolvedCount > 0 && <p>Legacy records awaiting confirmation: {totals.data.unresolvedCount}.</p>}
      {totals.data?.totals.length === 0 && <p>No verified subscription costs.</p>}
      <ul className="ledger-list">{totals.data?.totals.map(row => <li key={row.currency}>
        <strong>{row.currency}</strong><span>Recorded month-to-date {exact(row.currency, row.actualMonth)}</span>
        <span>Next future bill per active schedule {exact(row.currency, row.nextFutureBills)}</span>
        <span>Monthly equivalent estimate {exact(row.currency, row.estimatedMonthly)}</span>
      </li>)}</ul>
    </section>}
    <section className="ledger-card"><h2>Schedules</h2>
      <ReadState result={list} name="schedules" />
      {list.data && <p>Active schedules with due activity: {list.data.overdueSchedules}.</p>}
      {list.data?.items.length === 0 && <p>No schedules yet.</p>}
      <ul className="ledger-list">{list.data?.items.map(schedule => <li key={schedule.id}>
        <button type="button" aria-pressed={selected === schedule.id} onClick={() => select(schedule.id)}>{schedule.name}</button>
        <span>{exact(schedule.currency, schedule.amount)} · {frequencies[schedule.frequency]}</span>
        <span><Badge>{statusText[schedule.status]}</Badge> {schedule.nextDue && ' · ' + schedule.nextDue}</span>
      </li>)}</ul>
      <Pages page={page} choose={choose} data={list.data} label="Schedule pages" />
    </section>
    {selected && <ReadState result={details} name="schedule details" />}
    {details.data && <ScheduleDetails key={details.data.id} schedule={details.data} accounts={accounts} revision={revision} changed={changed} />}
    <section className="ledger-card"><h2>Scheduled activity preview</h2>
      <ReadState result={upcoming} name="scheduled activity" />
      {upcoming.data?.items.length === 0 && <p>No future or due activity.</p>}
      <ul className="ledger-list">{upcoming.data?.items.map(item => <li key={item.id}>
        <strong>{item.name}</strong><span>{exact(item.currency, item.amount)}</span>
        <span>{item.dates.map(row => row.scheduledDate + (row.due ? ' (due)' : '')).join(' · ')}</span>
        {item.accountUnavailable && <span>Account unavailable</span>}
        {item.status === 'PAUSED' && <Badge>Paused</Badge>}
      </li>)}</ul>
      <Pages page={previewPage} choose={choosePreview} data={upcoming.data} label="Preview pages" />
    </section>
    <section className="ledger-card"><h2>Legacy schedules</h2>
      <ReadState result={legacy} name="legacy records" />
      {legacy.data?.items.length === 0 && <p>No legacy records.</p>}
      {legacy.data?.items.map(row => <details key={row.id}><summary>{row.name} · {row.classification.toLowerCase()}</summary>
        <p>Original amount {row.amount} (currency unverified) · {row.frequency} · original next date {row.nextOccurrence}.</p>
        {row.classification === 'RESOLVED' ? <button type="button" onClick={() => select(row.scheduleId)}>View verified schedule</button> :
          <ScheduleForm accounts={accounts} subscription={subscription} legacy={row} done={created} />}
      </details>)}
      <Pages page={legacyPage} choose={chooseLegacy} data={legacy.data} label="Legacy schedule pages" />
    </section>
  </div>;
}
