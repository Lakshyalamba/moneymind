import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FiArrowLeft, FiCheck, FiEye, FiEyeOff } from 'react-icons/fi';
import { Brand } from '../../components/ui/Elements';
import ThemeSelect from '../../components/ui/ThemeSelect';
import '../../styles/auth.css';

export function AuthFrame({ title, subtitle, children, footer }) {
  return <main className="auth-page">
    <header className="auth-topbar">
      <Brand />
      <div><Link className="mm-button mm-button--quiet" to="/"><FiArrowLeft aria-hidden="true" /> Home</Link><ThemeSelect compact /></div>
    </header>
    <div className="auth-split">
      <div className="auth-left">
        <div className="auth-left-content">
          <p className="auth-kicker">Personal finance workspace</p>
          <p className="auth-statement">See where your money goes. Plan where it could go.</p>
          <ul>
            <li><FiCheck aria-hidden="true" /> Track accounts and spending by currency</li>
            <li><FiCheck aria-hidden="true" /> Ask Copilot about your recorded activity</li>
            <li><FiCheck aria-hidden="true" /> Compare decisions before you make them</li>
          </ul>
        </div>
        <div className="auth-motif" aria-hidden="true"><span /><span /><span /></div>
      </div>
      <section className="auth-right" aria-labelledby="auth-title">
        <div className="auth-container">
          <header className="auth-header"><h1 id="auth-title">{title}</h1><p>{subtitle}</p></header>
          {children}
          <div className="auth-link">{footer}</div>
        </div>
      </section>
    </div>
  </main>;
}

export function PasswordField({ newPassword = false, ...props }) {
  const [visible, setVisible] = useState(false);
  return <div className="form-group">
    <label htmlFor="password-input">Password</label>
    <div className="auth-password-field">
      <input id="password-input" name="password" type={visible ? 'text' : 'password'} className="mm-field"
        autoComplete={newPassword ? 'new-password' : 'current-password'} required {...props} />
      <button className="mm-icon-button" type="button" aria-pressed={visible}
        aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(value => !value)}>
        {visible ? <FiEyeOff aria-hidden="true" /> : <FiEye aria-hidden="true" />}
      </button>
    </div>
  </div>;
}
