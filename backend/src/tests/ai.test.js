import test from 'node:test';
import assert from 'node:assert';
import { GeminiProvider } from '../modules/ai/providers/GeminiProvider.js';
import { buildLocalFinancialAdvice, sanitizePII } from '../modules/ai/aiService.js';
import { chatWithAI } from '../modules/ai/aiController.js';

function createMockReqRes() {
    let status = 200;
    let body;
    const res = { status(code) { status = code; return this; }, json(data) { body = data; return this; } };
    return { req: {}, res, getStatus: () => status, getJson: () => body };
}

test('AI Advice Fallback - Clean Context Mapping', () => {
    const financialContextEmpty = {
        currentMonth: { income: 0, expenses: 0, savings: 0, savingsRate: 0 },
        budgets: [],
        goals: [],
        subscriptions: []
    };
    
    assert.match(buildLocalFinancialAdvice('give me saving tips', financialContextEmpty),
        /^I do not see any financial activity yet/);
});

test('AI sanitizes full email local parts and rejects oversized or nonstring questions before database access', async () => {
    assert.equal(sanitizePII('Contact a.long+tag@example.invalid for details.'), 'Contact [EMAIL] for details.');
    for (const message of [null, [], {}, ' ', 'a'.repeat(4097)]) {
        const { res, getStatus } = createMockReqRes('192.0.2.1');
        await chatWithAI({ body: { message }, user: { userId: 1 } }, res);
        assert.equal(getStatus(), 400);
    }
});


test('Gemini failures keep SDK messages and unsolicited model output out of errors and logs', async t => {
    const provider = new GeminiProvider('synthetic-fixture-key');
    const log = t.mock.method(console, 'error', () => {});
    const sdk = t.mock.method(provider.genAI, 'getGenerativeModel', () => ({
        generateContent: async () => { throw new Error('synthetic private SDK details'); }
    }));
    await assert.rejects(provider.generateResponse('fixture'), { message: 'AI request failed' });
    assert.equal(log.mock.callCount(), 2);
    assert.ok(log.mock.calls.every(call => call.arguments.length === 1));
    sdk.mock.restore();

    t.mock.method(provider, 'generateResponse', async () => 'unexpected private model text');
    await assert.rejects(provider.categorizeTransaction('fixture', ['Food']), {
        message: 'AI response is not an allowed category.'
    });
});
