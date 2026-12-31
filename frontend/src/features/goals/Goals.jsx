import { Dialog, Notice, PageHeading } from '../../components/ui/Elements';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaBullseye, FaEdit, FaTrash, FaTimes, FaCheckCircle, FaCalendarAlt, FaPlus, FaRocket } from 'react-icons/fa';
import { apiRequest, API_BASE_URL } from '../../utils/auth';
import '../../styles/goals.css';

// Goal amounts are stored to two decimal places. Display aggregates sum minor units.
const toPaise = amount => Math.round(Number(amount) * 100) || 0;
const showPaise = value => formatCurrency((value / 100).toFixed(2));

function Goals() {
  const navigate = useNavigate();
  const [goals, setGoals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingGoal, setEditingGoal] = useState(null);
  const [formData, setFormData] = useState({
    title: '',
    targetAmount: '',
    currentAmount: '',
    deadline: ''
  });

  useEffect(() => {
    fetchGoals();
  }, []);

  const fetchGoals = async () => {
    setLoadError('');
    try {
      const response = await apiRequest(`${API_BASE_URL}/api/goals`);
      if (response.ok) {
        const data = await response.json();
        setGoals(Array.isArray(data) ? data : []);
      } else if (response.status === 401) {
        navigate('/login');
      } else {
        setLoadError('Goals are temporarily unavailable.');
      }
    } catch {
      setLoadError('Goals could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  const summary = useMemo(() => {
    const totalTarget = goals.reduce((total, goal) => total + toPaise(goal.targetAmount), 0);
    const totalSaved = goals.reduce((total, goal) => total + toPaise(goal.currentAmount), 0);
    const completed = goals.filter(g => calculateProgress(g.currentAmount, g.targetAmount) >= 100).length;
    return { totalTarget, totalSaved, completed, total: goals.length };
  }, [goals]);

  function calculateProgress(current, target) {
    return target > 0 ? Math.min((parseFloat(current) / parseFloat(target)) * 100, 100) : 0;
  }

  function daysRemaining(deadline) {
    const diff = new Date(deadline) - new Date();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }

  const handleInputChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError('');
    try {
      let response;
      if (editingGoal) {
        response = await apiRequest(`${API_BASE_URL}/api/goals/${editingGoal.id}`, {
          method: 'PUT',
          body: JSON.stringify(formData)
        });
      } else {
        response = await apiRequest(`${API_BASE_URL}/api/goals`, {
          method: 'POST',
          body: JSON.stringify(formData)
        });
      }

      if (response.ok) {
        fetchGoals();
        resetForm();
      } else if (response.status === 401) {
        navigate('/login');
      } else {
        setFormError('The goal could not be saved. Check the amounts and deadline.');
      }
    } catch {
      setFormError('The goal could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (goal) => {
    setEditingGoal(goal);
    setFormData({
      title: goal.title,
      targetAmount: goal.targetAmount,
      currentAmount: goal.currentAmount,
      deadline: goal.deadline
    });
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to delete this goal?')) {
      try {
        const response = await apiRequest(`${API_BASE_URL}/api/goals/${id}`, {
          method: 'DELETE'
        });
        if (response.ok) {
          fetchGoals();
        }
      } catch (error) {
        console.error('Error deleting goal:', error);
      }
    }
  };

  const resetForm = () => {
    setFormData({ title: '', targetAmount: '', currentAmount: '', deadline: '' });
    setShowForm(false);
    setEditingGoal(null);
    setFormError('');
  };

  return (
    <>
      <PageHeading title="Savings goals" subtitle="Track saved amounts, targets, and deadlines in INR." />
      {loadError && <Notice tone="error">{loadError} <button className="mm-button" onClick={fetchGoals}>Retry</button></Notice>}

      {!loading && goals.length > 0 && (
        <div className="gl-summary-bar">
          <div className="gl-summary-item">
            <div className="gl-summary-icon target"><FaBullseye /></div>
            <div>
              <div className="gl-summary-label">Total Target</div>
              <div className="gl-summary-value">{showPaise(summary.totalTarget)}</div>
            </div>
          </div>
          <div className="gl-summary-divider"></div>
          <div className="gl-summary-item">
            <div className="gl-summary-icon saved"><FaRocket /></div>
            <div>
              <div className="gl-summary-label">Total Saved</div>
              <div className="gl-summary-value">{showPaise(summary.totalSaved)}</div>
            </div>
          </div>
          <div className="gl-summary-divider"></div>
          <div className="gl-summary-item">
            <div className="gl-summary-icon count"><FaCheckCircle /></div>
            <div>
              <div className="gl-summary-label">Completed</div>
              <div className="gl-summary-value">{summary.completed}/{summary.total}</div>
            </div>
          </div>
        </div>
      )}

      <div className="gl-toolbar">
        <button className="gl-add-btn" onClick={() => setShowForm(true)}>
          <FaPlus /> Add New Goal
        </button>
      </div>

      {loading ? (
        <div className="gl-loading">
          <div className="gl-spinner"></div>
          <p>Loading your goals...</p>
        </div>
      ) : (
        <>
          <div className="gl-grid">
            {goals.map(goal => {
              const pct = calculateProgress(goal.currentAmount, goal.targetAmount);
              const days = daysRemaining(goal.deadline);
              const remaining = Math.max(0, toPaise(goal.targetAmount) - toPaise(goal.currentAmount));

              return (
                <div key={goal.id} className="gl-card">
                  <div className="gl-card-body">
                    <div className="gl-card-top">
                      <div className="gl-card-icon-wrap"><FaBullseye aria-hidden="true" /></div>
                      <div className="gl-card-actions">
                        <button onClick={() => handleEdit(goal)} className="gl-action-btn edit" aria-label={'Update saved amount or details for ' + goal.title}><FaEdit aria-hidden="true" /> Update savings</button>
                        <button onClick={() => handleDelete(goal.id)} className="gl-action-btn delete" aria-label={'Delete goal ' + goal.title}><FaTrash /></button>
                      </div>
                    </div>

                    <h3 className="gl-card-title">{goal.title}</h3>

                    <div className="gl-progress-section">
                      <progress className="budget-meter" value={Math.max(0, pct)} max="100" aria-label={goal.title + ' goal progress'} />
                      <div className="gl-progress-info">
                        <span className="gl-progress-pct">{pct.toFixed(1)}%</span>
                        {pct >= 100 ? (
                          <span className="gl-progress-done">Goal achieved!</span>
                        ) : (
                          <span className="gl-progress-left">{showPaise(remaining)} left</span>
                        )}
                      </div>
                    </div>

                    <div className="gl-amounts">
                      <div className="gl-amount-item">
                        <span className="gl-amount-label">Target</span>
                        <span className="gl-amount-value">{formatCurrency(String(goal.targetAmount))}</span>
                      </div>
                      <div className="gl-amount-divider"></div>
                      <div className="gl-amount-item">
                        <span className="gl-amount-label">Saved</span>
                        <span className="gl-amount-value">{formatCurrency(String(goal.currentAmount))}</span>
                      </div>
                    </div>

                    <div className="gl-deadline">
                      <FaCalendarAlt className="gl-deadline-icon" />
                      <span>
                        {days > 0 ? `${days} days remaining` : days === 0 ? 'Due today' : 'Overdue'}
                      </span>
                      <span className="gl-deadline-date">{formatDate(goal.deadline)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {!loadError && goals.length === 0 && (
            <div className="gl-empty">
              <div className="gl-empty-icon"><FaBullseye /></div>
              <h3>No goals yet</h3>
              <p>Start by creating your first savings goal</p>
              <button className="gl-add-btn" onClick={() => setShowForm(true)}>
                <FaPlus /> Create Your First Goal
              </button>
            </div>
          )}
        </>
      )}

      {showForm && (
        <Dialog titleId="goal-dialog-title" className="gl-modal" onDismiss={resetForm}>
            <button className="gl-modal-close mm-icon-button" aria-label="Close goal editor" onClick={resetForm}><FaTimes /></button>
            <h2 id="goal-dialog-title">{editingGoal ? 'Update goal' : 'New savings goal'}</h2>
            {formError && <Notice tone="error">{formError}</Notice>}
            <form onSubmit={handleSubmit}>
              <div className="gl-form-group">
                <label htmlFor="goal-title">Goal Name</label>
                <input type="text" id="goal-title" name="title" value={formData.title} onChange={handleInputChange} placeholder="e.g., Emergency Fund" required />
              </div>
              <div className="gl-form-row">
                <div className="gl-form-group">
                  <label htmlFor="goal-targetAmount">Target Amount (₹)</label>
                  <input type="number" id="goal-targetAmount" name="targetAmount" value={formData.targetAmount} onChange={handleInputChange} step="0.01" placeholder="1,00,000" required />
                </div>
                <div className="gl-form-group">
                  <label htmlFor="goal-currentAmount">Saved So Far (₹)</label>
                  <input type="number" id="goal-currentAmount" name="currentAmount" value={formData.currentAmount} onChange={handleInputChange} step="0.01" placeholder="25,000" required />
                </div>
              </div>
              <div className="gl-form-group">
                <label htmlFor="goal-deadline">Deadline</label>
                <input type="date" id="goal-deadline" name="deadline" value={formData.deadline} onChange={handleInputChange} required />
              </div>
              <div className="gl-form-actions">
                <button type="submit" className="gl-save-btn" disabled={saving}>
                  {saving ? 'Saving…' : editingGoal ? 'Update goal' : 'Create goal'}
                </button>
                <button type="button" className="gl-cancel-btn" onClick={resetForm}>Cancel</button>
              </div>
            </form>
        </Dialog>
      )}
    </>
  );
}

export default Goals;