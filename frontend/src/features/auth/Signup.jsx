import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiMessage, browserAuth } from '../../utils/auth';
import GoogleOAuthButton from './GoogleOAuthButton';
import { AuthFrame, PasswordField } from './AuthFrame';
import { Notice } from '../../components/ui/Elements';


function Signup() {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: ''
  });
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState('');
  const navigate = useNavigate();
  const [isSigningUp, setIsSigningUp] = useState(false);

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const validateEmail = (email) => {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSigningUp) return;

    if (!formData.name || !formData.email || !formData.password) {
      setMessage('All fields are required');
      setMessageType('error');
      return;
    }

    if (!validateEmail(formData.email)) {
      setMessage('Please enter a valid email address');
      setMessageType('error');
      return;
    }

    setIsSigningUp(true);
    try {
      const response = await browserAuth.signIn('signup', formData);
      if (response.ok) {
        navigate('/dashboard', { replace: true });
      } else {
        setMessage(await apiMessage(response, 'Signup failed'));
        setMessageType('error');
      }
    } catch (error) {
      setMessage('Network error. Please try again.');
      setMessageType('error');
    } finally {
      setIsSigningUp(false);
    }
  };

  return (
    <AuthFrame title="Create your account" subtitle="Start by adding an account or recording a transaction."
      footer={<>Already have an account? <Link to="/login">Sign in</Link></>}>
      {message && <Notice tone={messageType === 'error' ? 'error' : undefined} status={messageType !== 'error'}>{message}</Notice>}
      <GoogleOAuthButton />
      <div className="auth-divider">or create account with email</div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="name-input" className="form-label">Full Name</label>
          <input
            id="name-input"
            type="text"
            autoComplete="name"
            name="name"
            value={formData.name}
            onChange={handleChange}
            className="mm-field"
            placeholder="Enter your full name"
            required
          />
        </div>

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
            required
          />
        </div>

        <PasswordField newPassword value={formData.password} onChange={handleChange} disabled={isSigningUp} />

        <button type="submit" className="mm-button mm-button--primary auth-button" disabled={isSigningUp}>
          {isSigningUp ? 'Creating account…' : 'Create account'}
        </button>
      </form>

    </AuthFrame>
  );
}

export default Signup;
