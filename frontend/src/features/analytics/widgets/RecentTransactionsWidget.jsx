import { useTranslation } from '../../../utils/LanguageContext';
import { formatTransactionMoney } from '../../../utils/transactionMoney';

export function RecentTransactionsWidget({ transactions, loading, error }) {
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
    <div className="dashboard-subpanel-card recent-activity">
      <h3>{t('widgets.transactionsTitle')}</h3>
      <div className="panel-content-list mm-table-region" tabIndex={0} role="region" aria-label="Recent transaction table">
        {!transactions || transactions.length === 0 ? (
          <div className="panel-empty-state">{t('widgets.noTransactions')}</div>
        ) : (
          <table className="recent-tx-table mm-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Category</th>
                <th scope="col">Note</th>
                <th scope="col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <tr key={tx.id}>
                  <td>{tx.date}</td>
                  <td>
                    <span className="tx-cat-badge">
                      {tx.category}
                    </span>
                  </td>
                  <td>{tx.note || '-'}</td>
                  <td>
                    {tx.currency && (tx.type === 'income' ? '+ ' : '- ')}{formatTransactionMoney(tx.amount, tx.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default RecentTransactionsWidget;
