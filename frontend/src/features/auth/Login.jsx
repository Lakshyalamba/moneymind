import { useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiMessage, browserAuth, logout } from '../../utils/auth';
import { hostedPortfolio } from '../../utils/portfolioMode';
import GoogleOAuthButton from './GoogleOAuthButton';
import { AuthFrame, PasswordField } from './AuthFrame';
import { Notice } from '../../components/ui/Elements';


function Login() {
  const session = useSyncExternalStore(browserAuth.subscribe, browserAuth.getSnapshot);
  const [isRetryingLogout, setRetryingLogout] = useState(false);
  const [formData, setFormData] = useState({
    email: '',
    password: ''
  });
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const navigate = useNavigate();
  const [search] = useSearchParams();

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isLoggingIn) return;

    setMessage('');
    setMessageType('');
    setIsLoggingIn(true);

    try {
      const response = await browserAuth.signIn('login', formData);
      if (response.ok) {
        navigate('/dashboard', { replace: true });
      } else {
        setMessage(await apiMessage(response, 'Login failed'));
        setMessageType('error');
      }
    } catch (error) {
      setMessage('Network error. Please try again.');
      setMessageType('error');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const retryLogout = async () => {
    setRetryingLogout(true);
    const confirmed = await logout();
    setMessage(confirmed ? 'Server sign-out confirmed.' : 'Server sign-out could not be confirmed. Try again.');
    setMessageType(confirmed ? 'success' : 'error');
    setRetryingLogout(false);
  };

  return (
    <AuthFrame title="Sign in to MoneyMind" subtitle="Open your personal finance workspace."
      footer={hostedPortfolio ? 'Use the credentials issued for your synthetic demo account.'
        : <>New to MoneyMind? <Link to="/signup">Create an account</Link></>}>
      {message && <Notice tone={messageType === 'error' ? 'error' : undefined} status={messageType !== 'error'}>{message}</Notice>}
      {!hostedPortfolio && search.get('google') === 'failed' && (
        <p role="alert">Google sign-in could not complete. Try again or sign in with your password to link Google from your profile.</p>
      )}
      {!hostedPortfolio && <><GoogleOAuthButton /><div className="auth-divider">or continue with email</div></>}

      {session === 'logout-unconfirmed' && (
        <div role="alert">
          Signed out locally. Server sign-out has not been confirmed.
          <button type="button" onClick={retryLogout} disabled={isRetryingLogout}>Retry server sign-out</button>
        </div>
      )}
      {session === 'expired' && <p role="status">Your session expired. Sign in again.</p>}

      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="email-input" className="form-label">Email Address</label>
          <input
            id="email-input"
            type="email"
            autoComplete="email"
            name="email"
            value={formData.email}
            onChange={handleChange}
            className="mm-field"
            placeholder="Enter your email"
            disabled={isLoggingIn}
            required
          />
        </div>

        <PasswordField value={formData.password} onChange={handleChange} disabled={isLoggingIn} />

        <button type="submit" className="mm-button mm-button--primary auth-button" disabled={isLoggingIn}>
          {isLoggingIn ? 'Logging In...' : 'Sign In'}
        </button>
      </form>

    </AuthFrame>
  );
}

export default Login;
