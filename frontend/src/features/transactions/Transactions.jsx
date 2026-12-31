import { Badge, Dialog, PageHeading } from '../../components/ui/Elements';
import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FaEdit, FaTrash, FaSearch, FaTimes, FaChevronLeft, FaChevronRight, FaExclamationTriangle } from 'react-icons/fa';
import { apiRequest, API_BASE_URL } from '../../utils/auth';
import { useLatestRequest } from '../../utils/useLatestRequest';
import { useAccountChoices, useLedgerAction } from '../accounts/ledgerClient';
import '../accounts/accounts.css';
import '../../styles/transactions.css';
import { formatTransactionMoney, transactionCurrencies } from '../../utils/transactionMoney';

function Assignment({ transaction, cancel, completed }) {
  const choices = useAccountChoices();
  const action = useLedgerAction();
  const [id, setId] = useState('');
  const accounts = (choices.accounts ?? []).filter(account => account.currency === transaction.currency);
  return <form className="tx-ledger-panel" onSubmit={event => {
    event.preventDefault();
    if (id) void action.submit('/api/transactions/' + transaction.id + '/assignment', { accountId: id }, completed);
  }}>
    <label>Assign {transaction.category} to an account ({transaction.currency})
      <select value={id} onChange={event => setId(event.target.value)} required>
        <option value="">Select account</option>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>)}
      </select>
    </label>
    <button type="submit" className="tx-save-btn" disabled={action.pending || !id}>Assign transaction</button>
    <button type="button" className="tx-cancel-btn" onClick={cancel}>Cancel</button>
    {choices.accounts && !accounts.length && <p>No active account uses {transaction.currency}.</p>}
    {(choices.error || action.error) && <p role="alert">{choices.error || action.error}</p>}
  </form>;
}

function Transactions() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [unassigned, setUnassigned] = useState(() => searchParams.get('unassigned') === 'true');
  const [assignmentId, setAssignmentId] = useState(null);
  const [listResult, setListResult] = useState(null);
  const [summaryResult, setSummaryResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const { start: startList, cancel: cancelList } = useLatestRequest();
  const { start: startSummary, cancel: cancelSummary } = useLatestRequest();
  const [dates, setDates] = useState({ from: '', to: '' });
  const [range, setRange] = useState(null);
  const [currency, setCurrency] = useState('');
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const [confirmedCurrency, setConfirmedCurrency] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState(null);
  const [formData, setFormData] = useState({
    amount: '',
    type: 'expense',
    category: '',
    date: '',
    note: ''
  });
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sortBy, setSortBy] = useState('date');
  const [sortOrder, setSortOrder] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const listQuery = new URLSearchParams({
    page: currentPage,
    limit: 8,
    search,
    filter,
    ...range,
    ...(currency && { currency }),
    ...(review && { review: 'true' }),
    ...(unassigned && { unassigned: 'true' }),
    sortBy,
    sortOrder
  }).toString();
  const rangeQuery = range ? '?' + new URLSearchParams(range) : '';
  const active = listResult?.query === listQuery && listResult.revision === revision ? listResult : null;
  const currentSummary = summaryResult?.query === rangeQuery && summaryResult.revision === revision ? summaryResult : null;
  const transactions = active?.transactions ?? [];
  const summary = currentSummary?.data;
  const totals = summary?.totals.filter(row => !currency || row.currency === currency);
  const totalPages = active?.totalPages ?? 1;
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    const { signal, isCurrent } = startList();
    const publish = result => {
      if (isCurrent()) setListResult({ query: listQuery, revision, ...result });
    };
    async function load() {
      try {
        const response = await apiRequest(`${API_BASE_URL}/api/transactions?${listQuery}`, { signal });
        if (!isCurrent()) return;
        if (response.status === 401) { navigate('/login'); return; }
        if (!response.ok) { publish({ error: 'Unable to load transactions.' }); return; }
        const data = await response.json();
        if (!isCurrent()) return;
        const pages = Math.max(1, data.totalPages);
        if (Number.isFinite(pages)) setCurrentPage(page => Math.min(page, pages));
        publish(data);
      } catch {
        publish({ error: 'Unable to load transactions.' });
      }
    }
    void load();
    return cancelList;
  }, [listQuery, revision, navigate, startList, cancelList]);

  useEffect(() => {
    const { signal, isCurrent } = startSummary();
    const publish = result => {
      if (isCurrent()) setSummaryResult({ query: rangeQuery, revision, ...result });
    };
    async function load() {
      try {
        const response = await apiRequest(`${API_BASE_URL}/api/transactions/summary${rangeQuery}`, { signal });
        const data = await response.json().catch(() => null);
        publish(response.ok && data ? { data } : { error: data?.error || 'Transaction totals unavailable.' });
      } catch {
        publish({ error: 'Transaction totals unavailable.' });
      }
    }
    void load();
    return cancelSummary;
  }, [rangeQuery, revision, startSummary, cancelSummary]);

  const handleEdit = (transaction) => {
    setError('');
    setConfirmedCurrency('');
    setEditingTransaction(transaction);
    setFormData({
      amount: transaction.amount,
      type: transaction.type,
      category: transaction.category,
      date: transaction.date,
      note: transaction.note ?? ''
    });
    setShowEditModal(true);
  };

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to delete this transaction?')) {
      try {
        const response = await apiRequest(`${API_BASE_URL}/api/transactions/${id}`, {
          method: 'DELETE'
        });
        if (response.ok) {
          refresh();
        }
      } catch (error) {
        console.error('Error deleting transaction:', error);
      }
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    try {
      const reconciling = editingTransaction.legacy;
      const response = await apiRequest(`${API_BASE_URL}/api/transactions/${editingTransaction.id}${reconciling ? '/reconcile' : ''}`, {
        method: reconciling ? 'POST' : 'PUT',
        body: JSON.stringify(reconciling ? { currency: confirmedCurrency } : formData)
      });
      if (response.ok) {
        refresh();
        setShowEditModal(false);
        setEditingTransaction(null);
      } else {
        const data = await response.json();
        setError(data.error || 'Unable to save transaction');
      }
    } catch (error) {
      console.error('Error updating transaction:', error);
      setError('Unable to save transaction');
    }
  };

  const handleInputChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const clearFilters = () => {
    setSearch('');
    setFilter('all');
    setReview(false);
    setUnassigned(false);
    setSortBy('date');
    setSortOrder('desc');
    setCurrentPage(1);
  };

  const assignment = transactions.find(row => row.id === assignmentId);
  const hasActiveFilters = search || unassigned || filter !== 'all' || review || sortBy !== 'date' || sortOrder !== 'desc';

  return (
    <>
      <PageHeading title="Transactions" subtitle="Find, review, and reconcile your financial records." />
      <div className="transactions-container">
        <section className="mm-card tx-report" aria-labelledby="tx-report-title">
          <h2 id="tx-report-title">Cash flow by currency</h2>
          <p>Totals include confirmed activity for the selected dates and currency. Search and review filters apply to the list.</p>
          <form className="tx-date-form" onSubmit={event => { event.preventDefault(); setRange(dates); setCurrentPage(1); }}>
            <label>From <input className="mm-field" type="date" required value={dates.from} onChange={event => setDates({ ...dates, from: event.target.value })} /></label>
            <label>To <input className="mm-field" type="date" required value={dates.to} onChange={event => setDates({ ...dates, to: event.target.value })} /></label>
            <label>Currency
              <select className="mm-field" disabled={review} value={currency} onChange={event => {
                setCurrency(event.target.value);
                setCurrentPage(1);
              }}>
                <option value="">All currencies</option>
                {transactionCurrencies.map(code => <option key={code}>{code}</option>)}
              </select>
            </label>
            <button className="mm-button" type="submit">Apply dates</button>
            <button className="mm-button mm-button--quiet" type="button" onClick={() => { setDates({ from: '', to: '' }); setRange(null); setCurrentPage(1); }}>All time</button>
          </form>
          {summary ? <>
            {range && <p>Showing {range.from} to {range.to}</p>}
            {!summary.complete && <p className="mm-notice mm-notice--warning" role="status">{summary.excludedCount} transactions need review. Totals include confirmed amounts only.</p>}
            {totals.map(row => (
              <p className="tx-total-line mm-money" key={row.currency}>Income {formatTransactionMoney(row.income, row.currency)} · Expenses {formatTransactionMoney(row.expenses, row.currency)} · Net cash flow {formatTransactionMoney(row.netCashFlow, row.currency)}</p>
            ))}
            {totals.length === 0 && <p>No confirmed totals available.</p>}
          </> : <p role="status">{currentSummary?.error || 'Loading transaction totals…'}</p>}
        </section>
        <div className="tx-review-controls">
        <label>
          <input type="checkbox" checked={review} onChange={e => { setReview(e.target.checked); setFilter('all'); setCurrency(''); setCurrentPage(1); }} />
          Show only transactions that need review
        </label>

        <label>
          <input type="checkbox" checked={unassigned} onChange={event => { setUnassigned(event.target.checked); setCurrentPage(1); }} />
          Show only unassigned transactions
        </label>
        </div>
        {review && range && <p role="status">Choose All time to also review records without a confirmed date.</p>}
        {assignment && <Assignment key={assignment.id} transaction={assignment} cancel={() => setAssignmentId(null)}
          completed={() => { setAssignmentId(null); refresh(); }} />}

        <div className="tx-controls">
          <div className="tx-search-wrap">
            <FaSearch className="tx-search-icon" />
            <input
              type="search"
              aria-label="Search transactions"
              placeholder="Search transactions…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
              className="tx-search-input"
            />
            {search && <button type="button" className="mm-icon-button tx-search-clear" aria-label="Clear transaction search" onClick={() => { setSearch(''); setCurrentPage(1); }}><FaTimes aria-hidden="true" /></button>}
          </div>

          <div className="tx-filters-row">
            <div className="tx-type-chips">
              {['all', 'income', 'expense'].map(t => (
                <button
                  key={t}
                  type="button" aria-pressed={filter === t}
                  onClick={() => { setFilter(t); setCurrentPage(1); }}
                  className={`tx-chip ${filter === t ? 'active' : ''} ${t !== 'all' ? t : ''}`}
                >
                  {t === 'all' ? 'All' : t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>

            <div className="tx-sort-group">
              <select aria-label="Sort transactions by" value={sortBy} onChange={(e) => { setSortBy(e.target.value); setCurrentPage(1); }} className="tx-select">
                <option value="date">Date</option>
                <option value="amount">Amount</option>
              </select>
              <button onClick={() => { setSortOrder(o => o === 'desc' ? 'asc' : 'desc'); setCurrentPage(1); }} className="tx-order-btn" aria-label={sortOrder === 'desc' ? 'Current order descending. Switch to ascending' : 'Current order ascending. Switch to descending'}>
                {sortOrder === 'desc' ? <FaChevronRight /> : <FaChevronLeft />}
              </button>
            </div>
          </div>

          {hasActiveFilters && (
            <button onClick={clearFilters} className="tx-clear-btn">
              <FaTimes /> Clear filters
            </button>
          )}
        </div>

        <div className="tx-table-wrap">
          <table className="tx-table" role="table" aria-label="Transactions">
            <thead className="tx-table-head"><tr>
              <th scope="col" className="tx-th">Type</th>
              <th scope="col" className="tx-th">Category</th>
              <th scope="col" className="tx-th">Amount</th>
              <th scope="col" className="tx-th">Date</th>
              <th scope="col" className="tx-th tx-th--note">Note</th>
              <th scope="col" className="tx-th tx-th--actions">Actions</th>
            </tr></thead>
            <tbody className="tx-table-body">
              {transactions.map(t => (
                <tr key={t.id} className={`tx-row ${t.type}`}>
                  <td className="tx-cell tx-cell-type">
                    <span className={`tx-type-badge ${t.type}`}>{t.type}</span>
                  </td>
                  <td className="tx-cell tx-cell-cat">
                    <span className="tx-cat-badge">{t.category}</span>
                    {t.isAnomaly && (
                      <Badge tone="warning"><FaExclamationTriangle aria-hidden="true" /> Unusual</Badge>
                    )}
                  </td>
                  <td className={`tx-cell tx-cell-amount ${t.type}`}>
                    {t.currency && <span className="tx-amount-sign">{t.type === 'income' ? '+' : '-'}</span>}
                    <span>{formatTransactionMoney(t.amount, t.currency)}</span>
                  </td>
                  <td className="tx-cell tx-cell-date">{t.date}</td>
                  <td className="tx-cell tx-cell-note">{t.note || <span className="tx-no-note">—</span>}</td>
                  <td className="tx-cell tx-cell-actions">
                    {t.legacy && !t.currency && <button onClick={() => handleEdit(t)}>Review currency</button>}
                    {t.currency && !t.postingId && <button onClick={() => setAssignmentId(t.id)}>Assign account</button>}
                    {t.postingId && <span>{t.postingStatus === 'reversed' ? 'Reversed' : 'Posted'}</span>}
                    {!t.legacy && !t.postingId && <>
                    <button onClick={() => handleEdit(t)} className="tx-action-btn edit" aria-label={'Edit ' + t.category + ' transaction'}><FaEdit /></button>
                    <button onClick={() => handleDelete(t.id)} className="tx-action-btn delete" aria-label={'Delete ' + t.category + ' transaction'}><FaTrash /></button>
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {transactions.length === 0 && <div className="tx-empty" role="status">
            <p>{active ? active.error || 'No transactions found' : 'Loading transactions…'}</p>
            {hasActiveFilters && <button onClick={clearFilters} className="tx-clear-btn">Clear filters</button>}
          </div>}
        </div>

        {active && !active.error && <p className="tx-list-count" role="status">{active.totalCount ?? transactions.length} matching transactions</p>}
        {totalPages > 1 && (
          <nav className="tx-pagination" aria-label="Transaction pages">
            <button disabled={currentPage === 1} onClick={() => setCurrentPage(1)} className="tx-page-btn">First</button>
            <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => p - 1)} className="tx-page-btn">
              <FaChevronLeft /> Prev
            </button>
            {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
              let page;
              if (totalPages <= 7) {
                page = i + 1;
              } else if (currentPage <= 4) {
                page = i + 1;
              } else if (currentPage >= totalPages - 3) {
                page = totalPages - 6 + i;
              } else {
                page = currentPage - 3 + i;
              }
              return (
                <button
                  key={page}
                  aria-current={currentPage === page ? 'page' : undefined}
                  onClick={() => setCurrentPage(page)}
                  className={`tx-page-btn ${currentPage === page ? 'active' : ''}`}
                >
                  {page}
                </button>
              );
            })}
            <button disabled={currentPage === totalPages} onClick={() => setCurrentPage(p => p + 1)} className="tx-page-btn">
              Next <FaChevronRight />
            </button>
            <button disabled={currentPage === totalPages} onClick={() => setCurrentPage(totalPages)} className="tx-page-btn">Last</button>
          </nav>
        )}
      </div>

      {showEditModal && (
        <Dialog titleId="edit-transaction-title" onDismiss={() => setShowEditModal(false)} className="tx-modal">
            <button className="tx-modal-close mm-icon-button" aria-label="Close edit transaction" onClick={() => setShowEditModal(false)}><FaTimes /></button>
            <h2 id="edit-transaction-title">{editingTransaction.legacy ? 'Confirm original currency' : 'Edit Transaction'}</h2>
            {error && <p role="alert">{error}</p>}
            <form onSubmit={handleUpdate}>
              {editingTransaction.legacy ? <>
                <p>{editingTransaction.originalDate} · {editingTransaction.amount} · {editingTransaction.originalType}</p>
                <p>Confirm the currency only if you can verify it against the original record. Unclear dates or invalid amounts require separate remediation.</p>
                <label>Original currency
                  <select value={confirmedCurrency} onChange={e => setConfirmedCurrency(e.target.value)} required>
                    <option value="">Select confirmed currency</option>
                    {transactionCurrencies.map(code => <option key={code}>{code}</option>)}
                  </select>
                </label>
                <button type="submit">Confirm currency</button>
              </> : <>
              <div className="tx-form-row">
                <div className="tx-form-group">
                  <label htmlFor="edit-amount">Amount ({editingTransaction.currency})</label>
                  <input type="text" inputMode="decimal" id="edit-amount" name="amount" value={formData.amount} onChange={handleInputChange} required />
                </div>
                <div className="tx-form-group">
                  <label htmlFor="edit-type">Type</label>
                  <select id="edit-type" name="type" value={formData.type} onChange={handleInputChange} required>
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                  </select>
                </div>
              </div>
              <div className="tx-form-group">
                <label htmlFor="edit-category">Category</label>
                <input type="text" id="edit-category" name="category" value={formData.category} onChange={handleInputChange} required />
              </div>
              <div className="tx-form-group">
                <label htmlFor="edit-date">Date</label>
                <input type="date" id="edit-date" name="date" value={formData.date} onChange={handleInputChange} required />
              </div>
              <div className="tx-form-group">
                <label htmlFor="edit-note">Note</label>
                <textarea id="edit-note" name="note" value={formData.note} onChange={handleInputChange} rows="3" />
              </div>
              <div className="tx-form-actions">
                <button type="submit" className="tx-save-btn">Update Transaction</button>
                <button type="button" className="tx-cancel-btn" onClick={() => setShowEditModal(false)}>Cancel</button>
              </div>
              </>}
            </form>
        </Dialog>
      )}
    </>
  );
}

export default Transactions;
