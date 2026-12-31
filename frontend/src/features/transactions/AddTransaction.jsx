import { PageHeading } from '../../components/ui/Elements';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaArrowUp, FaArrowDown, FaCheck, FaCalendar, FaTag, FaPencilAlt } from 'react-icons/fa';
import { apiRequest, API_BASE_URL } from '../../utils/auth';
import { useAccountChoices } from '../accounts/ledgerClient';
import { useLatestRequest } from '../../utils/useLatestRequest';
import '../../styles/addTransaction.css';
import { formatTransactionMoney, transactionCurrencies } from '../../utils/transactionMoney';

const EXPENSE_CATEGORIES = ['Food', 'Transport', 'Shopping', 'Bills', 'Entertainment', 'Healthcare', 'Education', 'Rent', 'Utilities', 'Other'];
const INCOME_CATEGORIES = ['Salary', 'Freelance', 'Business', 'Investment', 'Rental', 'Gift', 'Refund', 'Other'];

function AddTransaction() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [accountId, setAccountId] = useState('');
  const choices = useAccountChoices();
  const { start } = useLatestRequest();
  const previous = useRef(null);
  const inflight = useRef(false);
  const [success, setSuccess] = useState(false);
  const [errors, setErrors] = useState({});
  const [formData, setFormData] = useState({
    amount: '',
    currency: 'INR',
    type: 'expense',
    category: '',
    date: new Date().toISOString().split('T')[0],
    note: ''
  });

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => navigate('/dashboard'), 1200);
    return () => clearTimeout(timer);
  }, [success, navigate]);

  const categories = formData.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  const handleChange = (e) => {
    if (e.target.name === 'currency') setAccountId('');
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setErrors({ ...errors, [e.target.name]: '' });
  };

  const setCategory = (cat) => {
    setFormData({ ...formData, category: cat });
    setErrors({ ...errors, category: '' });
  };

  const setDatePreset = (preset) => {
    const today = new Date();
    let date;
    if (preset === 'today') {
      date = today;
    } else if (preset === 'yesterday') {
      date = new Date(today);
      date.setUTCDate(date.getUTCDate() - 1);
    } else {
      date = today;
    }
    setFormData({ ...formData, date: date.toISOString().split('T')[0] });
  };

  const validate = () => {
    const errs = {};
    if (!(formData.currency === 'JPY' ? /^\d{1,8}$/ : /^\d{1,8}(?:\.\d{1,2})?$/).test(formData.amount) || !/[1-9]/.test(formData.amount)) errs.amount = 'Enter a positive amount at the supported currency precision';
    if (!formData.category.trim()) errs.category = 'Select or enter a category';
    if (!formData.date) errs.date = 'Select a date';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (inflight.current || !validate()) return;
    inflight.current = true;
    setLoading(true);
    const { signal, isCurrent } = start();
    const body = JSON.stringify({ ...formData, ...(accountId && { accountId }) });
    if (previous.current?.body !== body) previous.current = { body, key: crypto.randomUUID() };

    try {
      const response = await apiRequest(`${API_BASE_URL}/api/transactions`, {
        method: 'POST', signal, body, headers: { 'Idempotency-Key': previous.current.key }
      });
      if (!isCurrent()) return;
      if (response.ok) {
        await response.json();
        if (!isCurrent()) return;
        previous.current = null;
        setSuccess(true);
      } else if (response.status === 401) {
        navigate('/login');
      } else {
        const data = await response.json().catch(() => ({}));
        if (!isCurrent()) return;
        setErrors({ [data.field || 'form']: data.error || 'Failed to add transaction' });
      }
    } catch (error) {
      if (isCurrent()) setErrors({ form: 'Error adding transaction' });
    } finally {
      inflight.current = false;
      if (isCurrent()) setLoading(false);
    }
  };

  const formattedAmount = formData.amount
    ? formatTransactionMoney(formData.amount, formData.currency)
    : '';

  return (
    <>
      <PageHeading title="Add transaction" subtitle="Record income or an expense with an exact amount and date." />

      <div className="at-form-container">
        {success ? (
          <div className="at-success" role="status">
            <div className="at-success-icon"><FaCheck /></div>
            <h2>Transaction Added!</h2>
            <p>Redirecting to dashboard...</p>
          </div>
        ) : (
          <form className="at-form" onSubmit={handleSubmit} noValidate>
            {errors.form && <div className="at-form-error" role="alert">{errors.form}</div>}

            <div className="at-type-toggle">
              <button
                type="button" aria-pressed={formData.type === 'expense'}
                className={`at-type-btn ${formData.type === 'expense' ? 'active expense' : ''}`}
                onClick={() => setFormData({ ...formData, type: 'expense', category: '' })}
              >
                <FaArrowDown /> Expense
              </button>
              <button
                type="button" aria-pressed={formData.type === 'income'}
                className={`at-type-btn ${formData.type === 'income' ? 'active income' : ''}`}
                onClick={() => setFormData({ ...formData, type: 'income', category: '' })}
              >
                <FaArrowUp /> Income
              </button>
            </div>

            <div className="at-form-row">
              <div className="at-field">
                <label htmlFor="tx-amount" className="at-label">
                  <FaTag className="at-field-icon" /> Amount
                </label>
                <div className="at-amount-wrap">
                  <select aria-label="Transaction currency" name="currency" value={formData.currency} onChange={handleChange}>
                    {transactionCurrencies.map(code => <option key={code}>{code}</option>)}
                  </select>
                  <input
                    id="tx-amount"
                    type="text" inputMode="decimal"
                    name="amount"
                    value={formData.amount}
                    onChange={handleChange}
                    className={`at-input at-amount-input ${errors.amount ? 'error' : ''}`}
                    placeholder="0.00"
                    required
                  />
                </div>
                {formattedAmount && <span className="at-amount-preview">{formattedAmount}</span>}
                {errors.amount && <span className="at-error">{errors.amount}</span>}
              </div>

              <div className="at-field">
                <label htmlFor="tx-date" className="at-label">
                  <FaCalendar className="at-field-icon" /> Date
                </label>
                <input
                  id="tx-date"
                  type="date"
                  name="date"
                  value={formData.date}
                  onChange={handleChange}
                  className={`at-input ${errors.date ? 'error' : ''}`}
                  required
                />
                <div className="at-date-presets">
                  <button type="button" className="at-date-chip" onClick={() => setDatePreset('today')}>Today</button>
                  <button type="button" className="at-date-chip" onClick={() => setDatePreset('yesterday')}>Yesterday</button>
                </div>
                {errors.date && <span className="at-error">{errors.date}</span>}
              </div>
            </div>

            <div className="at-field">
              <label htmlFor="tx-category" className="at-label">
                <FaTag className="at-field-icon" /> Category
              </label>
              <div className="at-category-chips">
                {categories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    className={`at-cat-chip ${formData.category === cat ? 'active' : ''} ${formData.type === 'expense' ? 'expense' : 'income'}`}
                    onClick={() => setCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="at-custom-cat">
                <FaPencilAlt className="at-field-icon-sm" />
                <input
                  id="tx-category"
                  type="text"
                  name="category"
                  value={formData.category}
                  onChange={handleChange}
                  className={`at-input at-cat-input ${errors.category ? 'error' : ''}`}
                  placeholder="Or type a custom category..."
                />
              </div>
              {errors.category && <span className="at-error">{errors.category}</span>}
            </div>

            <div className="at-field">
              <label htmlFor="tx-note" className="at-label">
                <FaPencilAlt className="at-field-icon" /> Note <span className="at-optional">(optional)</span>
              </label>
              <textarea
                id="tx-note"
                name="note"
                value={formData.note}
                onChange={handleChange}
                className="at-input at-textarea"
                placeholder="Add a note or description..."
                rows="3"
              />
            </div>

            <div className="at-field">
              <label htmlFor="tx-account" className="at-label">Financial account</label>
              <select id="tx-account" className="at-input" value={accountId} onChange={event => setAccountId(event.target.value)}>
                <option value="">Leave unassigned</option>
                {(choices.accounts ?? []).filter(account => account.currency === formData.currency).map(account =>
                  <option key={account.id} value={account.id}>{account.name} ({account.currency})</option>
                )}
              </select>
              {choices.error && <span role="alert">{choices.error}</span>}
            </div>
            <button type="submit" className="at-submit" disabled={loading}>
              {loading ? (
                <><span className="at-spinner"></span> Adding...</>
              ) : (
                <>Add {formData.type === 'income' ? 'Income' : 'Expense'}</>
              )}
            </button>
          </form>
        )}
      </div>
    </>
  );
}

export default AddTransaction;