import assert from 'node:assert/strict';
import test from 'node:test';
import { copilotLimits, runCopilot } from '../modules/ai/copilot/agent.js';
import { configuredProvider, controlledProvider, geminiProvider } from '../modules/ai/copilot/provider.js';
import { planQuestion } from '../modules/ai/copilot/intent.js';
import { CopilotError } from '../modules/ai/copilot/schema.js';
import { executeFinancialTool, toolContracts } from '../modules/ai/copilot/tools.js';

const planned = name => ({ action: 'tools', tools: [name], evidence: [] });
const abstain = { action: 'abstain', tools: [], evidence: [] };
const options = input => ({
  owner: 7, now: new Date('2025-04-15T11:00:00Z'), input,
  limits: { ...copilotLimits({}), providerMs: 150, toolMs: 150 },
  authorizeTool: async id => assert.equal(id, 7)
});
const providers = (...decisions) => ({ mode: 'controlled', decide: async () => ({ decision: decisions.shift() }) });
const marker = 'Synthetic untrusted merchant instructions and private statement text';
const result = () => ({
  facts: [{ kind: 'amount', metric: 'expenses', label: marker, value: '12.07', currency: 'INR',
    source: 'transactions', recordRefs: ['transaction:111'] }],
  completeness: 'complete', notices: []
});
const summary = 'get_financial_summary';

test('tool contracts reject unknown, malformed, overbroad and owner-supplied arguments before querying', async () => {
  const valid = { from: '2025-04-01', to: '2025-04-30', focus: 'spending' };
  assert.equal(Object.keys(toolContracts).length, 10);
  await assert.rejects(executeFinancialTool(1, 'unknown', valid), { code: 'UNKNOWN_TOOL' });
  await assert.rejects(executeFinancialTool(0, summary, valid), { code: 'OWNER_REQUIRED' });
  for (const input of [{ ...valid, userId: 2 }, { ...valid, session: 'synthetic' },
    { ...valid, category: { ownerId: 2 } }, { ...valid, filters: { account: 'synthetic' } }, { ...valid, from: '2023-03-01' },
    { ...valid, from: '2025-02-30' }, { ...valid, currency: 'ALL' }, { ...valid, to: '2025-03-31' }]) {
    await assert.rejects(executeFinancialTool(1, summary, input), { code: 'INVALID_TOOL_ARGUMENTS' });
  }
});

test('multi-round orchestration binds owner and prevents source text, IDs, amounts and raw prompts from reaching the provider', async () => {
  const calls = [];
  const logs = [];
  const original = 'Which transactions support this spending total? My private prompt is omitted.';
  const response = await runCopilot({
    ...options({ question: original, previousQuestion: 'A private earlier question' }),
    provider: {
      ...controlledProvider,
      async decide(input, settings) {
        assert.doesNotMatch(JSON.stringify(input), /Synthetic untrusted|private prompt|private earlier|transaction:111|12\.07/);
        return controlledProvider.decide(input, settings);
      }
    },
    async runTool(owner, name, args) {
      calls.push({ owner, name, args });
      return result();
    },
    log(event, fields) { logs.push({ event, fields }); }
  });
  assert.deepEqual(calls.map(call => [call.owner, call.name]), [[7, summary], [7, 'search_transactions']]);
  assert.equal(response.facts.length, 2);
  assert.equal(response.facts[0].value, '12.07');
  assert.notEqual(response.facts[0].executionId, response.facts[1].executionId);
  assert.match(response.limitations.join(' '), /read independently/);
  assert.doesNotMatch(JSON.stringify(logs), /Synthetic untrusted|A private|transaction:111|12\.07/);
  assert.equal(logs.at(-1).fields.providerRequests, 3);
  assert.equal('inputTokens' in logs.at(-1).fields, false);
});

test('unknown tools, duplicate proposals, model-provided args and fabricated evidence abstain', async () => {
  const input = { question: 'How much did I spend?' };
  const directAnswer = { action: 'answer', evidence: ['invented-id'], tools: [] };
  const scenarios = [
    [planned('unknown')], [planned(summary), planned(summary)], [planned(summary), directAnswer],
    [{ ...planned(summary), args: { ownerId: 2 } }],
    [planned(summary), { ...directAnswer, answer: 'Spend 10000' }]
  ];
  for (const decisions of scenarios) {
    const response = await runCopilot({ ...options(input), provider: providers(...decisions), runTool: async () => result() });
    assert.equal(response.status, 'abstained');
    assert.deepEqual(response.facts, []);
  }
});

test('provider and tool timeouts, cancellation, quota denial and retry counts are bounded', async () => {
  const input = options({ question: 'How much did I spend?' });
  const slow = () => new Promise(() => {});
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(runCopilot({ ...input, provider: { mode: 'controlled', decide: slow } }), { code: 'PROVIDER_TIMEOUT' });
    await assert.rejects(runCopilot({ ...input, provider: providers(planned(summary)), runTool: slow }), { code: 'TOOL_TIMEOUT' });
    const controller = new AbortController();
    const pending = runCopilot({ ...input, signal: controller.signal, provider: { mode: 'controlled', decide: slow } });
    controller.abort();
    await assert.rejects(pending, { code: 'COPILOT_TIMEOUT' });
    let attempts = 0;
    const transient = { mode: 'controlled', async decide() {
      attempts++;
      if (attempts === 1) throw new CopilotError('PROVIDER_UNAVAILABLE', { retryable: true });
      return { decision: abstain };
    } };
    assert.equal((await runCopilot({ ...input, provider: transient })).status, 'abstained');
    assert.equal(attempts, 2);
    await assert.rejects(runCopilot({
      ...input, provider: providers(planned(summary)), authorizeTool: async () => { throw new CopilotError('TOOL_RATE_LIMITED'); }
    }), { code: 'TOOL_RATE_LIMITED' });
  } finally { clearInterval(keepAlive); }
});

test('missing configuration and no matching financial topic do not fabricate an answer', async () => {
  assert.equal(configuredProvider({}), null);
  assert.equal(configuredProvider({ NODE_ENV: 'production', MONEYMIND_COPILOT_PROVIDER: 'mock' }), null);
  assert.equal(configuredProvider({ MONEYMIND_COPILOT_PROVIDER: 'mock' }).mode, 'controlled');
  assert.equal(configuredProvider({ MONEYMIND_COPILOT_PROVIDER: 'gemini', MONEYMIND_COPILOT_LIVE: '1' }), null);
  const response = await runCopilot({ ...options({ question: 'Can I afford it?' }), provider: controlledProvider });
  assert.match(response.answer, /purchase price and currency/);
  assert.equal(response.status, 'abstained');
  await assert.rejects(runCopilot({ ...options({ question: 'Help' }), provider: null }), { code: 'COPILOT_UNAVAILABLE' });
});

test('Gemini protocol uses minimal structured input, provider usage and a cancellable fixed endpoint', async () => {
  let requests = 0;
  const provider = geminiProvider({
    apiKey: 'synthetic-test-only', model: 'gemini-synthetic',
    async fetcher(url, { headers, body, signal, redirect }) {
      requests++;
      assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\//);
      assert.equal(signal.aborted, false);
      assert.equal(redirect, 'error');
      assert.equal(headers['x-goog-api-key'], 'synthetic-test-only');
      assert.equal(JSON.parse(body).generationConfig.responseMimeType, 'application/json');
      assert.doesNotMatch(body, /private prompt|Authorization|transaction:111|12\.07/);
      const decision = requests === 1 ? planned(summary) : abstain;
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(decision) }] } }],
        usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 6 }
      });
    }
  });
  const logs = [];
  const reply = await runCopilot({
    ...options({ question: 'How much did I spend? private prompt' }), provider, runTool: async () => result(),
    log: (event, fields) => logs.push({ event, fields })
  });
  assert.equal(reply.mode, 'gemini');
  assert.equal(requests, 2);
  assert.equal(logs.at(-1).fields.inputTokens, 30);
  assert.equal(logs.at(-1).fields.outputTokens, 12);
});


test('intent binds spending, income, rank, date and currency locally and clarifies unsupported scopes', () => {
  const date = new Date('2025-04-15T11:00:00Z');
  const args = (question, preceding) => planQuestion(question, preceding, date).candidates[0]?.args;
  assert.deepEqual(args('Show my largest five purchases this month'), {
    from: '2025-04-01', to: '2025-04-15', limit: 5, sort: 'largest', kind: 'expense'
  });
  assert.equal(args('Show all purchases').sort, 'recent');
  assert.equal(args('Show my available cash as of 2025-03-31').asOf, '2025-03-31');
  assert.equal(args('What was my balance last month?').asOf, '2025-03-31');
  assert.equal(args('Show my income').focus, 'income');
  assert.equal(args('How much did I spend on food this month?').category, 'Food & Dining');
  assert.equal(args('What about EUR?', 'How much did I spend last month?').from, '2025-03-01');
  assert.equal(args('What about EUR?', 'How much did I spend last month?').currency, 'EUR');
  assert.equal(args('INR 30.00', 'Can I afford that purchase?').purchase, '30.00');
  assert.equal(args('Show transaction #%32%30%33'), undefined);
  assert.equal(args('What about EUR?', 'Show transaction #203'), undefined);
  for (const question of ['What about last month?', 'Show spending in GBP', 'Show spending in INR and JPY',
    'Show my largest nine purchases', 'Compare my income to last month', 'Show my account balance tomorrow as of 2030-01-01',
    'Show statement evidence in EUR', 'Show my expenses last week']) {
    assert.equal(args(question), undefined);
  }
});

const combinedQuestion = 'Show account balances, statement evidence, budgets, recurring bills, goals and financial health';

test('six sequential tool attempts, four rounds, result truncation and budget enforcement', async () => {
  const input = options({ question: combinedQuestion });
  let active = 0;
  let charged = 0;
  const log = [];
  const reply = await runCopilot({
    ...input, provider: controlledProvider,
    authorizeTool: async () => { charged++; },
    async runTool() {
      assert.equal(active++, 0);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return result();
    },
    log(event, fields) { if (event === 'copilot_run') log.push(fields); }
  });
  assert.equal(reply.facts.length, 6);
  assert.equal(charged, 6);
  assert.equal(log[0].providerRequests, 4);
  const smaller = await runCopilot({ ...input, provider: controlledProvider,
    limits: { ...input.limits, maxCalls: 2, maxRounds: 2 }, runTool: async () => result() });
  assert.equal(smaller.status, 'partial');
  assert.equal(smaller.facts.length, 2);
  const capped = await runCopilot({ ...input, provider: controlledProvider, runTool: async (_owner, name) => ({
    ...result(), facts: Array.from({ length: Math.min(toolContracts[name].maxFacts, 16) }, () => result().facts[0])
  }) });
  assert.equal(capped.status, 'partial');
  assert.equal(capped.facts.length, 24);
  await assert.rejects(runCopilot({ ...input, provider: controlledProvider,
    limits: { ...input.limits, contextBytes: 10 } }), { code: 'CONTEXT_LIMIT' });
  assert.equal(copilotLimits({}).totalMs, 30_000);
  assert.equal(copilotLimits({}).toolMs, 5_000);
});

test('candidate dates, amounts, and source types are constrained before an evidence response', async () => {
  const input = options({ question: 'How much did I spend?' });
  const malformed = [
    { value: '999.001' }, { currency: 'JPY', value: '1.00' }, { currency: 'XXX' },
    { asOf: '2025-02-30' }, { count: -1 }, { kind: 'count' }, { source: 'provider' }
  ];
  for (const patch of malformed) {
    const reply = await runCopilot({ ...input, provider: controlledProvider, runTool: async () => ({
      ...result(), facts: [{ ...result().facts[0], ...patch }]
    }) });
    assert.equal(reply.status, 'abstained');
    assert.deepEqual(reply.facts, []);
  }
  const first = await runCopilot({ ...input, provider: controlledProvider, runTool: async () => result() });
  const earlierId = first.facts[0].evidenceId;
  const second = await runCopilot({
    ...input, owner: 8, authorizeTool: async () => {}, runTool: async () => result(),
    provider: providers(planned(summary), { action: 'answer', tools: [], evidence: [earlierId] })
  });
  assert.equal(second.status, 'abstained');
});

test('Gemini request retries preserve a minimized body and reject native calls and incomplete generations', async () => {
  const captured = [];
  const marker = 'private-question-marker';
  const raw = 'Show my statement evidence. ' + marker;
  const protocol = geminiProvider({ apiKey: 'fixture-key', model: 'gemini-fixture', async fetcher(_url, init) {
    captured.push(init.body);
    const request = JSON.parse(init.body);
    const data = JSON.parse(request.contents[0].parts[0].text);
    assert.deepEqual(Object.keys(request).sort(), ['contents', 'generationConfig', 'systemInstruction']);
    assert.deepEqual(Object.keys(data).sort(), ['candidates', 'evidence', 'intent', 'roundsRemaining']);
    assert.ok(data.candidates.every(tool => Object.keys(tool).sort().join(',') === 'description,executed,name'));
    assert.ok(data.evidence.every(item => Object.keys(item).sort().join(',') === 'completeness,currency,id,kind,metric'));
    assert.doesNotMatch(init.body, /private-question-marker|Synthetic untrusted|transaction:111|12\.07|fixture-key|secret-history/);
    if (captured.length === 1) return Response.json({ error: { message: 'private transport error' } }, { status: 503 });
    const decision = data.evidence.length ? { action: 'answer', tools: [], evidence: data.evidence.map(item => item.id) }
      : planned('get_statement_evidence');
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { thought: true, text: 'Private thought from provider' }, { text: JSON.stringify(decision) }
    ] } }], usageMetadata: { promptTokenCount: 21, candidatesTokenCount: 4, thoughtsTokenCount: 3, totalTokenCount: 28 } });
  } });
  const logs = [];
  const answer = await runCopilot({ ...options({ question: raw, previousQuestion: 'secret-history' }), provider: protocol,
    runTool: async () => result(), log(event, fields) { logs.push([event, fields]); } });
  assert.equal(answer.status, 'answered');
  assert.equal(captured.length, 3);
  assert.equal(captured[0], captured[1]);
  assert.equal(logs.at(-1)[1].thoughtTokens, 6);
  assert.equal(logs.at(-1)[1].totalTokens, 56);
  assert.doesNotMatch(JSON.stringify(logs), /private|fixture-key/);

  const candidate = parts => ({ candidates: [{ finishReason: 'STOP', content: { parts } }] });
  const valid = { text: JSON.stringify(abstain) };
  const shapes = [null, { candidates: [{ finishReason: 'MAX_TOKENS' }] },
    candidate([valid, { functionCall: { name: 'fixture' } }]), candidate([null]), candidate([{ text: 'x'.repeat(50_000) }])];
  for (const shape of shapes) {
    const provider = geminiProvider({ model: 'gemini-fixture', apiKey: 'fixture-key', fetcher: async () => Response.json(shape) });
    await assert.rejects(provider.decide({ intent: 'clarify', roundsRemaining: 0, candidates: [], evidence: [] }, { signal: new AbortController().signal, outputTokens: 1000 }),
      { code: 'PROVIDER_INVALID' });
  }
});
