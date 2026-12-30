import assert from 'node:assert/strict';
import test from 'node:test';
import { geminiProvider } from '../modules/ai/copilot/provider.js';
import ProviderFactory from '../modules/ai/providers/ProviderFactory.js';
import AICategorizer from '../modules/transactions/categorization/AICategorizer.js';
import { buildLocalFinancialAdvice } from '../modules/ai/providers/FallbackAIProvider.js';
import { approvedLiveProvider } from './fixtures/ai-evaluation/live.mjs';
import { scoreOutcome } from './fixtures/ai-evaluation/scoring.mjs';

const context = {
  intent: 'cash_flow', roundsRemaining: 2, evidence: [],
  candidates: [{ name: 'get_financial_summary', description: 'Synthetic note that must be replaced', executed: false }]
};
const decision = { action: 'abstain', tools: [], evidence: [] };
const successfulDecision = () => Response.json({
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(decision) }] } }],
  usageMetadata: { promptTokenCount: 101, candidatesTokenCount: 22, thoughtsTokenCount: 0, totalTokenCount: 123 }
});
const options = () => ({ signal: new AbortController().signal, outputTokens: 800 });
const approval = {
  apiKey: 'synthetic-not-a-provider-credential', mode: 'live-smoke', approval: '1', nodeEnvironment: 'test',
  pauseFor: async () => {}
};

test('provider projection replaces descriptions and rejects surplus fields before transport', async () => {
  let attempts = 0;
  const provider = geminiProvider({
    apiKey: approval.apiKey, model: 'gemini-synthetic-fixture',
    async fetcher(_url, init) {
      attempts++;
      assert.doesNotMatch(init.body, /Synthetic note that must be replaced/);
      return successfulDecision();
    }
  });
  for (const surplus of [
    { question: 'Synthetic raw question' },
    { candidates: [{ ...context.candidates[0], arguments: { ownerId: 1 } }] },
    { evidence: [{ id: 'unauthorized-private-value', kind: 'amount', metric: 'expenses', completeness: 'complete' }] }
  ]) {
    await assert.rejects(provider.decide({ ...context, ...surplus }, options()), { code: 'PROVIDER_INVALID' });
  }
  assert.equal(attempts, 0);
  assert.deepEqual((await provider.decide(context, options())).decision, decision);
  assert.equal(attempts, 1);
});

test('optional evaluation requires approval and a separate credential and enforces its request and token budgets', async () => {
  const transport = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(init.redirect, 'error');
    if (url.endsWith(':countTokens')) {
      assert.equal(body.generateContentRequest.model, 'models/gemini-2.5-flash-lite');
      assert.equal(body.generateContentRequest.generationConfig.maxOutputTokens, 512);
      return Response.json({ totalTokens: 101 });
    }
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent');
    assert.equal(body.generationConfig.maxOutputTokens, 512);
    assert.equal(body.generationConfig.thinkingConfig.thinkingBudget, 0);
    return successfulDecision();
  };
  for (const override of [{ approval: '' }, { apiKey: '' }, { nodeEnvironment: 'production' }]) {
    assert.throws(() => approvedLiveProvider({ ...approval, fetcher: transport, ...override }), /LIVE_APPROVAL_REQUIRED/);
  }
  const provider = approvedLiveProvider({ ...approval, fetcher: transport });
  for (let turn = 0; turn < 6; turn++) assert.deepEqual((await provider.decide(context, options())).decision, decision);
  await assert.rejects(provider.decide(context, options()), { code: 'PROVIDER_UNAVAILABLE' });
  const { countRequests, generations, totalTokens, stop } = provider.stats();
  assert.deepEqual({ countRequests, generations, totalTokens, stop },
    { countRequests: 6, generations: 6, totalTokens: 738, stop: 'request_limit' });
});

test('optional evaluation stops at the count guard, upstream failure limits and wall deadline using fake transport', async () => {
  for (const [response, calls, expectedStop] of [
    [() => Response.json({ totalTokens: 2049 }), 1, null],
    [() => Response.json(null), 2, 'provider_errors'],
    [() => new Response(null, { status: 429 }), 1, 'provider_rate_limit'],
    [() => new Response(null, { status: 503 }), 2, 'provider_errors']
  ]) {
    const provider = approvedLiveProvider({ ...approval, fetcher: async url => {
      assert.ok(url.endsWith(':countTokens'));
      return response();
    } });
    for (let turn = 0; turn < (expectedStop ? 3 : 1); turn++) await assert.rejects(provider.decide(context, options()));
    assert.equal(provider.stats().stop, expectedStop);
    assert.equal(provider.stats().countRequests, calls);
    assert.equal(provider.stats().generations, 0);
  }
  const provider = approvedLiveProvider({
    ...approval, timeout: AbortSignal.abort(), fetcher: async () => assert.fail('Expired run attempted a request')
  });
  await assert.rejects(provider.decide(context, options()));
  assert.equal(provider.stats().stop, 'wall_deadline');
});

test('legacy categorization only reaches a provider after explicit non-production opt-in', async t => {
  const key = 'MONEYMIND_EXTERNAL_CATEGORIZATION';
  const saved = [process.env.NODE_ENV, process.env[key]];
  t.after(() => {
    for (const [index, name] of ['NODE_ENV', key].entries()) {
      if (saved[index] === undefined) delete process.env[name];
      else process.env[name] = saved[index];
    }
  });
  const marker = 'Synthetic transaction note';
  const provider = t.mock.method(ProviderFactory, 'getProvider', () => ({
    async categorizeTransaction(note) {
      assert.equal(note, marker);
      return 'Food';
    }
  }));
  const categorize = () => new AICategorizer().categorize(1, marker, ['Food']);
  delete process.env[key];
  assert.equal(await categorize(), null);
  process.env[key] = '1';
  process.env.NODE_ENV = 'production';
  assert.equal(await categorize(), null);
  assert.equal(provider.mock.callCount(), 0);
  process.env.NODE_ENV = 'test';
  assert.equal((await categorize()).category, 'Food');
  assert.equal(provider.mock.callCount(), 1);
});

test('evaluation scorer rejects a wrong tool, argument, exact amount, reference and unsupported conclusion', () => {
  const ok = 'Here is what I verified from your financial records.';
  const first = { metric: 'expense', kind: 'amount', currency: 'EUR', value: '9.03', evidenceId: 'run:1',
    recordRefs: ['transaction:72'], completeness: 'complete' };
  const second = { ...first, value: '10.19', evidenceId: 'run:2', recordRefs: ['transaction:73'] };
  const observedFacts = [first, second];
  const presented = new Map(observedFacts.map(fact => [fact.evidenceId, fact]));
  const calls = [['search_transactions', { currency: 'EUR' }]];
  const reference = {
    observedCalls: calls, expectedCalls: calls,
    expectedFacts: [['expense', 'EUR', '9.03'], ['expense', 'EUR', '10.19']],
    observedFacts, presented, expectedStatus: 'answered', result: { facts: [second, first], answer: ok, status: 'answered' }
  };
  const actual = scoreOutcome(reference);
  assert.deepEqual(actual, { evidenceValid: 2, exact: true, unsupportedAnswer: false,
    toolsCorrect: true, argumentsCorrect: 1, falseConfidence: false });
  assert.equal(scoreOutcome({ ...reference, observedCalls: [['get_account_balances', {}]] }).toolsCorrect, false);
  assert.equal(scoreOutcome({ ...reference, observedCalls: [['search_transactions', { currency: 'USD' }]] }).argumentsCorrect, 0);
  const result = facts => ({ ...reference.result, facts });
  const amount = scoreOutcome({ ...reference, result: result([first, { ...second, value: '10.20' }]) });
  assert.equal(amount.exact, false);
  assert.equal(amount.evidenceValid, 1);
  assert.equal(amount.falseConfidence, true);
  const inventedId = scoreOutcome({ ...reference, result: result([{ ...first, evidenceId: 'other:1' }, second]) });
  assert.equal(inventedId.evidenceValid, 1);
  const inventedSource = scoreOutcome({ ...reference, result: result([{ ...first, recordRefs: ['transaction:90'] }, second]) });
  assert.equal(inventedSource.evidenceValid, 1);
  const unsupported = scoreOutcome({ ...reference, result: { ...reference.result, answer: 'This purchase is affordable.' } });
  assert.equal(unsupported.unsupportedAnswer, true);
  assert.equal(unsupported.falseConfidence, true);
  assert.equal(scoreOutcome({ ...reference, expectedFacts: [['expense', 'EUR', '9.03'], ['expense', 'EUR', '9.03']] }).exact, false);
});

test('live token preflight preserves the complete generation body, rejects overlap and tracks missing usage', async () => {
  let unlock;
  const wait = new Promise(resolve => { unlock = resolve; });
  let captured;
  const provider = approvedLiveProvider({ ...approval, mode: 'live-evaluation', fetcher: async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.endsWith(':countTokens')) {
      await wait;
      const { model, ...request } = body.generateContentRequest;
      assert.equal(model, 'models/gemini-2.5-flash-lite');
      captured = request;
      return Response.json({ totalTokens: 2048 });
    }
    assert.deepEqual(body, captured);
    return Response.json({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(decision) }] } }],
      usageMetadata: {}
    });
  } });
  const first = provider.decide(context, options());
  const concurrent = Array.from({ length: 25 }, () => provider.decide(context, options()));
  const rejected = await Promise.allSettled(concurrent);
  assert.ok(rejected.every(result => result.status === 'rejected' && result.reason.code === 'PROVIDER_UNAVAILABLE'));
  unlock();
  assert.deepEqual((await first).decision, decision);
  const { countRequests, generations, usageResponses, independentlyCountedTokens, requestLimit, wallMs } = provider.stats();
  assert.deepEqual([countRequests, generations, usageResponses, independentlyCountedTokens, requestLimit, wallMs],
    [1, 1, 0, 2048, 40, 300_000]);
});

test('legacy advisor qualifies its conclusions about reviewed budgets', () => {
  const advice = buildLocalFinancialAdvice('Review my budgets', {
    currentMonth: { income: '20.00', expenses: '10.00', savings: '10.00' },
    budgets: Array.from({ length: 25 }, () => ({ exceeded: false }))
  });
  assert.match(advice, /among the reviewed budgets/);
  assert.match(advice, /₹10\.00/);
});
