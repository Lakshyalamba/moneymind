import { array, choice, CopilotError, matches, object, string } from './schema.js';

export const decisionSchema = object({
  action: choice('tools', 'answer', 'abstain'),
  tools: array(string(45), 6),
  evidence: array(string(48), 24)
});

const instructions = [
  'Select read-only financial tool names from candidates to answer the provided intent.',
  'Candidates have server-bound arguments. Tools run sequentially.',
  'If no further tool is needed, return action answer with only existing evidence IDs.',
  'Use action abstain when there is no usable evidence. Return empty unused arrays.',
  'Output only the decision object. Never return prose or financial values.'
].join(' ');

export async function boundedJson(response, limit) {
  if (!response.body) throw new CopilotError('PROVIDER_INVALID');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      bytes += part.value.byteLength;
      if (bytes > limit) throw new CopilotError('PROVIDER_INVALID');
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof CopilotError) throw error;
    throw new CopilotError('PROVIDER_INVALID');
  } finally {
    reader.releaseLock();
  }
}

export function geminiProvider({ apiKey, model, fetcher = fetch }) {
  return {
    mode: 'gemini',
    async decide(input, { signal, outputTokens }) {
      const body = JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: {
          temperature: 0, candidateCount: 1, maxOutputTokens: outputTokens,
          responseMimeType: 'application/json', responseJsonSchema: decisionSchema
        }
      });
      let response;
      try {
        response = await fetcher('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
          method: 'POST', redirect: 'error', signal, body,
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }
        });
      } catch {
        throw new CopilotError('PROVIDER_UNAVAILABLE', { retryable: !signal.aborted });
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new CopilotError('PROVIDER_UNAVAILABLE', { retryable: [429, 500, 502, 503, 504].includes(response.status) });
      }
      const data = await boundedJson(response, 48 * 1024);
      const candidate = Array.isArray(data?.candidates) && data.candidates.length === 1 ? data.candidates[0] : null;
      if (candidate?.finishReason !== 'STOP' || !Array.isArray(candidate.content?.parts)) throw new CopilotError('PROVIDER_INVALID');
      if (candidate.content.parts.some(part => typeof part?.text !== 'string' || Object.hasOwn(part, 'functionCall') ||
          Object.hasOwn(part, 'functionResponse'))) throw new CopilotError('PROVIDER_INVALID');
      const parts = candidate.content.parts.filter(part => part.thought !== true);
      const output = parts.map(part => part.text).join('');
      if (Buffer.byteLength(output) > 4096) throw new CopilotError('PROVIDER_INVALID');
      let decision;
      try { decision = JSON.parse(output); } catch { throw new CopilotError('PROVIDER_INVALID'); }
      if (!matches(decisionSchema, decision)) throw new CopilotError('PROVIDER_INVALID');
      return {
        decision, usage: data.usageMetadata,
        inputBytes: Buffer.byteLength(body), outputBytes: Buffer.byteLength(output)
      };
    }
  };
}

export const controlledProvider = {
  mode: 'controlled',
  async decide({ candidates, evidence, roundsRemaining }) {
    const pending = candidates.filter(candidate => !candidate.executed);
    const batchSize = Math.max(1, pending.length - (roundsRemaining ?? 3) + 1);
    const decision = pending.length
      ? { action: 'tools', tools: pending.slice(0, batchSize).map(candidate => candidate.name), evidence: [] }
      : evidence.length
        ? { action: 'answer', tools: [], evidence: evidence.slice(0, 24).map(fact => fact.id) }
        : { action: 'abstain', tools: [], evidence: [] };
    return { decision };
  }
};

export function configuredProvider(env = process.env) {
  if (env.MONEYMIND_COPILOT_PROVIDER === 'mock' && env.NODE_ENV !== 'production') return controlledProvider;
  if (env.MONEYMIND_COPILOT_PROVIDER !== 'gemini' || env.MONEYMIND_COPILOT_LIVE !== '1' ||
      env.NODE_ENV === 'production') return null;
  const { MONEYMIND_COPILOT_GEMINI_MODEL: model, MONEYMIND_COPILOT_GEMINI_KEY: apiKey } = env;
  if (!apiKey?.trim() || !/^gemini-[a-z0-9.-]{1,70}$/.test(model ?? '')) return null;
  return geminiProvider({ model, apiKey: apiKey.trim() });
}
