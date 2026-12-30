import { setTimeout as pause } from 'node:timers/promises';
import { CopilotError } from '../../../modules/ai/copilot/schema.js';
import { boundedJson, geminiProvider } from '../../../modules/ai/copilot/provider.js';

export const evaluationModel = 'gemini-2.5-flash-lite';
export const inputTokensMax = 2048;
export const outputTokensMax = 512;
const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + evaluationModel;

// Exactly one read-only count preflight per generation. A denied count never sends a generation.
export function approvedLiveProvider({ apiKey, mode, approval, nodeEnvironment, timeout, fetcher = fetch, pauseFor = pause }) {
  if (approval !== '1' || !apiKey?.trim() || nodeEnvironment === 'production' ||
      !['live-smoke', 'live-evaluation'].includes(mode)) throw new Error('LIVE_APPROVAL_REQUIRED');
  const requestLimit = mode === 'live-smoke' ? 12 : 40;
  const wallMs = mode === 'live-smoke' ? 100_000 : 300_000;
  const wall = timeout ?? AbortSignal.timeout(wallMs);
  const minimumInterval = 2100;
  const tally = { evaluations: 0, countRequests: 0, generations: 0, inputTokens: 0, outputTokens: 0,
    thoughtsTokens: 0, usageResponses: 0, totalTokens: 0, independentlyCountedTokens: 0 };
  const policyStop = status => new Response(null, { status });
  let stopped;
  let inFlight = false;
  let consecutiveErrors = 0;
  let lastRequest = -Infinity;
  const send = async (operation, init, signal) => {
    if (stopped || wall.aborted || tally.countRequests + tally.generations >= requestLimit) {
      stopped ??= wall.aborted ? 'wall_deadline' : 'request_limit';
      return policyStop(403);
    }
    const delayMs = Math.max(0, minimumInterval - (performance.now() - lastRequest));
    if (delayMs) await pauseFor(delayMs, undefined, { signal });
    if (signal.aborted) return policyStop(403);
    lastRequest = performance.now();
    if (operation === 'countTokens') tally.countRequests++;
    else tally.generations++;
    try {
      const response = await fetcher(endpoint + ':' + operation, { ...init, signal });
      if (response.status === 429) stopped = 'provider_rate_limit';
      if (!response.ok && ++consecutiveErrors >= 2) stopped ??= 'provider_errors';
      if (!response.ok && (response.status === 401 || response.status === 403)) stopped ??= 'provider_auth';
      return response;
    } catch {
      if (++consecutiveErrors >= 2) stopped ??= 'provider_errors';
      return policyStop(503);
    }
  };

  const adapter = geminiProvider({ apiKey: apiKey.trim(), model: evaluationModel, async fetcher(url, init) {
    if (url !== endpoint + ':generateContent') return policyStop(403);
    const signal = AbortSignal.any([wall, init.signal]);
    if (tally.countRequests + tally.generations + 2 > requestLimit || stopped || wall.aborted) {
      stopped ??= wall.aborted ? 'wall_deadline' : 'request_limit';
      return policyStop(403);
    }
    const request = JSON.parse(init.body);
    request.generationConfig.maxOutputTokens = outputTokensMax;
    request.generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const count = await send('countTokens', { ...init,
      body: JSON.stringify({ generateContentRequest: { ...request, model: 'models/' + evaluationModel } }) }, signal);
    if (!count.ok) {
      await count.body?.cancel().catch(() => {});
      return policyStop(count.status);
    }
    let totalTokens;
    try {
      totalTokens = (await boundedJson(count, 4096))?.totalTokens;
    } catch {
      totalTokens = undefined;
    }
    if (!Number.isInteger(totalTokens) || totalTokens < 1 || totalTokens > inputTokensMax) {
      if ((!Number.isInteger(totalTokens) || totalTokens < 1) && ++consecutiveErrors >= 2) stopped ??= 'provider_errors';
      return policyStop(422);
    }
    const generation = await send('generateContent', { ...init, body: JSON.stringify(request) }, signal);
    if (generation.ok) tally.independentlyCountedTokens += totalTokens;
    return generation;
  } });

  return {
    mode: 'gemini',
    async decide(context, options) {
      if (inFlight) throw new CopilotError('PROVIDER_UNAVAILABLE');
      inFlight = true;
      tally.evaluations++;
      try {
        const result = await adapter.decide(context, { ...options, signal: AbortSignal.any([wall, options.signal]) });
        consecutiveErrors = 0;
        const reported = {
          inputTokens: result.usage?.promptTokenCount, outputTokens: result.usage?.candidatesTokenCount,
          thoughtsTokens: result.usage?.thoughtsTokenCount, totalTokens: result.usage?.totalTokenCount
        };
        const valid = Object.entries(reported).filter(([, value]) => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000);
        if (valid.length) tally.usageResponses++;
        for (const [field, value] of valid) tally[field] += value;
        return result;
      } catch (error) {
        if (error?.code === 'PROVIDER_INVALID' && ++consecutiveErrors >= 2) stopped ??= 'provider_errors';
        throw error;
      } finally {
        inFlight = false;
      }
    },
    stats() { return { ...tally, model: evaluationModel, requestLimit, wallMs, stop: stopped ?? null }; }
  };
}
