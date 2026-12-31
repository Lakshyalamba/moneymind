const json = schema => ({ 'application/json': { schema } });
const string = { type: 'string' };
const csrf = { name: 'X-CSRF-Token', in: 'header', schema: string,
  description: 'Required for browser POSTs. Obtain through the CSRF endpoint in the same cookie jar.' };
const context = { name: 'X-MoneyMind-Session-Context', in: 'header', schema: string,
  description: 'Required when acting on a browser session. Use the current session context response header.' };
const replies = entries => Object.fromEntries(entries.map(([status, description]) => [status, { description }]));

function credentials(signup) {
  const fields = { email: { type: 'string', format: 'email' }, password: { type: 'string', format: 'password' },
    ...(signup ? { name: string } : {}) };
  return { post: {
    summary: signup ? 'Register and establish a session' : 'Establish a session with credentials',
    description: 'Browsers use cookies, a trusted Origin and an entry CSRF proof. The separate bearer client uses no Origin or cookies and sends X-MoneyMind-Client: bearer.',
    parameters: [csrf],
    requestBody: { required: true, content: json({ type: 'object', required: Object.keys(fields), properties: fields }) },
    responses: replies([[signup ? 201 : 200, 'User and message; browser session cookies or bearer access token'],
      [400, 'Invalid body or credentials'], [403, 'Browser origin or proof denied'], [429, 'Request quota reached']])
  } };
}

const sessionPost = (summary, successful) => ({ post: {
  summary, parameters: [csrf, context],
  responses: replies([[200, successful], [401, 'Required refresh credential missing or invalid'],
    [403, 'Browser origin or proof denied'], [409, 'Browser session context changed'], [429, 'Request quota reached'],
    [503, 'Session operation unavailable']])
} });

export const authPaths = {
  '/api/auth/csrf': { get: {
    summary: 'Issue a proof for the current browser cookie context',
    parameters: [{ name: 'intent', in: 'query', schema: { type: 'string', enum: ['entry'] },
      description: 'For login or signup only. Omit for an authenticated browser session.' }],
    responses: { 200: { description: 'Current proof', content: json({ type: 'object', required: ['csrfToken'],
      properties: { csrfToken: string } }) }, ...replies([[403, 'Browser origin denied'], [429, 'Request quota reached']]) }
  } },
  '/api/login': credentials(false),
  '/api/signup': credentials(true),
  '/api/auth/refresh-token': sessionPost('Rotate the current browser session credential', 'New session cookies'),
  '/api/auth/logout': { post: {
    summary: 'Revoke the current session and clear browser credentials', parameters: [csrf, context],
    responses: replies([[200, 'Logged out'], [403, 'Browser origin or proof denied'],
      [409, 'Browser session context changed'], [429, 'Request quota reached'], [503, 'Session operation unavailable']])
  } },
  '/api/profile': { get: {
    summary: 'Read the current owner profile and browser session context',
    security: [{ browserSession: [] }, { bearerSession: [] }],
    responses: replies([[200, 'Current user'], [401, 'Authentication required'], [404, 'User unavailable'],
      [429, 'Request quota reached']])
  } }
};
