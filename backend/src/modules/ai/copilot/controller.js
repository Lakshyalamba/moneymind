import { operationLog } from '../../../shared/operations/telemetry.js';
import { runCopilot } from './agent.js';
import { configuredProvider } from './provider.js';
import { CopilotError } from './schema.js';

const messages = Object.freeze({
  INVALID_QUESTION: [400, 'Enter a question of up to 1,200 characters.'],
  COPILOT_UNAVAILABLE: [503, 'The Copilot is unavailable. A model provider may need to be configured.'],
  PROVIDER_UNAVAILABLE: [503, 'The model provider is temporarily unavailable. Try again later.'],
  TOOL_UNAVAILABLE: [503, 'Financial records are temporarily unavailable. Try again later.'],
  TOOL_QUOTA_UNAVAILABLE: [503, 'Request quota is temporarily unavailable. Try again later.'],
  TOOL_RATE_LIMITED: [429, 'The financial tool quota is exhausted for now.'],
  COPILOT_TIMEOUT: [504, 'The request ran out of time. Try a narrower question.'],
  TOOL_TIMEOUT: [504, 'A financial lookup ran out of time. Try a narrower question.'],
  PROVIDER_TIMEOUT: [504, 'The model provider ran out of time. Try again later.'],
  CONTEXT_LIMIT: [422, 'The request needs too much context. Try one financial topic at a time.']
});

export async function copilotTurn(req, res) {
  const controller = new AbortController();
  const close = () => controller.abort();
  res.once('close', close);
  res.set('Cache-Control', 'no-store');
  const log = (event, fields) => operationLog(event, { requestId: res.locals.requestId, ...fields });
  try {
    const response = await runCopilot({
      owner: req.user.userId, input: req.body, provider: configuredProvider(), signal: controller.signal, log
    });
    if (!controller.signal.aborted) res.json(response);
  } catch (error) {
    if (controller.signal.aborted) return;
    const code = error instanceof CopilotError && Object.hasOwn(messages, error.code) ? error.code : 'COPILOT_UNAVAILABLE';
    const [status, message] = messages[code];
    if (code === 'TOOL_RATE_LIMITED') res.set('Retry-After', String(error.retryAfter));
    log('copilot_request_failure', { outcome: code });
    res.status(status).json({ code, error: message });
  } finally {
    res.off('close', close);
  }
}
