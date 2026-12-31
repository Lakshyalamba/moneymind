import { Badge, EmptyState, PageHeading } from '../../components/ui/Elements';
import { useEffect, useId, useRef, useState } from 'react';
import { useAccountChoices, useLedgerAction, useLedgerRead } from '../accounts/ledgerClient';
import { useLatestRequest } from '../../utils/useLatestRequest';
import { hostedPortfolio } from '../../utils/portfolioMode';
import '../accounts/accounts.css';

const imports = '/api/transactions/import';
const root = imports + '/batches';
const currencies = ['INR', 'USD', 'EUR', 'JPY'];
const binding = view => ({ revision: view.revision, digest: view.digest });
const candidates = {
  PREVIOUSLY_IMPORTED: 'Previously imported',
  REFERENCE_CONFLICT: 'Conflicting reliable reference',
  STRONG: 'Strong duplicate candidate',
  POSSIBLE: 'Possible duplicate'
};

function AccountSelect({ accounts, initial = '', name = 'accountId' }) {
  return <select name={name} defaultValue={initial ?? ''}>
    <option value="">Choose an account</option>
    {accounts.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
  </select>;
}

function MappingFields({ accounts, config = {} }) {
  const referenceHelp = useId();
  return <>
    <div className="ledger-fields">
      <label>Statement account <AccountSelect accounts={accounts} initial={config.accountId} /></label>
      <label>Currency for rows without one <select name="currency" defaultValue={config.currency ?? ''}>
        <option value="">Use source currency</option>
        {currencies.map(currency => <option key={currency}>{currency}</option>)}
      </select></label>
      <label>Date format <select name="dateFormat" defaultValue={config.dateFormat ?? 'ISO'}>
        <option value="ISO">YYYY-MM-DD</option><option value="DMY">DD/MM/YYYY</option><option value="MDY">MM/DD/YYYY</option>
      </select></label>
      <label>Reliable reference namespace <input name="referenceNamespace" maxLength="60" defaultValue={config.referenceNamespace ?? ''}
        aria-describedby={referenceHelp} /></label>
      <label>Statement opening balance <input name="opening" inputMode="decimal" defaultValue={config.statement?.opening ?? ''} /></label>
      <label>Statement closing balance <input name="closing" inputMode="decimal" defaultValue={config.statement?.closing ?? ''} /></label>
    </div>
    <p id={referenceHelp}>Enter a source name only if its references are stable and unique for this account.</p>
    <label><input name="signed" type="checkbox" defaultChecked={config.signed} /> Positive amounts are credits and negative amounts are debits</label>
    <label><input name="confirmed" type="checkbox" defaultChecked={config.confirmed} /> I confirm these statement mapping and balance settings</label>
  </>;
}

function mapping(form) {
  const opening = form.get('opening');
  const closing = form.get('closing');
  return {
    accountId: form.get('accountId') || null, currency: form.get('currency') || null,
    dateFormat: form.get('dateFormat'), signed: form.has('signed'), confirmed: form.has('confirmed'),
    referenceNamespace: form.get('referenceNamespace') || null,
    ...(opening || closing ? { statement: { opening, closing } } : {})
  };
}

function Upload({ accounts, completed }) {
  const action = useLedgerAction();
  const { start } = useLatestRequest();
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const formats = useLedgerRead(imports + '/formats');

  async function upload(event) {
    event.preventDefault();
    if (reading || action.pending) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get('statement');
    const format = file?.name?.split('.').at(-1).toLowerCase();
    if (format === 'pdf' && hostedPortfolio) {
      setError('PDF uploads are unavailable in the hosted portfolio. Choose a synthetic CSV or JSON file.');
      return;
    }
    if (!file?.size || file.size > (format === 'pdf' ? 768 : 48) * 1024 || !['pdf', 'csv', 'json'].includes(format)) {
      setError(hostedPortfolio ? 'Choose a nonempty synthetic CSV or JSON file up to 48 KiB.'
        : 'Choose a nonempty PDF up to 768 KiB, or CSV or JSON up to 48 KiB.');
      return;
    }
    const { isCurrent } = start();
    setError('');
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isCurrent()) return;
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      const extracting = format === 'pdf' || (format === 'csv' && form.has('bankCsv'));
      const payload = { format, file: btoa(binary), config: mapping(form) };
      if (extracting) {
        payload.mime = file.type || (format === 'pdf' ? 'application/pdf' : 'text/csv');
        payload.extension = format;
        if (form.get('adapter')) payload.adapter = form.get('adapter');
        if (form.get('grouping')) payload.grouping = form.get('grouping');
      }
      await action.submit(extracting ? imports + '/extract' : root, payload, preview => {
        formElement.reset();
        completed(preview);
      });
    } catch {
      if (isCurrent()) setError('The statement file could not be read.');
    } finally {
      if (isCurrent()) setReading(false);
    }
  }

  return <section className="ledger-card import-upload"><h2>Upload a statement</h2>
    <p>{hostedPortfolio ? 'Stage up to 100 synthetic rows from a CSV or JSON file. PDF uploads are disabled.'
      : 'Stage up to 100 rows from a structured CSV or JSON file, a bank CSV, or a PDF with selectable text.'}</p>
    <form className="ledger-form" onSubmit={upload}>
      <label>Statement file <input name="statement" type="file" accept={hostedPortfolio
        ? '.csv,.json,text/csv,application/json' : '.pdf,.csv,.json,application/pdf,text/csv,application/json'}
        onChange={event => { event.currentTarget.form.elements.namedItem('confirmed').checked = false; }} required /></label>
      <label><input name="bankCsv" type="checkbox" /> Recognize bank CSV column names</label>
      <label>Statement adapter <select name="adapter">
        <option value="">Detect from table headings</option>
        {formats.data?.adapters.map(adapter => <option key={adapter.id} value={adapter.id}>{adapter.name}</option>)}
      </select></label>
      <label>Statement amount grouping <select name="grouping">
        <option value="">Use adapter convention</option><option value="plain">No grouping</option>
        <option value="indian">Indian grouping with decimal point</option>
        <option value="international">International grouping with decimal point</option>
      </select></label>
      <MappingFields accounts={accounts} />
      <div className="ledger-actions"><button disabled={reading || action.pending}>Upload for review</button></div>
      {(reading || action.pending) && <p role="status">Preparing the statement for review…</p>}
    </form>
    {(error || action.error) && <p role="alert">{error || action.error}</p>}
  </section>;
}

function MonetaryTotals({ values }) {
  return <ul className="ledger-list">{values.map(row => <li key={row.currency}>
    <strong>{row.currency}</strong> · Income {row.income} · Expenses {row.expenses} · Net {row.netCashFlow} · {row.count} records
  </li>)}</ul>;
}

function Reconciliation({ value }) {
  return <section><h3>Source statement reconciliation</h3>
    <p><strong>{value.status === 'MATCHED' ? 'Matched' : value.status === 'MISMATCH' ? 'Mismatch' : 'Insufficient evidence'}</strong> · {value.explanation}</p>
    {value.opening !== undefined && <p>{value.currency} · Opening {value.opening} · Stated closing {value.closing}
      {value.computed !== undefined && <> · Computed closing {value.computed} · Difference {value.difference}</>}</p>}
    <p>Source reconciliation covers the statement evidence. The selected totals and MoneyMind account balance are separate.</p>
  </section>;
}

function CorrectionForm({ row, accounts, onChange }) {
  return <form className="ledger-form" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reason = form.get('reason');
    form.delete('reason');
    const correction = Object.fromEntries([...form].filter(([, value]) => value.trim()));
    onChange({ rowId: row.id, action: 'PENDING', reason, correction });
  }}>
    <div className="ledger-fields">
      <label>Corrected account <AccountSelect accounts={accounts} initial={row.correction.accountId} /></label>
      <label>Corrected date <input name="date" type="date" defaultValue={row.correction.date} /></label>
      <label>Corrected currency <select name="currency" defaultValue={row.correction.currency ?? ''}>
        <option value="">Use source or mapping</option>{currencies.map(currency => <option key={currency}>{currency}</option>)}
      </select></label>
      <label>Corrected category <input name="category" maxLength="100" defaultValue={row.correction.category} /></label>
      <label>Corrected amount <input name="amount" inputMode="decimal" maxLength="32" defaultValue={row.correction.amount} /></label>
      <label>Corrected kind <select name="type" defaultValue={row.correction.type ?? ''}>
        <option value="">Use source kind</option><option value="income">Income</option><option value="expense">Expense</option>
      </select></label>
      <label>Correction reason <input name="reason" maxLength="300" required defaultValue={row.correctionReason ?? ''} /></label>
    </div>
    <div className="ledger-actions"><button>Queue correction</button></div>
  </form>;
}

function Row({ row, accounts, editable, committed, onChange }) {
  const [action, setAction] = useState(row.decision.action);
  const blocked = !row.data || row.candidates.some(item => ['PREVIOUSLY_IMPORTED', 'REFERENCE_CONFLICT'].includes(item.classification));
  const state = committed ? 'Committed' : row.decision.action === 'SELECT' ? 'Selected'
    : row.decision.action === 'EXCLUDE' ? 'Excluded' : !row.data ? 'Invalid or unresolved'
      : row.candidates.length ? 'Duplicate review required' : 'Eligible for review';
  return <li>
    <strong>Row {row.ordinal} · {state}</strong>
    {row.data && <p>{row.data.date} · {row.data.currency} {row.data.amount} {row.data.type} · {row.data.category}
      {row.data.note && <> · {row.data.note}</>}</p>}
    {row.extraction && <div>
      <p>Source {row.extraction.location.page ? 'page ' + row.extraction.location.page : 'CSV line ' + row.extraction.location.row}
        {row.extraction.merchant && <> · Merchant {row.extraction.merchant}</>}
        {row.extraction.channel && <> · Channel {row.extraction.channel}</>}</p>
      {row.extraction.category.value && <p>Source suggestion: {row.extraction.category.value} · {row.extraction.category.reason}</p>}
      {!!row.extraction.issues.length && <ul>{row.extraction.issues.map(issue =>
        <li key={issue}>{issue.toLowerCase().replaceAll('_', ' ')}</li>)}</ul>}
    </div>}
    {row.errors.map((error, index) => <p key={index}>{error.field}: {error.message}</p>)}
    {row.candidates.length > 0 && <ul>
      {row.candidates.map((item, index) => <li key={index}>
        {candidates[item.classification]} · {item.rowId ? 'another staged row' : item.origin.toLowerCase() + ' transaction #' + item.transactionId}
        {item.reversed ? ' (reversed)' : ''}
      </li>)}
    </ul>}
    <details>
      <summary>Original row evidence</summary>
      <dl>{Object.entries(row.evidence).map(([field, value]) => <div key={field}><dt>{field}</dt>
        <dd style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{value}</dd></div>)}</dl>
    </details>
    {editable && <>
      <form className="ledger-form" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onChange({ rowId: row.id, action, reason: form.get('reason') });
      }}>
        <div className="ledger-fields">
          <label>Row {row.ordinal} decision <select value={action} onChange={event => setAction(event.target.value)}>
            <option value="PENDING">Needs review</option><option value="EXCLUDE">Exclude</option>
            {!blocked && <option value="SELECT">Select for import</option>}
          </select></label>
          <label>Review reason <input name="reason" maxLength="300" defaultValue={row.decision.reason ?? ''}
            required={action === 'SELECT' && !!row.candidates.length} /></label>
        </div>
        <div className="ledger-actions"><button>Queue row {row.ordinal} decision</button></div>
      </form>
      <details className="ledger-correction"><summary>Correct row {row.ordinal}</summary>
        <CorrectionForm row={row} accounts={accounts} onChange={onChange} />
      </details>
    </>}
  </li>;
}

function ExtractionSummary({ extraction }) {
  const { adapter, period, reconciliation, maskedAccount, sourceFormat } = extraction;
  return <section aria-label="Source extraction">
    <h3>Extracted {sourceFormat.toUpperCase()} statement</h3>
    <p>{adapter.name}{maskedAccount && <> · Account {maskedAccount}</>}
      {period && <> · {period.from} to {period.to}</>}</p>
    <p>Source balance: {reconciliation.status.toLowerCase()} · Running balance: {reconciliation.running.toLowerCase()}</p>
    {reconciliation.calculated !== undefined && <p>{reconciliation.currency} · Opening {reconciliation.opening}
      {' · '}Stated closing {reconciliation.closing} · Calculated {reconciliation.calculated} · Difference {reconciliation.discrepancy}</p>}
    <p>{extraction.unresolvedRows} extracted rows with unresolved fields. Verify the source evidence before approving.</p>
    {extraction.warnings.includes('ROW_OUTSIDE_PERIOD') && <p>Some transaction dates fall outside the statement period.</p>}
    {extraction.warnings.includes('PERIOD_UNAVAILABLE') && <p>The document does not declare a supported statement period.</p>}
    {extraction.warnings.includes('REPEATED_SOURCE_REFERENCE') && <p>The statement repeats a source transaction reference.</p>}
  </section>;
}

function Batch({ id, accounts, refreshed, removed }) {
  const base = root + '/' + id;
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const [showConfirm, setShowConfirm] = useState(false);
  const confirmHeading = useRef(null);
  const reviewButton = useRef(null);
  useEffect(() => {
    if (showConfirm) confirmHeading.current?.focus();
  }, [showConfirm]);
  const [draft, setDraft] = useState({});
  const changes = Object.values(draft);
  const update = useLedgerAction();
  const confirmation = useLedgerAction();
  const details = useLedgerRead(base, refresh);
  const view = details.data;
  const rows = useLedgerRead(view && base + '/rows?limit=20&page=' + page + '&revision=' + view.revision, refresh);
  const receipt = useLedgerRead(view?.state === 'CONFIRMED' && base + '/receipt', refresh);
  const inactive = update.pending || confirmation.pending;
  function reload() {
    setShowConfirm(false);
    update.clearError();
    confirmation.clearError();
    setDraft({});
    setRefresh(current => current + 1);
    refreshed();
  }
  function review(decisions, config) {
    return update.submit(base + '/review', { ...binding(view), changes: decisions, config }, reload);
  }
  function queue(change) {
    setDraft(current => ({ ...current, [change.rowId]: change }));
  }
  if (!view) return details.error ? <section className="ledger-card">
    <p role="alert">{details.error}</p>
    <button onClick={reload}>Load latest preview</button>
  </section> : <p role="status">Loading preview…</p>;
  return <section className="ledger-card" aria-label="Statement review">
    <header className="ledger-section-head"><h2>Statement review</h2><Badge>{view.state} · Revision {view.revision}</Badge></header>
    <dl className="import-status-counts">
      <div><dt>Rows</dt><dd>{view.summary.records}</dd></div>
      <div><dt>Invalid or unresolved</dt><dd>{view.summary.invalid}</dd></div>
      <div><dt>With matches</dt><dd>{view.summary.candidates}</dd></div>
      <div><dt>Previously imported</dt><dd>{view.summary.previouslyImported}</dd></div>
      <div><dt>Selected</dt><dd>{view.summary.selected}</dd></div>
      <div><dt>Excluded</dt><dd>{view.summary.excluded}</dd></div>
    </dl>
    {view.repeatedFile && <p>The same source file is recorded in another batch. Review each candidate.</p>}
    {view.extraction && <ExtractionSummary extraction={view.extraction} />}
    <Reconciliation value={view.reconciliation} />
    {view.state !== 'CONFIRMED' && <><h3>Selected totals before posting</h3>
      {view.selectedTotals.length ? <MonetaryTotals values={view.selectedTotals} /> : <EmptyState>No rows selected.</EmptyState>}</>}
    {view.state === 'STAGED' && <details className="ledger-correction"><summary>Update statement mapping</summary>
      <form key={view.revision} className="ledger-form" onSubmit={event => {
        event.preventDefault();
        void review(changes, mapping(new FormData(event.currentTarget)));
      }}>
        <MappingFields accounts={accounts} config={view.config} />
        <div className="ledger-actions"><button disabled={inactive}>Save mapping as new revision</button></div>
      </form>
    </details>}
    {rows.error && <p role="alert">{rows.error}</p>}
    {(rows.error || update.error || confirmation.error || receipt.error) &&
      <button disabled={inactive} onClick={reload}>{changes.length ? 'Discard queued changes and load latest preview' : 'Load latest preview'}</button>}
    <fieldset disabled={inactive || showConfirm} aria-label="Staged rows">
      <ul className="ledger-list">{rows.data?.items.map(row => <Row key={view.revision + row.id} row={row} accounts={accounts}
        editable={view.state === 'STAGED'} committed={receipt.data?.postings.some(posting => posting.rowId === row.id)}
        onChange={queue} />)}</ul>
      {view.state === 'STAGED' && rows.data && <div className="ledger-actions">
        <button onClick={() => setDraft(current => {
          const eligible = rows.data.items.filter(row => row.data && !row.candidates.length &&
            row.decision.action === 'PENDING' && !current[row.id]);
          return { ...current, ...Object.fromEntries(eligible.map(row => [row.id, { rowId: row.id, action: 'SELECT' }])) };
        })}>Select distinct eligible rows on this page</button>
        <button onClick={() => setDraft(current => {
          const remaining = rows.data.items.filter(row => row.decision.action === 'PENDING' && !current[row.id]);
          return { ...current, ...Object.fromEntries(remaining.map(row => [row.id, { rowId: row.id, action: 'EXCLUDE' }])) };
        })}>Exclude remaining rows on this page</button>
      </div>}
      <nav className="ledger-paging" aria-label="Staged row pages">
        <button disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous rows</button>
        <span>Page {page}</span><button disabled={!rows.data?.hasMore} onClick={() => setPage(value => value + 1)}>Next rows</button>
      </nav>
    </fieldset>
    {view.state === 'STAGED' && changes.length > 0 && <div className="ledger-actions">
      <span role="status">{changes.length} unsaved row changes</span>
      <button disabled={inactive} onClick={() => review(changes)}>Save review changes</button>
      <button disabled={inactive} onClick={() => setDraft({})}>Clear queued changes</button>
    </div>}
    {view.state === 'STAGED' && <div className="ledger-actions">
      <button disabled={inactive || showConfirm || !!changes.length} onClick={() => review([])}>Refresh duplicate review</button>
      <button disabled={inactive || showConfirm} onClick={() => update.submit(base + '/cancel', binding(view), reload)}>Cancel staged batch</button>
      <button ref={reviewButton} disabled={inactive || !!changes.length || !view.summary.ready} aria-expanded={showConfirm} onClick={() => { if (showConfirm) confirmHeading.current?.focus(); else setShowConfirm(true); }}>Review final confirmation</button>
    </div>}
    {view.state === 'STAGED' && showConfirm && <section className="mm-notice mm-notice--warning import-confirmation" aria-label="Confirm statement import">
      <h3 ref={confirmHeading} tabIndex={-1}>Post {view.summary.selected} selected records</h3>
      <MonetaryTotals values={view.selectedTotals} />
      <div className="ledger-actions">
        <button disabled={inactive} onClick={() => confirmation.submit(base + '/confirm', binding(view), reload, 'POST', 'import-confirm-' + view.digest)}>Confirm and post</button>
        <button disabled={inactive} onClick={() => { setShowConfirm(false); reviewButton.current?.focus(); }}>Return to review</button>
      </div>
    </section>}
    {['CANCELLED', 'EXPIRED'].includes(view.state) && <div className="ledger-actions">
      <button disabled={inactive} onClick={() => update.submit(base, {}, removed, 'DELETE')}>Remove abandoned staging</button>
    </div>}
    {confirmation.error && <p role="alert">{confirmation.error}</p>}
    {update.error && <p role="alert">{update.error}</p>}
    {receipt.error && <p role="alert">{receipt.error}</p>}
    {receipt.data && <section aria-label="Import receipt"><h3>Import receipt</h3>
      <p>{receipt.data.postings.length} committed records · Revision {receipt.data.revision} · {receipt.data.confirmedAt}</p>
      <MonetaryTotals values={receipt.data.totals} />
      <ul className="ledger-list">{receipt.data.postings.map(posting => <li key={posting.transactionId}>Transaction #{posting.transactionId}</li>)}</ul>
    </section>}
  </section>;
}

export default function ImportStatements() {
  const [id, setId] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const list = useLedgerRead(root + '?page=' + page, refresh);
  const choices = useAccountChoices();
  const refreshed = () => setRefresh(value => value + 1);
  return <div className="ledger-page">
    <PageHeading title="Statement imports" subtitle="Upload a supported statement, check the original evidence, then confirm the records to post." />
    <ol className="import-stages" aria-label="Import steps">
      <li aria-current={!id ? 'step' : undefined}>Upload</li>
      <li aria-current={id ? 'step' : undefined}>Review evidence</li>
      <li>Confirm posting</li>
    </ol>
    {choices.error && <p role="alert">{choices.error}</p>}
    <Upload accounts={choices.accounts ?? []} completed={preview => { setId(preview.id); setPage(1); refreshed(); }} />
    <section className="ledger-card"><h2>Import history</h2>
      {list.data?.items.length === 0 && <EmptyState>No uploads yet.</EmptyState>}
      {list.error && <p role="alert">{list.error}</p>}
      <ul className="ledger-list">{list.data?.items.map(item => <li key={item.id}>
        <button onClick={() => setId(item.id)} aria-pressed={id === item.id}>
          {item.format.toUpperCase()} · {item.createdAt.slice(0, 10)} · {item.state} · {item.id.slice(0, 8)}
        </button>
      </li>)}</ul>
      <nav className="ledger-paging" aria-label="Import history pages">
        <button disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous batches</button>
        <span>Page {page}</span><button disabled={!list.data?.hasMore} onClick={() => setPage(value => value + 1)}>Next batches</button>
      </nav>
    </section>
    {id && <Batch key={id} id={id} accounts={choices.accounts ?? []} refreshed={refreshed} removed={() => { setId(null); refreshed(); }} />}
  </div>;
}
