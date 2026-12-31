import { randomUUID } from 'node:crypto';
import { prisma } from '../../../shared/database/client.js';
import { consumeQuota } from '../../../shared/middleware/rateLimit.js';
import { isHostedPortfolio } from '../../../shared/config/hostedPortfolio.js';
import { decisionSchema } from './provider.js';
import { evidenceConflicts, notices, requestSchema, responseSchema, validEvidencePacket } from './contracts.js';
import { CopilotError, matches } from './schema.js';
import { planQuestion } from './intent.js';
import { executeFinancialTool, toolContracts } from './tools.js';

const bounded = (value, minimum, maximum, fallback) => {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
};

export function copilotLimits(env = process.env) {
  const totalLimit = isHostedPortfolio(env) ? 20_000 : 30_000;
  return {
    questionLength: bounded(env.MONEYMIND_COPILOT_QUESTION_LENGTH, 128, 1200, 1200),
    history: bounded(env.MONEYMIND_COPILOT_HISTORY, 0, 1, 1),
    maxCalls: bounded(env.MONEYMIND_COPILOT_MAX_CALLS, 1, 6, 6),
    maxRounds: bounded(env.MONEYMIND_COPILOT_MAX_ROUNDS, 2, 4, 4),
    totalMs: bounded(env.MONEYMIND_COPILOT_TOTAL_MS, 1000, totalLimit, totalLimit),
    toolMs: bounded(env.MONEYMIND_COPILOT_TOOL_MS, 250, 5000, 5000),
    providerMs: bounded(env.MONEYMIND_COPILOT_PROVIDER_MS, 250, 7000, 6500),
    retries: bounded(env.MONEYMIND_COPILOT_RETRIES, 0, 1, 1),
    contextBytes: bounded(env.MONEYMIND_COPILOT_CONTEXT_BYTES, 2500, 14000, 12000),
    outputTokens: bounded(env.MONEYMIND_COPILOT_OUTPUT_TOKENS, 256, 1200, 1000)
  };
}

async function withDeadline(work, parent, milliseconds, code) {
  const timer = AbortSignal.timeout(milliseconds);
  const signal = AbortSignal.any([parent, timer]);
  const fail = () => new CopilotError(parent.aborted ? 'COPILOT_TIMEOUT' : code);
  if (signal.aborted) throw fail();
  let listener;
  try {
    const cancelled = new Promise((_, reject) => {
      listener = () => reject(fail());
      signal.addEventListener('abort', listener, { once: true });
    });
    return await Promise.race([work(signal), cancelled]);
  } finally {
    signal.removeEventListener('abort', listener);
  }
}

const bytesOf = value => Buffer.byteLength(JSON.stringify(value));
const tokenCount = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000 ? value : null;

async function spendToolQuota(owner) {
  let quota;
  try { quota = await consumeQuota(prisma, 'copilot-tool-owner', 'owner:' + owner, 36); }
  catch { throw new CopilotError('TOOL_QUOTA_UNAVAILABLE'); }
  if (!quota.allowed) {
    const error = new CopilotError('TOOL_RATE_LIMITED');
    error.retryAfter = quota.retryAfter;
    throw error;
  }
}

function finish(mode, intent, selected, packets, observations) {
  const status = !selected.length ? 'abstained'
    : packets.some(packet => packet.completeness !== 'complete') || observations.has('truncated') || observations.has('inr_scope')
      ? 'partial' : 'answered';
  const limitReasons = [...observations].slice(0, 12).map(code => notices[code]);
  const answer = intent === 'affordability_missing'
    ? 'What is the purchase price and currency? For example, enter USD 250. I can compare it with your tracked balance.'
    : !selected.length ? 'I couldn’t verify an answer from the available financial records.'
      : status === 'partial' ? 'Here is what I could verify. Some records or details are missing.'
        : 'Here is what I verified from your financial records.';
  const nextSteps = intent === 'affordability_missing' ? ['Enter the purchase price and its currency.']
    : observations.has('legacy') || observations.has('incomplete_inr') ? ['Review and reconcile unresolved transactions.']
      : !selected.length ? ['Try a supported financial question or specify the period and currency.'] : [];
  const result = { version: '1', status, mode, answer, facts: selected, limitations: limitReasons, nextSteps };
  if (!matches(responseSchema, result) || bytesOf(result) > 24 * 1024) throw new CopilotError('INVALID_RESPONSE');
  return result;
}

export async function runCopilot({ owner, input, provider, signal = new AbortController().signal, now = new Date(),
  limits = copilotLimits(), runTool = executeFinancialTool, authorizeTool = spendToolQuota, log = () => {} }) {
  if (!Number.isSafeInteger(owner) || owner < 1) throw new CopilotError('OWNER_REQUIRED');
  if (!matches(requestSchema, input) || !input.question.trim() || input.question.length > limits.questionLength ||
      (input.previousQuestion?.length ?? 0) > limits.questionLength) throw new CopilotError('INVALID_QUESTION');
  if (!provider) throw new CopilotError('COPILOT_UNAVAILABLE');
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(limits.totalMs)]);
  if (deadline.aborted) throw new CopilotError('COPILOT_TIMEOUT');
  const plan = planQuestion(input.question.trim(), limits.history ? input.previousQuestion : undefined, now);
  const selectedTools = plan.candidates.slice(0, limits.maxCalls);
  const candidates = new Map(selectedTools.map(call => [call.name, call.args]));
  const executed = new Set();
  const evidence = new Map();
  const packets = [];
  const observations = new Set(plan.limitations);
  const runId = randomUUID();
  const began = performance.now();
  let usageReports = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let thoughtTokens = 0;
  let totalTokens = 0;
  let thoughtReports = 0;
  let totalReports = 0;
  let inputBytes = 0;
  let outputBytes = 0;
  let providerPayloadBytes = 0;
  let requests = 0;
  let outcome = 'error';

  function respond(facts = []) {
    const response = finish(provider.mode, plan.intent, facts, packets, observations);
    outcome = response.status;
    return response;
  }

  async function modelStep(request) {
    const contextSize = bytesOf(request);
    if (contextSize > limits.contextBytes) throw new CopilotError('CONTEXT_LIMIT');
    for (let attempt = 0; attempt <= limits.retries; attempt++) {
      requests++;
      inputBytes += contextSize;
      try {
        const result = await withDeadline(active => provider.decide(request, { signal: active, outputTokens: limits.outputTokens }),
          deadline, limits.providerMs, 'PROVIDER_TIMEOUT');
        if (!matches(decisionSchema, result?.decision) || bytesOf(result.decision) > 4096) throw new CopilotError('PROVIDER_INVALID');
        outputBytes += result.outputBytes ?? bytesOf(result.decision);
        providerPayloadBytes += result.inputBytes ?? 0;
        const prompt = tokenCount(result.usage?.promptTokenCount);
        const completion = tokenCount(result.usage?.candidatesTokenCount);
        const thoughts = tokenCount(result.usage?.thoughtsTokenCount);
        const total = tokenCount(result.usage?.totalTokenCount);
        if (thoughts !== null) {
          thoughtTokens += thoughts;
          thoughtReports++;
        }
        if (total !== null) {
          totalTokens += total;
          totalReports++;
        }
        if (prompt !== null || completion !== null) {
          usageReports++;
          inputTokens += prompt ?? 0;
          outputTokens += completion ?? 0;
        }
        return result.decision;
      } catch (error) {
        if (attempt === limits.retries || !error.retryable || deadline.aborted) throw error;
      }
    }
  }

  try {
    if (!candidates.size) {
      if (!observations.size) observations.add(plan.intent === 'affordability_missing' ? 'affordability' : 'clarify');
      return respond();
    }
    if (selectedTools.length < plan.candidates.length) observations.add('truncated');
    for (let round = 0; round < limits.maxRounds; round++) {
      const decision = await modelStep({
        intent: plan.intent, roundsRemaining: limits.maxRounds - round - 1,
        candidates: [...candidates].map(([name]) => ({
          name, description: toolContracts[name].description, executed: executed.has(name)
        })),
        evidence: [...evidence.values()].slice(0, 24).map(({ evidenceId, metric, kind, currency, completeness }) => ({
          id: evidenceId, metric, kind, ...(currency !== undefined && { currency }), completeness
        }))
      });
      if (decision.action === 'answer' && !decision.tools.length && decision.evidence.length &&
          executed.size === candidates.size && new Set(decision.evidence).size === decision.evidence.length &&
          decision.evidence.every(id => evidence.has(id))) {
        // The provider can order a bounded set of facts. It never supplies values, labels, or references.
        const ordered = new Set([...decision.evidence, ...evidence.keys()]);
        return respond([...ordered].map(id => evidence.get(id)));
      }
      if (decision.action === 'abstain' && !decision.tools.length && !decision.evidence.length) {
        if (!observations.size) observations.add('empty');
        return respond();
      }
      if (decision.action !== 'tools' || decision.evidence.length || !decision.tools.length ||
          round === limits.maxRounds - 1 || executed.size + decision.tools.length > limits.maxCalls ||
          new Set(decision.tools).size !== decision.tools.length ||
          decision.tools.some(name => !candidates.has(name) || executed.has(name))) {
        observations.add('invalid_action');
        return respond();
      }
      for (const name of decision.tools) {
        executed.add(name);
        const started = performance.now();
        const executionId = randomUUID();
        let toolOutcome = 'error';
        try {
          const packet = await withDeadline(async active => {
            await authorizeTool(owner);
            if (active.aborted) throw new CopilotError('TOOL_TIMEOUT');
            return runTool(owner, name, candidates.get(name), now);
          }, deadline, Math.min(limits.toolMs, toolContracts[name].timeoutMs), 'TOOL_TIMEOUT');
          if (!validEvidencePacket(packet, toolContracts[name].maxFacts)) throw new CopilotError('INVALID_TOOL_OUTPUT');
          if (evidenceConflicts([...evidence.values(), ...packet.facts])) {
            observations.add('conflicting');
            toolOutcome = 'conflicting';
            return respond();
          }
          packets.push(packet);
          toolOutcome = packet.completeness;
          for (const code of packet.notices) observations.add(code);
          for (const fact of packet.facts) {
            if (evidence.size === 24) {
              observations.add('truncated');
              break;
            }
            const evidenceId = runId + ':' + (evidence.size + 1);
            evidence.set(evidenceId, { ...fact, evidenceId, executionId, completeness: packet.completeness, observedAt: new Date().toISOString() });
          }
          if (packets.length > 1) observations.add('separate_snapshots');
        } finally {
          log('copilot_tool', { tool: name, outcome: toolOutcome, durationMs: Math.round(performance.now() - started) });
        }
      }
    }
    observations.add('invalid_action');
    return respond();
  } catch (error) {
    if (error instanceof CopilotError) {
      outcome = error.code;
      if (['INVALID_TOOL_ARGUMENTS', 'INVALID_TOOL_OUTPUT', 'PROVIDER_INVALID'].includes(error.code)) {
        observations.add('invalid_action');
        return respond();
      }
      throw error;
    }
    throw new CopilotError('COPILOT_UNAVAILABLE');
  } finally {
    log('copilot_run', {
      outcome, durationMs: Math.round(performance.now() - began), toolCalls: executed.size,
      providerRequests: requests, contextBytes: inputBytes, outputBytes,
      ...(providerPayloadBytes > 0 && { providerPayloadBytes }),
      ...(usageReports > 0 && { inputTokens, outputTokens, usageReports }),
      ...(thoughtReports > 0 && { thoughtTokens, thoughtReports }),
      ...(totalReports > 0 && { totalTokens, totalReports })
    });
  }
}
