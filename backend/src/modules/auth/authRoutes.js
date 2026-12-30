import { rateLimit } from '../../shared/middleware/rateLimit.js';
import express from 'express';
import { issueCsrf } from '../../shared/middleware/browserSecurity.js';
import { authenticateToken } from '../../shared/middleware/auth.js';
import { validateBody } from '../../shared/middleware/validation.js';
import * as authController from './authController.js';
import { createGoogleOAuth } from './googleOAuthController.js';

const router = express.Router();
const ownerQuota = rateLimit('oauth-link-owner', 30, { owner: true });

const signupSchema = {
  name: { required: true },
  email: { required: true, regex: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  password: { required: true }
};

const loginSchema = {
  email: { required: true, regex: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  password: { required: true }
};

// Google OAuth
const google = createGoogleOAuth();
router.post('/auth/google', google.signIn);
router.post('/auth/google/link', authenticateToken, ownerQuota, google.link);
router.get('/auth/google/callback', google.callback);

// Token / Session management
router.get('/auth/csrf', issueCsrf);
router.post('/auth/refresh-token', authController.refreshTokens);
router.post('/auth/logout', authController.logout);

// Credentials Auth
router.post('/signup', validateBody(signupSchema), authController.signup);
router.post('/login', validateBody(loginSchema), authController.login);

// Profile Management
router.get('/profile', authenticateToken, authController.getProfile);
router.put('/profile', authenticateToken, authController.updateProfile);

export default router;
