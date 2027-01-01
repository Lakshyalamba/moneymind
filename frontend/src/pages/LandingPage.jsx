import { Link } from 'react-router-dom';
import { FiArrowRight, FiCreditCard, FiGitBranch, FiMessageCircle, FiTrendingUp, FiUpload } from 'react-icons/fi';
import { Brand } from '../components/ui/Elements';
import ThemeSelect from '../components/ui/ThemeSelect';
import { hostedPortfolio } from '../utils/portfolioMode';
import '../styles/landing.css';

const capabilities = [
  { title: 'Track your money', detail: 'Review account activity and cash flow by currency.', icon: FiCreditCard },
  { title: 'Review statements', detail: 'Check extracted records and duplicates before posting.', icon: FiUpload },
  { title: 'Ask Copilot', detail: 'Ask about recorded activity and inspect supporting evidence.', icon: FiMessageCircle },
  { title: 'Compare a what-if', detail: 'See how a purchase, income change, or new bill could affect your balance.', icon: FiGitBranch }
];

export default function LandingPage() {
  return <div className="public-page">
    <header className="public-nav">
      <Brand />
      <nav aria-label="Public navigation">
        <a className="mm-button mm-button--quiet public-feature-link" href="#features">Features</a>
        <Link className="mm-button mm-button--quiet" to="/login">Sign in</Link>
        <ThemeSelect compact />
      </nav>
    </header>
    <main>
      <section className="public-hero">
        <div className="public-copy">
          <h1>Understand your money.<br /><em>Plan your next move.</em></h1>
          <p>{hostedPortfolio
            ? 'Explore a synthetic portfolio with an invited demo account. Use sample data only.'
            : 'Track where your money goes, see upcoming bills, and compare what-if scenarios with your own numbers.'}</p>
          <div className="public-actions">
            {hostedPortfolio
              ? <Link className="mm-button mm-button--primary" to="/login">Sign in to the demo <FiArrowRight aria-hidden="true" /></Link>
              : <><Link className="mm-button mm-button--primary" to="/signup">Create an account <FiArrowRight aria-hidden="true" /></Link>
                <Link className="mm-button" to="/login">Sign in</Link></>}
          </div>
          {hostedPortfolio && <p>Copilot runs in Controlled demo mode. PDF uploads, Google sign-in, background jobs and webhooks are unavailable.</p>}
        </div>
        <div className="public-feature-panel">
          <p><FiTrendingUp aria-hidden="true" /> From records to decisions</p>
          <ol>
            <li><span>Record</span><strong>Accounts, transactions and statements</strong></li>
            <li><span>Understand</span><strong>Spending, upcoming bills and goals</strong></li>
            <li><span>Compare</span><strong>Forecasts and what-if scenarios</strong></li>
          </ol>
        </div>
      </section>
      <section className="public-features" id="features" aria-labelledby="capabilities-title">
        <h2 id="capabilities-title">Your financial workspace</h2>
        <ul>{capabilities.map(({ title, detail, icon: Icon }) => <li className="mm-card" key={title}>
          <Icon aria-hidden="true" /><h3>{title}</h3><p>{detail}</p>
        </li>)}</ul>
      </section>
    </main>
    <footer className="public-footer"><Brand /><p>Forecasts and simulations are estimates for planning.</p></footer>
  </div>;
}
