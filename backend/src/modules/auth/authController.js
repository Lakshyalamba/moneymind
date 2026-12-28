import passport from 'passport';
import { handleRouteError } from '../../shared/errors/handler.js';
import * as authService from './authService.js';
import { bearerSignIn, browserCredentials } from './browserPolicy.js';
import * as sessions from './sessionService.js';

export const handleGoogleAuth = (req, res, next) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(501).json({ error: 'Google authentication is not configured on the server.' });
  }
  const authOptions = {
    scope: ['profile', 'email']
  };
  
  if (req.query.prompt === 'select_account') {
    authOptions.prompt = 'select_account';
  }
  
  passport.authenticate('google', authOptions)(req, res, next);
};

export const handleGoogleCallback = (req, res, next) => {
  const firstFrontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173')
    .split(',')
    .map(url => url.trim())
    .filter(Boolean)[0] || 'http://localhost:5173';

  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.redirect(`${firstFrontendUrl}/login?error=oauth_not_configured`);
  }
  
  passport.authenticate('google', { session: false }, async (err, user) => {
    if (err || !user) {
      console.error('Google OAuth authentication failed.');
      return res.redirect(`${firstFrontendUrl}/login?error=oauth_failed`);
    }
    
    try {
      sessions.setTokenCookies(res, await sessions.createSession(user.id), { newSession: true });
      res.redirect(`${firstFrontendUrl}/dashboard`);
    } catch {
      console.error('Google OAuth session creation failed.');
      res.redirect(`${firstFrontendUrl}/login?error=oauth_failed`);
    }
  })(req, res, next);
};

export const refreshTokens = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { refresh } = browserCredentials(req);
  if (!refresh) {
    return res.status(401).json({ error: 'No refresh token provided' });
  }
  try {
    const credentials = await sessions.rotateSession(refresh);
    if (!credentials) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }
    sessions.setTokenCookies(res, credentials);
    return res.json({ message: 'Tokens refreshed successfully' });
  } catch {
    console.error('Session refresh failed.');
    return res.status(503).json({ error: 'Session refresh is temporarily unavailable' });
  }
};

export const logout = async (req, res) => {
  try {
    await sessions.revokeSession(sessions.accessFromRequest(req), browserCredentials(req).refresh);
    sessions.clearTokenCookies(res);
    return res.json({ message: 'Logged out successfully' });
  } catch {
    console.error('Session revocation failed.');
    return res.status(503).json({ error: 'Session revocation is temporarily unavailable' });
  }
};

export const signup = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const { name, email, password } = req.body;
    const { user, credentials } = await authService.registerUser(name, email, password);
    const client = bearerSignIn(req);
    if (!client) {
      sessions.setTokenCookies(res, credentials, { newSession: true });
    }
    res.status(201).json({
      message: 'User created successfully',
      user: { id: user.id, name: user.name, email: user.email },
      ...(client ? { token: credentials.accessToken } : {})
    });
  } catch (error) {
    if (error.message === 'User already exists') {
      return res.status(400).json({ error: error.message });
    }
    console.error('Signup failed.');
    return res.status(500).json({ error: 'Internal server error' });
  }
};

export const login = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const { email, password } = req.body;
    const user = await authService.authenticateUser(email, password);
    const credentials = await sessions.createSession(user.id);
    const client = bearerSignIn(req);
    if (!client) {
      sessions.setTokenCookies(res, credentials, { newSession: true });
    }
    res.json({
      message: 'Login successful',
      user: { id: user.id, name: user.name, email: user.email },
      ...(client ? { token: credentials.accessToken } : {})
    });
  } catch (error) {
    if (error.message === 'Invalid email or password') {
      return res.status(400).json({ error: error.message });
    }
    console.error('Login failed.');
    return res.status(500).json({ error: 'Internal server error' });
  }
};

export const getProfile = async (req, res) => {
  try {
    const user = await authService.getUserById(req.user.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ user });
  } catch (error) {
    return handleRouteError(res, error, 'Profile fetch');
  }
};

export const updateProfile = async (req, res) => {
  try {
    const user = await authService.updateUserProfile(req.user.userId, req.body);
    res.json({ user, message: 'Profile updated successfully' });
  } catch (error) {
    return handleRouteError(res, error, 'Profile update');
  }
};
