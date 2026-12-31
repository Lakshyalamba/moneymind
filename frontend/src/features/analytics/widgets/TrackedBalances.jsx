import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FiArrowUpRight } from 'react-icons/fi';
import { useLedgerRead } from '../../accounts/ledgerClient';
import { formatCurrency } from '../../../utils/formatters';
import { Badge } from '../../../components/ui/Elements';

export default function TrackedBalances() {
  const [revision, setRevision] = useState(0);
  const { data, error } = useLedgerRead('/api/accounts?limit=1', revision);
  const amounts = data?.trackedAssets ?? [];

  return <section className="overview-balance" aria-labelledby="overview-balance-title">
    <div className="overview-balance-top">
      <h2 id="overview-balance-title">Tracked balance</h2>
      <Link to="/accounts">View accounts <FiArrowUpRight aria-hidden="true" /></Link>
    </div>
    {error ? <div role="status">Account balance is temporarily unavailable.
      <button type="button" className="mm-button mm-button--quiet" onClick={() => setRevision(value => value + 1)}>Retry balances</button>
    </div> : !data ? <div role="status"><span className="mm-skeleton" /> <span className="mm-sr-only">Loading account balances…</span></div>
      : amounts.length ? <dl>{amounts.map(asset => <div key={asset.currency}>
        <dt>{asset.currency}</dt><dd className="mm-money">{formatCurrency(asset.balance, asset.currency)}</dd>
      </div>)}</dl>
      : <p><Link to="/accounts">Add an account</Link> to see your tracked balance.</p>}
    <div className="overview-balance-note">
      Balances from tracked accounts, listed by currency.
      {data?.completeness && !data.completeness.complete && <Badge tone="warning">Coverage may be incomplete</Badge>}
    </div>
  </section>;
}
