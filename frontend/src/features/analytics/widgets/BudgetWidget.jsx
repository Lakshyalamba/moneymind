import { Badge } from '../../../components/ui/Elements';
import { FaPlus } from 'react-icons/fa';
import { useTranslation } from '../../../utils/LanguageContext';
import { formatCurrency } from '../../../utils/formatters';

export function BudgetWidget({ userBudgets, loading, error, onManageBudgets, currency, language }) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className="dashboard-subpanel-card loading">
        <div className="widget-spinner" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="dashboard-subpanel-card error">
        <p className="error-text">{t('common.error')}</p>
      </div>
    );
  }

  return (
    <div className="dashboard-subpanel-card">
      <div className="panel-header-btn-row">
        <h3>{t('widgets.budgetsTitle')}</h3>
        {onManageBudgets && (
          <button className="panel-header-action-btn" onClick={onManageBudgets}>
            <FaPlus /> Manage
          </button>
        )}
      </div>
      <div className="panel-content-list">
        {!userBudgets || userBudgets.length === 0 ? (
          <div className="panel-empty-state">{t('widgets.noBudgets')}</div>
        ) : (
          userBudgets.map((b) => (
            <div key={b.id || b.category} className="budget-progress-item">
              <div className="budget-item-top">
                <span className="budget-item-cat">{b.category}</span>
                <span className="budget-item-ratio">
                  {formatCurrency(b.spent, currency, language)} / <strong>{formatCurrency(b.limit, currency, language)}</strong>
                </span>
              </div>
              <progress className="budget-meter" max="100" value={Math.min(100, Math.max(0, b.percentageUsed || 0))}
                aria-label={b.category + ' budget used'} />
              
              <div className="budget-item-top">
                <span>{(b.percentageUsed || 0).toFixed(0)}% used</span>
                {b.exceeded && <Badge tone="warning">Over budget</Badge>}
                {!b.exceeded && b.remaining != null && <span>{formatCurrency(b.remaining, currency, language)} remaining</span>}
              </div>
              <p className="chart-description">{b.hasData
                ? 'Projected spending ' + formatCurrency(b.projectedSpending, currency, language)
                : 'Not enough activity for a spending projection'}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default BudgetWidget;
