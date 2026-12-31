import { Badge, PageHeading } from '../../components/ui/Elements';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatTransactionMoney as money, transactionCurrencies } from '../../utils/transactionMoney';
import { accountTypes, useAccountChoices, useLedgerAction, useLedgerRead, utcToday } from './ledgerClient';
import './accounts.css';

const kinds = {
  OPENING: 'Opening balance', OPENING_INCREASE: 'Opening increase', OPENING_DECREASE: 'Opening decrease',
  INCOME: 'Income', EXPENSE: 'Expense', INCOME_REVERSAL: 'Income reversal', EXPENSE_REVERSAL: 'Expense reversal',
  TRANSFER: 'Transfer', TRANSFER_REVERSAL: 'Transfer reversal',
  ACCOUNT_ARCHIVED: 'Account archived', ACCOUNT_REACTIVATED: 'Account reactivated'
};

function Types({ value }) {
  return <select name="type" defaultValue={value}>{Object.entries(accountTypes).map(([type, label]) =>
    <option key={type} value={type}>{label}</option>
  )}</select>;
}

function Notice({ status }) {
  if (!status || status.complete) return null;
  return <p className="ledger-notice" role="status">
    Balances include assigned activity only. {status.unassignedCount} unassigned and {status.unresolvedCount} unresolved.
    {' '}<Link to="/transactions?unassigned=true">Review transactions</Link>
  </p>;
}

function Paging({ page, setPage, data, label }) {
  if (page === 1 && !data?.hasMore) return null;
  return <nav className="ledger-paging" aria-label={label}>
    <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
    <span>Page {page}</span>
    <button type="button" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>Next</button>
  </nav>;
}

function Form({ title, children, path, onDone, label, method, data: transform, description, disabled = false }) {
  const action = useLedgerAction();
  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void action.submit(path, transform ? transform(fields) : fields, onDone, method);
  }
  return <form className="ledger-form" onSubmit={submit}>
    {title && <h3>{title}</h3>}
    {description && <p>{description}</p>}
    {children}
    {action.error && <p role="alert">{action.error}</p>}
    <div className="ledger-actions">
      <button type="submit" disabled={disabled || action.pending}>{action.pending ? 'Saving…' : label}</button>
    </div>
  </form>;
}

function CreateAccount({ changed }) {
  return <details className="ledger-card">
    <summary>Add account</summary>
    <Form path="/api/accounts" label="Create account" onDone={changed}>
      <div className="ledger-fields">
        <label>Account name<input name="name" required maxLength={100} autoComplete="off" /></label>
        <label>Account type<Types value="CHECKING" /></label>
        <label>Currency<select name="currency">{transactionCurrencies.map(code => <option key={code}>{code}</option>)}</select></label>
        <label>Opening balance<input name="openingBalance" defaultValue="0" inputMode="decimal" required /></label>
        <label>Opening date<input name="openingDate" type="date" max={utcToday()} defaultValue={utcToday()} required /></label>
      </div>
    </Form>
  </details>;
}

function TransferForm({ accounts, changed }) {
  const [source, setSource] = useState('');
  const from = accounts.find(account => account.id === source);
  const to = accounts.filter(account => account.id !== source && account.currency === from?.currency);
  return <details className="ledger-card">
    <summary>Record internal transfer</summary>
    <Form path="/api/transfers" label="Record transfer" onDone={changed} disabled={!to.length} data={fields => ({ ...fields, currency: from?.currency })}
      description="Record a movement between two accounts in the same currency. MoneyMind records the transfer in your ledger.">
      <div className="ledger-fields">
        <label>From account<select name="sourceId" value={source} onChange={event => setSource(event.target.value)} required>
          <option value="">Select source</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
        </select></label>
        <label>To account<select key={source} name="destinationId" disabled={!to.length} required>
          <option value="">Select destination</option>
          {to.map(a => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
        </select></label>
        <label>Amount {from && '(' + from.currency + ')'}<input name="amount" inputMode="decimal" required /></label>
        <label>Transfer date<input name="date" type="date" max={utcToday()} defaultValue={utcToday()} required /></label>
      </div>
    </Form>
  </details>;
}

function Reversal({ entry, transfer = false, changed }) {
  const route = transfer ? '/api/transfers/' : '/api/account-postings/';
  return <details className="ledger-correction">
    <summary>{transfer ? 'Reverse transfer' : 'Reverse posting'}</summary>
    <Form path={route + entry.id + '/reverse'} label="Record reversal" onDone={changed}
      description={transfer ? 'The original transfer and its paired reversal remain in your history.' :
        'The original entry stays in your history. Cash-flow reports are corrected for its original date.'}>
      <div className="ledger-fields">
        {transfer && <label>Reversal date<input name="date" type="date" min={entry.date} max={utcToday()} defaultValue={utcToday()} required /></label>}
        <label>Reason<input name="reason" required maxLength={500} /></label>
      </div>
    </Form>
  </details>;
}

function AccountActivity({ account, revision, changed }) {
  const [page, setPage] = useState(1);
  const result = useLedgerRead('/api/accounts/' + account.id + '/activity?page=' + page, revision);
  return <>
    <h3>Account activity</h3>
    {result.error && <p role="alert">{result.error}</p>}
    {!result.error && !result.data && <p role="status">Loading activity…</p>}
    {result.data?.items.length === 0 && <p>No account activity.</p>}
    <ul className="ledger-list">
      {result.data?.items.map(entry => <li key={entry.id}>
        <div><strong>{kinds[entry.kind]}</strong> <span>{entry.date}</span>
          {entry.reversedBy && <span> · Reversed</span>}
          {entry.reason && <p>{entry.reason}</p>}
        </div>
        {entry.direction && <strong>{entry.direction === 'OUT' ? '−' : '+'}{money(entry.amount, entry.currency)}</strong>}
        {!account.archived && !entry.reversedBy && ['INCOME', 'EXPENSE'].includes(entry.kind) &&
          <Reversal entry={entry} changed={changed} />}
      </li>)}
    </ul>
    <Paging page={page} setPage={setPage} data={result.data} label="Account activity pages" />
  </>;
}

function AccountDetails({ account, changed, revision }) {
  const [asOf, setAsOf] = useState(utcToday);
  const result = useLedgerRead('/api/accounts/' + account.id + '/balance?asOf=' + encodeURIComponent(asOf), revision);
  const action = useLedgerAction();
  return <section className="ledger-card" aria-label="Account details">
    <header className="ledger-section-head">
      <div><h2>{account.name}</h2><p>{accountTypes[account.type]} · {account.currency} · {account.archived ? 'Archived' : 'Active'}</p></div>
      <button type="button" disabled={action.pending} onClick={() => void action.submit('/api/accounts/' + account.id, { archived: !account.archived }, changed, 'PATCH')}>
        {account.archived ? 'Reactivate account' : 'Archive account'}
      </button>
    </header>
    {action.error && <p role="alert">{action.error}</p>}
    <label className="ledger-date">Balance as of<input type="date" required value={asOf} onChange={event => setAsOf(event.target.value || utcToday())} /></label>
    {result.error && <p role="alert">{result.error}</p>}
    {!result.error && !result.data && <p role="status">Loading balance…</p>}
    {result.data && <div className="ledger-balance">
      <strong>{money(result.data.balance, account.currency)}</strong>
      <dl>
        {[['Opening', 'opening'], ['Income', 'income'], ['Expenses', 'expenses'], ['Transfer in', 'incoming'], ['Transfer out', 'outgoing'], ['Corrections', 'corrections']].map(([label, key]) =>
          <div key={key}><dt>{label}</dt><dd>{money(result.data[key], account.currency)}</dd></div>
        )}
      </dl>
      <Notice status={result.data.completeness} />
    </div>}
    <details className="ledger-correction">
      <summary>Edit account details</summary>
      <Form path={'/api/accounts/' + account.id} method="PATCH" label="Save details" onDone={changed}>
        <div className="ledger-fields">
          <label>Account name<input name="name" defaultValue={account.name} maxLength={100} required /></label>
          <label>Account type<Types value={account.type} /></label>
        </div>
      </Form>
    </details>
    {!account.archived && <details className="ledger-correction">
      <summary>Correct opening balance</summary>
      <Form path={'/api/accounts/' + account.id + '/opening-corrections'} label="Record opening correction" onDone={changed}
        description={'The correction takes effect on ' + account.openingDate + ' and remains in your history.'}>
        <div className="ledger-fields">
          <label>Corrected opening balance ({account.currency})<input name="openingBalance" inputMode="decimal" required /></label>
          <label>Reason<input name="reason" maxLength={500} required /></label>
        </div>
      </Form>
    </details>}
    <AccountActivity account={account} revision={revision} changed={changed} />
  </section>;
}

function TransferHistory({ revision, changed }) {
  const [page, setPage] = useState(1);
  const result = useLedgerRead('/api/transfers?page=' + page, revision);
  return <section className="ledger-card">
    <h2>Transfer history</h2>
    {result.error && <p role="alert">{result.error}</p>}
    {!result.error && !result.data && <p role="status">Loading transfers…</p>}
    {result.data?.items.length === 0 && <p>No recorded transfers.</p>}
    <ul className="ledger-list">
      {result.data?.items.map(entry => <li key={entry.id}>
        <div><strong>{entry.sourceName} → {entry.destinationName}</strong>
          <p>{entry.date} · {entry.reversedBy ? 'Reversed' : kinds[entry.kind]}</p>
        </div>
        <strong>{money(entry.amount, entry.currency)}</strong>
        {!entry.reversedBy && entry.kind === 'TRANSFER' && <Reversal entry={entry} transfer changed={changed} />}
      </li>)}
    </ul>
    <Paging page={page} setPage={setPage} data={result.data} label="Transfer history pages" />
  </section>;
}

export default function Accounts() {
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState('');
  const result = useLedgerRead('/api/accounts?page=' + page, revision);
  const detail = useLedgerRead(selected ? '/api/accounts/' + selected : null, revision);
  const choices = useAccountChoices(true, revision);
  const refresh = () => {
    setMessage('Saved.');
    setRevision(current => current + 1);
  };
  return <div className="ledger-page">
    <PageHeading title="Accounts" subtitle="Track balances by currency, review account activity, and record transfers." />
    {message && <p role="status">{message}</p>}
    {choices.error && <p role="alert">{choices.error}</p>}
    <section className="ledger-card account-overview">
      <h2>Tracked balances</h2>
      {result.error && <p role="alert">{result.error}</p>}
      {!result.error && !result.data && <p role="status">Loading accounts…</p>}
      <div className="ledger-totals">
        {result.data?.trackedAssets.map(asset => <strong key={asset.currency}>{money(asset.balance, asset.currency)}</strong>)}
      </div>
      <Notice status={result.data?.completeness} />
      {result.data?.items.length === 0 && <p>Add an account to begin tracking its balance.</p>}
      <ul className="ledger-list">
        {result.data?.items.map(account => <li key={account.id}>
          <button type="button" aria-pressed={account.id === selected} onClick={() => setSelected(account.id)}>{account.name}</button>
          <span>{accountTypes[account.type]} · {account.currency} {account.archived && <Badge>Archived</Badge>}</span>
          <strong>{money(account.balance, account.currency)}</strong>
        </li>)}
      </ul>
      <Paging page={page} setPage={setPage} data={result.data} label="Accounts pages" />
    </section>
    <div className="ledger-grid">
      <CreateAccount changed={account => { setSelected(account.id); refresh(); }} />
      <TransferForm accounts={choices.accounts ?? []} changed={refresh} />
    </div>
    {selected && detail.error && <p role="alert">{detail.error}</p>}
    {detail.data && <AccountDetails key={detail.data.id} account={detail.data} revision={revision} changed={refresh} />}
    <TransferHistory revision={revision} changed={refresh} />
  </div>;
}
