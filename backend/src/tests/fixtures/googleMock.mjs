import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const fixturePath = process.env.MONEYMIND_GOOGLE_MOCK_FILE;
if (!fixturePath) throw new Error('A synthetic Google fixture is required.');

globalThis.fetch = async (url, options) => {
  const fixtures = JSON.parse(await readFile(fixturePath, 'utf8'));
  if (url === 'https://oauth2.googleapis.com/token') {
    const body = options.body;
    const code = body.get('code');
    const fixture = Object.hasOwn(fixtures, code) ? fixtures[code] : undefined;
    const verifier = body.get('code_verifier');
    const matches = typeof verifier === 'string' &&
      createHash('sha256').update(verifier).digest('base64url') === fixture?.challenge;
    if (!matches || options.redirect !== 'error' || body.get('grant_type') !== 'authorization_code' ||
        body.get('client_id') !== process.env.GOOGLE_CLIENT_ID ||
        body.get('client_secret') !== process.env.GOOGLE_CLIENT_SECRET ||
        body.get('redirect_uri') !== process.env.BACKEND_URL + '/api/auth/google/callback') {
      return Response.json({ error: 'invalid_grant', error_description: 'synthetic-secret-do-not-disclose' }, { status: 400 });
    }
    return Response.json({ token_type: 'Bearer', access_token: code, id_token: 'untrusted-unused-fixture' });
  }

  if (url === 'https://openidconnect.googleapis.com/v1/userinfo' && options.redirect === 'error') {
    const code = options.headers.Authorization.slice('Bearer '.length);
    const fixture = Object.hasOwn(fixtures, code) ? fixtures[code] : undefined;
    return fixture ? Response.json(fixture.profile) : Response.json({}, { status: 401 });
  }
  throw new Error('The OAuth test forbids all other outbound requests.');
};
