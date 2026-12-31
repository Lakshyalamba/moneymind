import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://moneymind.test/dashboard' });
const container = dom.window.document.querySelector('#root');
let vite;
let root;
let Dashboard;
let LanguageProvider;
let ThemeProvider;
let Transactions;
let useFinanceChat;
let browserAuth;
let createElement;
let StrictMode;
let act;
let createRoot;
let MemoryRouter;
let owner = 1;
const holds = [];

const marker = () => (owner === 1 ? 'a' : 'b').repeat(64);
const syncMarker = () => { dom.window.document.cookie = '__Host-mm_context=' + marker() + '; Path=/; Secure'; };
const json = (body, status = 200, context = marker()) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'X-MoneyMind-Session-Context': context }
});
const scopeIncome = { 'current-month': '100.00', 'previous-month': '700.00', 'last-3-months': '300.00' };
function report(params) {
  const totalIncome = params.get('period') === 'custom'
    ? `${Number(params.get('startDate').slice(-2))}.00`
    : scopeIncome[params.get('period')] ?? '900.00';
  return {
    summary: { totalIncome, totalExpense: '0.00', netSavings: totalIncome, savingsRate: 0, netCashFlow: '800.00' },
    comparison: {}, breakdowns: {}, insights: [], dailyTrend: [], monthlyTrend: [],
    categoryBreakdown: [], goalProgress: []
  };
}

before(async () => {
  for (const name of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage']) {
    Object.defineProperty(globalThis, name, {
      value: name === 'window' ? dom.window : dom.window[name], configurable: true
    });
  }
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.BroadcastChannel = undefined;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  syncMarker();
  dom.window.fetch = (input, options = {}) => {
    const url = new URL(input);
    const held = holds.find(entry => !entry.url && entry.match(url));
    if (held) {
      held.url = url;
      held.signal = options.signal;
      return held.promise;
    }
    if (url.pathname === '/api/profile') return Promise.resolve(json({ user: { id: owner, name: 'Fixture' } }));
    if (url.pathname === '/api/analytics') {
      const data = report(url.searchParams);
      if (owner !== 1) data.summary.totalIncome = '245.00';
      return Promise.resolve(json(data));
    }
    if (url.pathname === '/api/auth/csrf') return Promise.resolve(json({ csrfToken: 'synthetic-csrf' }));
    if (url.pathname === '/api/analytics/financial-health') {
      return Promise.resolve(json({ score: 60, grade: 'Fair', components: [] }));
    }
    if (url.pathname === '/api/transactions') return Promise.resolve(json({ transactions: [], totalPages: 1 }));
    if (url.pathname === '/api/transactions/summary') {
      return Promise.resolve(json({ complete: true, excludedCount: 0, totals: [
        { currency: 'INR', income: '100.00', expenses: '40.00', netCashFlow: '60.00' }
      ] }));
    }
    return Promise.resolve(json([]));
  };
  ({ act, createElement, StrictMode } = await import('react'));
  ({ createRoot } = await import('react-dom/client'));
  vite = await createServer({
    configFile: false, mode: 'test', logLevel: 'silent',
    appType: 'custom', esbuild: { jsx: 'automatic' },
    ssr: { noExternal: [/^react-router/], resolve: { conditions: ['module-sync', 'module', 'node'] } },
    plugins: [{
      name: 'dashboard-test-entry',
      resolveId: id => id === 'dashboard-test-router' ? '\0dashboard-test-router' : null,
      load: id => id === '\0dashboard-test-router' ? "export { MemoryRouter } from 'react-router-dom'" : null
    }],
    server: { middlewareMode: true, hmr: false, watch: null }
  });
  ({ MemoryRouter } = await vite.ssrLoadModule('dashboard-test-router'));
  ({ default: Dashboard } = await vite.ssrLoadModule('/src/features/analytics/Dashboard.jsx'));
  ({ LanguageProvider } = await vite.ssrLoadModule('/src/utils/LanguageContext.jsx'));
  ({ ThemeProvider } = await vite.ssrLoadModule('/src/utils/ThemeContext.jsx'));
  ({ default: Transactions } = await vite.ssrLoadModule('/src/features/transactions/Transactions.jsx'));
  ({ useFinanceChat } = await vite.ssrLoadModule('/src/features/ai/useFinanceChat.js'));
  ({ browserAuth } = await vite.ssrLoadModule('/src/utils/auth.js'));
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  container.replaceChildren();
  for (const request of holds.splice(0)) request.resolve(json([]));
  owner = 1;
  syncMarker();
  await act(async () => { await browserAuth.revalidate(); });
});

after(async () => {
  await vite?.close();
  dom.window.close();
});

function hold(match) {
  const deferred = Promise.withResolvers();
  const entry = { ...deferred, match };
  holds.push(entry);
  return entry;
}
const holdPeriod = period => hold(url => url.pathname === '/api/analytics' && url.searchParams.get('period') === period);
const getIncome = () => container.querySelector('.kpi-value')?.textContent.trim();
const selectPeriod = value => act(async () => {
  const select = container.querySelector('.period-select');
  assert.ok(select);
  select.value = value;
  select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
});
const release = (held, response = json(report(held.url.searchParams))) => act(async () => held.resolve(response));

async function mountDashboard({ strict = false, app = false, component = Dashboard } = {}) {
  await act(async () => { await browserAuth.verify(); });
  root = createRoot(container);
  const content = app
    ? createElement(await vite.ssrLoadModule('/src/App.jsx').then(module => module.default))
    : createElement(MemoryRouter, null, createElement(component));
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(LanguageProvider, null,
    strict ? createElement(StrictMode, null, content) : content))));
  if (app) await act(async () => { await browserAuth.verify(); });
}

test('late Previous Month success cannot overwrite the selected Current Month', async () => {
  await mountDashboard();
  assert.equal(getIncome(), '₹100.00');
  const previous = holdPeriod('previous-month');
  await selectPeriod('previous-month');
  assert.ok(previous.url);
  await selectPeriod('current-month');
  assert.equal(getIncome(), '₹100.00');
  await release(previous);
  assert.equal(container.querySelector('.period-select').value, 'current-month');
  assert.equal(getIncome(), '₹100.00');
});

const incomplete = () => json({
  code: 'FINANCIAL_REPORT_UNSUPPORTED',
  error: 'Unreconciled records',
  reporting: { complete: false, excludedCount: 2 }
}, 409);
const reportError = () => container.querySelector('.analytics-error-card')?.textContent;
const reportLoading = () => Boolean(container.querySelector('.analytics-inner-loading'));
const setInput = (input, value) => {
  Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
};
async function submitDates(form, from, to) {
  const inputs = form.querySelectorAll('input[type="date"]');
  await act(async () => setInput(inputs[0], from));
  await act(async () => setInput(inputs[1], to));
  await act(async () => {
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  });
}

test('an older incomplete report cannot mark a newer successful report incomplete', async () => {
  await mountDashboard();
  const older = holdPeriod('previous-month');
  await selectPeriod('previous-month');
  await selectPeriod('current-month');
  assert.equal(older.signal.aborted, true);
  await release(older, incomplete());
  assert.equal(getIncome(), '₹100.00');
  assert.equal(reportError(), undefined);
});

test('an older successful report cannot hide the latest incomplete-report explanation', async () => {
  await mountDashboard();
  const older = holdPeriod('previous-month');
  const current = holdPeriod('current-month');
  await selectPeriod('previous-month');
  await selectPeriod('current-month');
  await release(current, incomplete());
  assert.match(reportError(), /2 transactions prevent this report/);
  await release(older);
  assert.match(reportError(), /2 transactions prevent this report/);
  assert.equal(getIncome(), undefined);
});

test('an older network failure cannot add a network error to the active report', async () => {
  await mountDashboard();
  const older = holdPeriod('previous-month');
  await selectPeriod('previous-month');
  await selectPeriod('current-month');
  await act(async () => older.reject(new TypeError('Synthetic transport failure')));
  assert.equal(getIncome(), '₹100.00');
  assert.equal(reportError(), undefined);
});

test('an older completion cannot clear loading while the active period is pending', async () => {
  await mountDashboard();
  const older = holdPeriod('previous-month');
  const current = holdPeriod('current-month');
  await selectPeriod('previous-month');
  await selectPeriod('current-month');
  await release(older);
  assert.equal(reportLoading(), true);
  assert.equal(getIncome(), undefined);
  await release(current);
  assert.equal(reportLoading(), false);
  assert.equal(getIncome(), '₹100.00');
});

test('rapid consecutive periods ignore stale budget, health and analytics results', async () => {
  await mountDashboard();
  const olderBudget = hold(url => url.pathname === '/api/budgets');
  const olderHealth = hold(url => url.pathname === '/api/analytics/financial-health');
  await selectPeriod('previous-month');
  const intermediate = holdPeriod('last-3-months');
  await selectPeriod('last-3-months');
  await selectPeriod('current-month');
  assert.equal(olderBudget.signal.aborted, true);
  assert.equal(olderHealth.signal.aborted, true);
  assert.equal(intermediate.signal.aborted, true);
  await release(olderBudget, json([{
    id: 9, category: 'Old budget', spent: '1.00', limit: '2.00', percentageUsed: 50
  }]));
  await release(olderHealth, json({ score: 12, grade: 'Old health', components: [] }));
  await release(intermediate);
  assert.equal(getIncome(), '₹100.00');
  assert.doesNotMatch(container.textContent, /Old budget|Old health/);
});

test('applying a different custom date range cannot render the first range late', async () => {
  await mountDashboard();
  const older = holdPeriod('custom');
  await selectPeriod('custom');
  assert.equal(getIncome(), undefined);
  const form = [...container.querySelectorAll('form')].find(node => node.querySelectorAll('input[type="date"]').length === 2);
  await submitDates(form, '2024-01-02', '2024-01-05');
  assert.equal(older.url?.searchParams.get('startDate'), '2024-01-02');
  await submitDates(form, '2024-02-21', '2024-02-26');
  assert.equal(getIncome(), '₹21.00');
  await release(older);
  assert.equal(getIncome(), '₹21.00');
  assert.match(container.textContent, /Showing 2024-02-21 to 2024-02-26/);
});

test('unmount aborts an in-flight dashboard report', async () => {
  const pending = holdPeriod('current-month');
  await mountDashboard();
  await act(async () => root.unmount());
  root = null;
  assert.equal(pending.signal?.aborted, true);
  await release(pending);
  assert.equal(getIncome(), undefined);
});

test('React Strict Mode cleans up the first effect and renders the second request', async () => {
  const discarded = holdPeriod('current-month');
  const active = holdPeriod('current-month');
  await mountDashboard({ strict: true });
  assert.equal(discarded.signal?.aborted, true);
  assert.equal(active.signal?.aborted, false);
  await release(discarded, incomplete());
  assert.equal(reportLoading(), true);
  assert.equal(reportError(), undefined);
  await release(active);
  assert.equal(getIncome(), '₹100.00');
});

test('a session change remounts protected state and discards the previous owner response', async () => {
  await mountDashboard({ app: true });
  assert.equal(getIncome(), '₹100.00');
  const oldReport = holdPeriod('previous-month');
  await selectPeriod('previous-month');
  await act(async () => {
    owner = 2;
    syncMarker();
    browserAuth.receive('session-changed');
    await browserAuth.verify();
  });
  assert.equal(oldReport.signal?.aborted, true);
  assert.equal(getIncome(), '₹245.00');
  await release(oldReport);
  assert.equal(getIncome(), '₹245.00');
  assert.equal(container.querySelector('.period-select').value, 'current-month');
});

test('a delayed transaction range cannot replace the latest totals or review count', async () => {
  await mountDashboard({ component: Transactions });
  const older = hold(url => url.pathname === '/api/transactions/summary' && url.searchParams.has('from'));
  const form = container.querySelector('.transactions-container form');
  await submitDates(form, '2024-01-01', '2024-01-02');
  assert.equal(older.url?.searchParams.get('from'), '2024-01-01');
  await act(async () => [...form.querySelectorAll('button')].find(node => node.textContent === 'All time').click());
  assert.equal(older.signal?.aborted, true);
  const old = json({ complete: false, excludedCount: 4, totals: [
    { currency: 'INR', income: '700.00', expenses: '40.00', netCashFlow: '660.00' }
  ] });
  await release(older, old);
  assert.match(container.textContent, /Income INR 100\.00/);
  assert.doesNotMatch(container.textContent, /Income INR 700\.00|4 transactions need review/);
});

test('transaction date and currency filters use the full list and retain their scope during pagination', async () => {
  await mountDashboard({ component: Transactions });
  const datedList = hold(url => url.pathname === '/api/transactions' && url.searchParams.has('from'));
  const datedSummary = hold(url => url.pathname === '/api/transactions/summary' && url.searchParams.has('from'));
  const form = container.querySelector('.tx-date-form');
  await submitDates(form, '2024-02-01', '2024-02-29');
  for (const request of [datedList, datedSummary]) {
    assert.equal(request.url.searchParams.get('from'), '2024-02-01');
    assert.equal(request.url.searchParams.get('to'), '2024-02-29');
  }

  const denomination = form.querySelector('select');
  const dollars = hold(url => url.pathname === '/api/transactions' && url.searchParams.get('currency') === 'USD');
  await act(async () => {
    denomination.value = 'USD';
    denomination.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  assert.equal(datedList.signal.aborted, true);
  assert.equal(datedSummary.signal.aborted, false);
  assert.equal(dollars.url.searchParams.get('page'), '1');
  assert.equal(dollars.url.searchParams.get('from'), '2024-02-01');
  await release(datedSummary, json({ complete: true, totals: [
    { currency: 'INR', income: '999.00', expenses: '0.00', netCashFlow: '999.00' },
    { currency: 'USD', income: '90.01', expenses: '0.01', netCashFlow: '90.00' }
  ] }));
  await release(dollars, json({ transactions: [], totalCount: 9, totalPages: 2 }));
  assert.match(container.textContent, /Net cash flow USD 90\.00/);
  assert.doesNotMatch(container.textContent, /Income INR 999\.00/);
  assert.match(container.textContent, /9 matching transactions/);

  const second = hold(url => url.pathname === '/api/transactions' && url.searchParams.get('page') === '2');
  await act(async () => [...container.querySelectorAll('.tx-pagination button')].find(node => node.textContent.trim() === 'Next').click());
  assert.equal(second.url.searchParams.get('currency'), 'USD');
  assert.equal(second.url.searchParams.get('to'), '2024-02-29');
  assert.match(container.textContent, /Net cash flow USD 90\.00/);
  const yen = hold(url => url.pathname === '/api/transactions' && url.searchParams.get('currency') === 'JPY');
  await act(async () => {
    denomination.value = 'JPY';
    denomination.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  assert.equal(second.signal.aborted, true);
  assert.equal(yen.url.searchParams.get('page'), '1');
  await release(second, json({ transactions: [], totalCount: 999, totalPages: 125 }));
  await release(yen, json({ transactions: [], totalCount: 0, totalPages: 0 }));
  assert.match(container.textContent, /0 matching transactions/);
  assert.doesNotMatch(container.textContent, /999 matching transactions|USD 90\.00/);
});

test('clearing a Copilot conversation aborts the old reply and keeps the new send pending', async () => {
  let chat;
  function ChatFixture() {
    chat = useFinanceChat();
    return null;
  }
  await mountDashboard({ component: ChatFixture });
  const old = hold(url => url.pathname === '/api/ai/copilot');
  let oldSend;
  await act(async () => { oldSend = chat.sendMessage('First conversation'); });
  const next = hold(url => url.pathname === '/api/ai/copilot');
  await act(async () => { chat.clearConversation(); void chat.sendMessage('Second conversation'); });
  assert.equal(old.signal?.aborted, true);
  await act(async () => {
    old.resolve(json({ version: '1', answer: 'Stale advice', facts: [] }));
    assert.equal(await oldSend, false);
  });
  assert.equal(chat.isLoading, true);
  assert.doesNotMatch(chat.messages.map(message => message.content).join(' '), /Stale advice|First conversation/);
  await release(next, json({ version: '1', answer: 'Current advice', facts: [] }));
  assert.equal(chat.isLoading, false);
  assert.equal(chat.messages.at(-1).content, 'Current advice');
});
