import { useState, useSyncExternalStore } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FaArrowLeft, FaRobot, FaChartLine, FaShieldAlt } from 'react-icons/fa';
import { apiMessage, browserAuth, logout } from '../../utils/auth';
import GoogleOAuthButton from './GoogleOAuthButton';

import '../../styles/auth.css';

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
    <div className="auth-page">
      <Link to="/" className="back-button-top">
        <FaArrowLeft /> Back to Home
      </Link>
      <div className="auth-split">
        <div className="auth-left">
          <div className="auth-left-content">
            <div className="auth-brand">
              <h1 className="auth-brand-logo">MoneyMind</h1>
              <p className="auth-brand-tagline">Know your money. Grow it smarter.</p>
            </div>

            <div className="auth-illustration">
              <div className="illu-card illu-card-1">
                <FaRobot />
                <span>AI insights on your spending</span>
              </div>
              <div className="illu-card illu-card-2">
                <FaChartLine />
                <span>Track every rupee effortlessly</span>
              </div>
              <div className="illu-card illu-card-3">
                <FaShieldAlt />
                <span>Your data stays private</span>
              </div>
            </div>

            <div className="auth-testimonial">
              <p>"I finally know where my money goes each month."</p>
              <span>— Priya Sharma, Software Engineer</span>
            </div>

            <div className="auth-left-bg-circles">
              <div className="auth-circle auth-circle-1" />
              <div className="auth-circle auth-circle-2" />
              <div className="auth-circle auth-circle-3" />
            </div>
          </div>
        </div>

        <div className="auth-right">
          <div className="auth-container">
            <div className="auth-header">
              <h1 className="auth-logo">MoneyMind</h1>
              <h2 className="auth-title">Welcome Back</h2>
              <p className="auth-subtitle">Sign in to your account to continue</p>
            </div>

            {message && (
              <div className={`message ${messageType}`}>
                {message}
              </div>
            )}

            {search.get('google') === 'failed' && (
              <p role="alert">Google sign-in could not complete. Try again or sign in with your password to link Google from your profile.</p>
            )}
            <GoogleOAuthButton />
            <div className="auth-divider">or continue with email</div>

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
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  className="form-input"
                  placeholder="Enter your email"
                  disabled={isLoggingIn}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="password-input" className="form-label">Password</label>
                <input
                  id="password-input"
                  type="password"
                  name="password"
                  value={formData.password}
                  onChange={handleChange}
                  className="form-input"
                  placeholder="Enter your password"
                  disabled={isLoggingIn}
                  required
                />
              </div>

              <button type="submit" className="auth-button" disabled={isLoggingIn}>
                {isLoggingIn ? 'Logging In...' : 'Sign In'}
              </button>
            </form>

            <div className="auth-link">
              Don't have an account? <Link to="/signup">Create one here</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Login;
