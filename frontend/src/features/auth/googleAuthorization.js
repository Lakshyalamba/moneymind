import { apiMessage, apiRequest } from '../../utils/auth.js';

export function googleRedirect(value) {
  const url = new URL(value);
  if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth' ||
      url.username || url.password || url.hash) {
    throw new Error('Google sign-in could not start.');
  }
  return url.href;
}

export async function startGoogleAuthorization(password) {
  const link = password !== undefined;
  const response = await apiRequest(link ? '/api/auth/google/link' : '/api/auth/google', {
    method: 'POST', ...(link ? { body: JSON.stringify({ password }) } : {})
  });
  if (!response.ok) throw new Error(await apiMessage(response, 'Google sign-in could not start.'));
  const { authorizationUrl } = await response.json();
  return googleRedirect(authorizationUrl);
}
