import { requestSchema, responseSchema } from './contracts.js';

const errors = {
  400: 'Invalid JSON or question', 401: 'Session required', 403: 'Request denied',
  409: 'Browser session changed', 413: 'Body too large', 415: 'Unsupported encoding',
  422: 'Context limit exceeded', 429: 'Shared request or tool quota exceeded',
  503: 'Copilot or a dependency is unavailable', 504: 'Execution deadline exceeded'
};

export const copilotOpenApi = {
  '/api/ai/copilot': {
    post: {
      summary: 'Ask the read-only MoneyMind Copilot',
      description: 'Version 1 response on both /api and /api/v1. Tool execution and owner identity are resolved server-side.',
      security: [{ browserSession: [] }, { bearerSession: [] }],
      parameters: [
        { in: 'header', name: 'X-MoneyMind-Session-Context', schema: { type: 'string' }, description: 'Required for cookie sessions' },
        { in: 'header', name: 'X-CSRF-Token', schema: { type: 'string' }, description: 'Required for cookie sessions' }
      ],
      requestBody: { required: true, content: { 'application/json': { schema: requestSchema } } },
      responses: {
        200: { description: 'Verified evidence or explicit abstention', content: { 'application/json': { schema: responseSchema } } },
        ...Object.fromEntries(Object.entries(errors).map(([status, description]) => [status, { description }]))
      }
    }
  }
};
