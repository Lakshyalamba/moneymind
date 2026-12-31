import { randomBytes } from 'node:crypto';
import express from 'express';
import { copilotOpenApi } from './modules/ai/copilot/openApi.js';
import ledgerRoutes from './modules/ledger/ledgerRoutes.js';
import { ledgerOpenApiPaths, ledgerSecuritySchemes } from './modules/ledger/ledgerOpenApi.js';
import authRoutes from './modules/auth/authRoutes.js';
import { authPaths } from './modules/auth/openApi.js';
import { importPaths } from './modules/imports/openApi.js';
import transactionsRoutes from './modules/transactions/transactionsRoutes.js';
import budgetsRoutes from './modules/budgets/budgetsRoutes.js';
import goalsRoutes from './modules/goals/goalsRoutes.js';
import { recurrencePaths } from './modules/recurrence/openApi.js';
import subscriptionsRoutes from './modules/subscriptions/subscriptionsRoutes.js';
import notificationsRoutes from './modules/notifications/notificationsRoutes.js';
import analyticsRoutes from './modules/analytics/analyticsRoutes.js';
import { simulationPaths } from './modules/simulation/routes.js';
import predictiveRoutes, { predictivePaths } from './modules/predictive/routes.js';
import processingRoutes from './modules/processing/statusRoutes.js';
import webhookRoutes from './modules/webhooks/webhookRoutes.js';

const router = express.Router();

// Mount domain modules
router.use(authRoutes);
router.use(transactionsRoutes);
router.use(ledgerRoutes);
router.use(budgetsRoutes);
router.use(goalsRoutes);
router.use(subscriptionsRoutes);
router.use(notificationsRoutes);
router.use(analyticsRoutes);
router.use(webhookRoutes);
router.use(processingRoutes);
router.use(predictiveRoutes);

// General/System Routes
// GET /api/openapi.json - OpenAPI Spec
router.get('/openapi.json', (req, res) => {
  res.json({
    openapi: '3.0.0',
    info: {
      title: 'MoneyMind API Documentation',
      version: '1.0.0',
      description: 'Locally verified personal finance API. See the engineering release checklist for production gates.'
    },
    components: { securitySchemes: ledgerSecuritySchemes },
    paths: {
      ...authPaths,
      ...copilotOpenApi,
      ...predictivePaths,
      ...simulationPaths,
      ...ledgerOpenApiPaths,
      ...recurrencePaths,
      ...importPaths,
      '/api/processing/jobs': {
        get: {
          summary: 'Read the latest owner-scoped background operations',
          security: [{ browserSession: [] }, { bearerSession: [] }],
          parameters: [
            { name: 'scheduleId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'X-MoneyMind-Session-Context', in: 'header', schema: { type: 'string' } }
          ],
          responses: {
            200: { description: 'Up to 25 recent statuses' },
            401: { description: 'Authentication required' },
            404: { description: 'Schedule unavailable' },
            409: { description: 'Browser session changed' },
            429: { description: 'Too many status requests' }
          }
        }
      },
      '/api/health/live': {
        get: { summary: 'Probe API process liveness', responses: { 200: { description: 'Live' } } }
      },
      '/api/health/ready': {
        get: { summary: 'Probe database and quota storage readiness', responses: {
          200: { description: 'Ready' }, 503: { description: 'Dependency unavailable or process draining' }
        } }
      },
      '/api/health': {
        get: {
          summary: 'Retrieve server status and database connectivity',
          responses: {
            200: { description: 'Success' }
          }
        }
      },
      '/api/transactions': {
        get: {
          summary: 'List user transactions with sorting and pagination',
          parameters: [
            { name: 'pagination', in: 'query', schema: { type: 'string', enum: ['cursor'] },
              description: 'Optional canonical financial-date order. Omit page in cursor mode.' },
            { name: 'cursor', in: 'query', schema: { type: 'string', maxLength: 180 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
            ...['from', 'to'].map(name => ({ name, in: 'query', schema: { type: 'string', format: 'date' } })),
            { name: 'accountId', in: 'query', schema: { type: 'string', format: 'uuid' } },
            { name: 'currency', in: 'query', schema: { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'] } }
          ],
          responses: {
            200: { description: 'List of transactions' }
          }
        },
        post: {
          summary: 'Create a transaction with an explicit denomination and exact decimal amount',
          security: [{ browserSession: [] }, { bearerSession: [] }],
          parameters: [
            { name: 'X-MoneyMind-Session-Context', in: 'header', schema: { type: 'string' } },
            { name: 'X-CSRF-Token', in: 'header', schema: { type: 'string' }, description: 'Required for cookie mutations' },
            { name: 'Idempotency-Key', in: 'header', schema: { type: 'string' }, description: 'Required when accountId is supplied' }
          ],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: {
              type: 'object',
              required: ['amount', 'currency', 'type', 'date'],
              properties: {
                amount: { type: 'string', example: '12.30' },
                accountId: { type: 'string', format: 'uuid', description: 'Eligible active account in this currency' },
                currency: { type: 'string', enum: ['INR', 'USD', 'EUR', 'JPY'] },
                type: { type: 'string', enum: ['income', 'expense'] },
                date: { type: 'string', format: 'date' },
                category: { type: 'string', maxLength: 100 },
                note: { type: 'string', maxLength: 1000 }
              },
              additionalProperties: false
            } } }
          },
          responses: {
            201: { description: 'Created successfully' }
          }
        }
      },
      '/api/transactions/export': {
        get: {
          summary: 'Export up to 10,000 transactions in one date range',
          security: [{ browserSession: [] }, { bearerSession: [] }],
          parameters: [
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['csv', 'json'] } },
            ...['from', 'to'].map(name => ({
              name, in: 'query', schema: { type: 'string', format: 'date' },
              description: 'Inclusive canonical financial date bound'
            }))
          ],
          responses: {
            200: { description: 'Complete export for the selected range' },
            422: { description: 'Range exceeds 10,000 transactions. Supply narrower date bounds.' }
          }
        }
      },
      '/api/transactions/summary': {
        get: {
          summary: 'Exact cash flow totals by currency with reconciliation completeness',
          parameters: ['from', 'to'].map(name => ({
            name, in: 'query', schema: { type: 'string', format: 'date' },
            description: 'Inclusive calendar date. Supply both dates for a bounded range.'
          })),
          responses: { 200: { description: 'Per-currency decimal strings, counts and completeness' } }
        }
      },
      '/api/transactions/{id}/reconcile': {
        post: {
          summary: 'Confirm the original currency of an eligible legacy transaction',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Confirmed transaction' }, 409: { description: 'Requires remediation or already confirmed in another currency' } }
        }
      },
      '/api/budgets': {
        get: {
          summary: 'Fetch category budgets with forecasts and daily rates',
          responses: {
            200: { description: 'List of budgets' }
          }
        }
      }
    }
  });
});

// GET /api/docs - Serve Swagger-UI HTML page using CDN
router.get('/docs', (req, res) => {
  const nonce = randomBytes(18).toString('base64');
  res.set('Cache-Control', 'no-store');
  res.set('Content-Security-Policy', [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' https://cdn.jsdelivr.net`,
    "script-src-attr 'none'",
    'style-src https://cdn.jsdelivr.net',
    "style-src-attr 'unsafe-inline'",
    "connect-src 'self'",
    "img-src 'self' data:",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'"
  ].join('; '));
  res.send(`
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MoneyMind API Specs</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0/swagger-ui.css" integrity="sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc" crossorigin="anonymous" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0/swagger-ui-bundle.js" integrity="sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+" crossorigin="anonymous"></script>
  <script nonce="${nonce}">
    window.onload = () => {
      window.ui = SwaggerUIBundle({
        url: '/api/openapi.json',
        validatorUrl: null,
        dom_id: '#swagger-ui',
        deepLinking: true,
        presets: [
          SwaggerUIBundle.presets.apis
        ],
        layout: "BaseLayout"
      });
    };
  </script>
</body>
</html>
  `);
});

export default router;
