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
  const [report, setReport] = useState(null);
  const [revision, setRevision] = useState(0);
  const { start, cancel } = useLatestRequest();
  const [dates, setDates] = useState({ from: '', to: '' });
  const [range, setRange] = useState(null);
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
    ...(review && { review: 'true' }),
    ...(unassigned && { unassigned: 'true' }),
    sortBy,
    sortOrder
  }).toString();
  const rangeQuery = range ? '?' + new URLSearchParams(range) : '';
  const active = report?.listQuery === listQuery && report.rangeQuery === rangeQuery &&
    report.revision === revision ? report : null;
  const transactions = active?.transactions ?? [];
  const summary = active?.summary;
  const summaryError = active?.summaryError;
  const totalPages = active?.totalPages ?? 1;
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    const { signal, isCurrent } = start();
    async function load() {
      try {
        const [response, totals] = await Promise.all([
          apiRequest(`${API_BASE_URL}/api/transactions?${listQuery}`, { signal }),
          apiRequest(`${API_BASE_URL}/api/transactions/summary${rangeQuery}`, { signal })
        ]);
        const [summaryBody, list] = await Promise.all([
          totals.json().catch(() => null),
          response.ok ? response.json() : null
        ]);
        if (!isCurrent()) return;
        if (response.status === 401) {
          navigate('/login');
          return;
        }
        setReport({
          listQuery, rangeQuery, revision,
          summary: totals.ok ? summaryBody : null,
          summaryError: totals.ok && summaryBody ? '' : summaryBody?.error || 'Transaction totals unavailable.',
          transactions: list?.transactions ?? [],
          totalPages: list?.totalPages ?? 1,
          listError: response.ok ? '' : 'Unable to load transactions.'
        });
      } catch (error) {
        if (!isCurrent() || error.name === 'AbortError') return;
        setReport({
          listQuery, rangeQuery, revision,
          summaryError: 'Transaction totals unavailable.',
          listError: 'Unable to load transactions.'
        });
      }
    }
    void load();
    return cancel;
  }, [listQuery, rangeQuery, revision, navigate, start, cancel]);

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
  const hasActiveFilters = unassigned || search || filter !== 'all' || review || sortBy !== 'date' || sortOrder !== 'desc';

  return (
    <>
      <div className="page-header">
        <h1>Transactions</h1>
        <p>View and manage your financial records</p>
      </div>

      <div className="transactions-container">

        <h2>Cash flow by currency</h2>
        <form onSubmit={event => { event.preventDefault(); setRange(dates); }}>
          <label>From <input type="date" required value={dates.from} onChange={event => setDates({ ...dates, from: event.target.value })} /></label>
          <label>To <input type="date" required value={dates.to} onChange={event => setDates({ ...dates, to: event.target.value })} /></label>
          <button type="submit">Apply dates</button>
          <button type="button" onClick={() => { setDates({ from: '', to: '' }); setRange(null); }}>All time</button>
        </form>
        {summary ? <>
          {range && <p>Showing {range.from} to {range.to}</p>}
          {!summary.complete && <p role="status">{summary.excludedCount} transactions need review. Totals include confirmed amounts only.</p>}
          {summary.totals.map(row => (
            <p key={row.currency}>Income {formatTransactionMoney(row.income, row.currency)} · Expenses {formatTransactionMoney(row.expenses, row.currency)} · Net cash flow {formatTransactionMoney(row.netCashFlow, row.currency)}</p>
          ))}
          {summary.totals.length === 0 && <p>No confirmed totals available.</p>}
        </> : <p>{summaryError || 'Loading transaction totals…'}</p>}
        <label>
          <input type="checkbox" checked={review} onChange={e => { setReview(e.target.checked); setFilter('all'); setCurrentPage(1); }} />
          Show only transactions that need review
        </label>

        <label>
          <input type="checkbox" checked={unassigned} onChange={event => { setUnassigned(event.target.checked); setCurrentPage(1); }} />
          Show only unassigned transactions
        </label>
        {assignment && <Assignment key={assignment.id} transaction={assignment} cancel={() => setAssignmentId(null)}
          completed={() => { setAssignmentId(null); refresh(); }} />}

        <div className="tx-controls">
          <div className="tx-search-wrap">
            <FaSearch className="tx-search-icon" />
            <input
              type="text"
              placeholder="Search transactions..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
              className="tx-search-input"
            />
            {search && <FaTimes className="tx-search-clear" onClick={() => setSearch('')} />}
          </div>

          <div className="tx-filters-row">
            <div className="tx-type-chips">
              {['all', 'income', 'expense'].map(t => (
                <button
                  key={t}
                  onClick={() => { setFilter(t); setCurrentPage(1); }}
                  className={`tx-chip ${filter === t ? 'active' : ''} ${t !== 'all' ? t : ''}`}
                >
                  {t === 'all' ? 'All' : t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>

            <div className="tx-sort-group">
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="tx-select">
                <option value="date">Date</option>
                <option value="amount">Amount</option>
              </select>
              <button onClick={() => setSortOrder(o => o === 'desc' ? 'asc' : 'desc')} className="tx-order-btn" title={sortOrder === 'desc' ? 'Newest first' : 'Oldest first'}>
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
          <div className="tx-table">
            <div className="tx-table-head">
              <div className="tx-th">Type</div>
              <div className="tx-th">Category</div>
              <div className="tx-th">Amount</div>
              <div className="tx-th">Date</div>
              <div className="tx-th tx-th--note">Note</div>
              <div className="tx-th tx-th--actions">Actions</div>
            </div>

            <div className="tx-table-body">
              {transactions.map((t, i) => (
                <div key={t.id} className={`tx-row ${t.type}`} style={{ animationDelay: `${i * 0.04}s` }}>
                  <div className="tx-cell tx-cell-type">
                    <span className={`tx-type-badge ${t.type}`}>{t.type}</span>
                  </div>
                  <div className="tx-cell tx-cell-cat" style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', alignItems: 'flex-start' }}>
                    <span className="tx-cat-badge">{t.category}</span>
                    {t.isAnomaly && (
                      <span className="anomaly-warning-badge" title={t.anomalyReason} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.68rem', background: '#fffbeb', border: '1px solid #fde68a', color: '#b45309', padding: '0.1rem 0.35rem', borderRadius: '4px', fontWeight: 600 }}>
                        <FaExclamationTriangle style={{ fontSize: '0.62rem' }} /> Unusual
                      </span>
                    )}
                  </div>
                  <div className={`tx-cell tx-cell-amount ${t.type}`}>
                    {t.currency && <span className="tx-amount-sign">{t.type === 'income' ? '+' : '-'}</span>}
                    <span>{formatTransactionMoney(t.amount, t.currency)}</span>
                  </div>
                  <div className="tx-cell tx-cell-date">{t.date}</div>
                  <div className="tx-cell tx-cell-note">{t.note || <span className="tx-no-note">—</span>}</div>
                  <div className="tx-cell tx-cell-actions">
                    {t.legacy && !t.currency && <button onClick={() => handleEdit(t)}>Review currency</button>}
                    {t.currency && !t.postingId && <button onClick={() => setAssignmentId(t.id)}>Assign account</button>}
                    {t.postingId && <span>{t.postingStatus === 'reversed' ? 'Reversed' : 'Posted'}</span>}
                    {!t.legacy && !t.postingId && <>
                    <button onClick={() => handleEdit(t)} className="tx-action-btn edit" title="Edit"><FaEdit /></button>
                    <button onClick={() => handleDelete(t.id)} className="tx-action-btn delete" title="Delete"><FaTrash /></button>
                    </>}
                  </div>
                </div>
              ))}
              {transactions.length === 0 && (
                <div className="tx-empty">
                  <p>{active ? active.listError || 'No transactions found' : 'Loading transactions…'}</p>
                  {hasActiveFilters && <button onClick={clearFilters} className="tx-clear-btn">Clear filters</button>}
                </div>
              )}
            </div>
          </div>
        </div>

        {totalPages > 1 && (
          <div className="tx-pagination">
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
          </div>
        )}
      </div>

      {showEditModal && (
        <div className="tx-modal-overlay" onClick={() => setShowEditModal(false)}>
          <div className="tx-modal" onClick={e => e.stopPropagation()}>
            <button className="tx-modal-close" onClick={() => setShowEditModal(false)}><FaTimes /></button>
            <h2>{editingTransaction.legacy ? 'Confirm original currency' : 'Edit Transaction'}</h2>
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
                  <label>Amount ({editingTransaction.currency})</label>
                  <input type="text" inputMode="decimal" name="amount" value={formData.amount} onChange={handleInputChange} required />
                </div>
                <div className="tx-form-group">
                  <label>Type</label>
                  <select name="type" value={formData.type} onChange={handleInputChange} required>
                    <option value="expense">Expense</option>
                    <option value="income">Income</option>
                  </select>
                </div>
              </div>
              <div className="tx-form-group">
                <label>Category</label>
                <input type="text" name="category" value={formData.category} onChange={handleInputChange} required />
              </div>
              <div className="tx-form-group">
                <label>Date</label>
                <input type="date" name="date" value={formData.date} onChange={handleInputChange} required />
              </div>
              <div className="tx-form-group">
                <label>Note</label>
                <textarea name="note" value={formData.note} onChange={handleInputChange} rows="3" />
              </div>
              <div className="tx-form-actions">
                <button type="submit" className="tx-save-btn">Update Transaction</button>
                <button type="button" className="tx-cancel-btn" onClick={() => setShowEditModal(false)}>Cancel</button>
              </div>
              </>}
            </form>
          </div>
        </div>
      )}
    </>
  );
}

export default Transactions;
