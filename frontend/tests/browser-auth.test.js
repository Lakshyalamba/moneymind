import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserAuth } from '../src/utils/auth.js';

const origin = 'https://money.fixture.invalid';
const firstContext = 'a'.repeat(64);
const secondContext = 'b'.repeat(64);
const header = 'X-MoneyMind-Session-Context';
const result = (status, body = {}, context = firstContext) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', [header]: context }
});
const required = () => result(401, { code: 'SESSION_REQUIRED' });

function store(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    keys: () => [...values.keys()].sort()
  };
}

function locks() {
  let queue = Promise.resolve();
  return {
    request(_name, callback) {
      const result = queue.then(callback);
      queue = result.catch(() => {});
      return result;
    }
  };
}

function fixture({ storage = store(), sessionStorage = store(), coordination = locks(),
  readMarker = () => firstContext, notify, fetch } = {}) {
  return createBrowserAuth({ origin, storage, sessionStorage, locks: coordination, fetch, notify, readMarker });
}

test('login and signup use CSRF cookies and do not persist credentials or clear preferences', async () => {
  const storage = store({ accessToken: 'old', refreshToken: 'old', 'moneymind-theme': 'dark' });
  const sessionStorage = store({ accessToken: 'old', refreshToken: 'old', language: 'en' });
  const seen = [];
  const auth = fixture({ storage, sessionStorage, fetch: async (url, options) => {
    const path = new URL(url).pathname;
    seen.push(path);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.headers.has('Authorization'), false);
    if (path === '/api/auth/csrf') {
      assert.equal(new URL(url).searchParams.get('intent'), 'entry');
      return result(200, { csrfToken: 'csrf' });
    }
    if (path !== '/api/profile') assert.equal(options.headers.get('X-CSRF-Token'), 'csrf');
    return result(200, { token: 'should-never-be-stored' });
  }});
  assert.equal(auth.getSnapshot(), 'loading');
  assert.equal((await auth.signIn('login', {})).ok, true);
  assert.equal((await auth.signIn('signup', {})).ok, true);
  assert.equal(auth.getSnapshot(), 'authenticated');
  assert.deepEqual(storage.keys(), ['moneymind-theme']);
  assert.deepEqual(sessionStorage.keys(), ['language']);
  assert.deepEqual(seen, ['/api/auth/csrf', '/api/login', '/api/profile',
    '/api/auth/csrf', '/api/signup', '/api/profile']);
});

test('initial verification keeps loading until the server verifies the session', async () => {
  let resolveProfile;
  const auth = fixture({ fetch: () => new Promise(resolve => { resolveProfile = resolve; }) });
  const verification = auth.verify();
  assert.equal(auth.getSnapshot(), 'loading');
  resolveProfile(result(200));
  await verification;
  assert.equal(auth.getSnapshot(), 'authenticated');
});

test('concurrent requests and separate tabs sharing a Web Lock rotate once and replay reads once', async () => {
  let expired = false;
  let refreshes = 0;
  let reads = 0;
  const shared = locks();
  const storage = store();
  const fetch = async url => {
    const path = new URL(url).pathname;
    if (path === '/api/auth/csrf') return result(200, { csrfToken: 'csrf' });
    if (path === '/api/auth/refresh-token') {
      refreshes++;
      expired = false;
      return result(200);
    }
    if (path !== '/api/profile') reads++;
    return expired ? required() : result(200);
  };
  const one = fixture({ coordination: shared, storage, fetch });
  const two = fixture({ coordination: shared, storage, fetch });
  await Promise.all([one.verify(), two.verify()]);
  expired = true;
  const replies = await Promise.all([
    one.request('/api/transactions'), one.request('/api/goals'), two.request('/api/budgets')
  ]);
  assert.deepEqual(replies.map(reply => reply.status), [200, 200, 200]);
  assert.equal(refreshes, 1);
  assert.equal(reads, 6);
});

test('missing Web Locks requires reauthentication instead of attempting rotation', async () => {
  const auth = fixture({ coordination: {}, fetch: async url => {
    assert.equal(new URL(url).pathname, '/api/profile');
    return required();
  }});
  await auth.verify();
  assert.equal(auth.getSnapshot(), 'unauthenticated');
});

test('ordinary authorization failures and unsafe requests are not replayed', async () => {
  let refreshes = 0;
  let writes = 0;
  let expired = false;
  const auth = fixture({ fetch: async (url, options) => {
    switch (new URL(url).pathname) {
      case '/api/forbidden': return result(403);
      case '/api/auth/csrf': return result(200, { csrfToken: 'csrf' });
      case '/api/auth/refresh-token': refreshes++; expired = false; return result(200);
      case '/api/transactions':
        assert.equal(options.method, 'POST');
        writes++;
        return required();
      default: return expired ? required() : result(200);
    }
  }});
  await auth.verify();
  expired = true;
  assert.equal((await auth.request('/api/forbidden')).status, 403);
  assert.equal(refreshes, 0);
  assert.equal((await auth.request('/api/transactions', { method: 'POST', body: '{}' })).status, 401);
  assert.equal(writes, 1);
  assert.equal(refreshes, 1);
});

test('rate-limit replies show a bounded wait and never replay a financial mutation', async () => {
  let writes = 0;
  const auth = fixture({ fetch: async url => {
    switch (new URL(url).pathname) {
      case '/api/profile': return result(200);
      case '/api/auth/csrf': return result(200, { csrfToken: 'csrf' });
      case '/api/transactions':
        writes++;
        return Response.json({ code: 'RATE_LIMITED' }, { status: 429, headers: {
          'Retry-After': writes === 1 ? '12' : '6000', ...(writes === 2 && { [header]: firstContext })
        } });
      default: assert.fail('Unexpected replay or refresh');
    }
  } });
  await auth.verify();
  const send = () => auth.request('/api/transactions', { method: 'POST', body: '{}' });
  const first = await send();
  assert.equal(first.status, 429);
  assert.equal(first.headers.get('Retry-After'), '12');
  assert.deepEqual(await first.json(), { error: 'Too many requests. Try again in 12 seconds.' });
  assert.equal(writes, 1);
  const second = await send();
  assert.equal(second.status, 429);
  assert.equal(second.headers.get('Retry-After'), null);
  assert.deepEqual(await second.json(), { error: 'Too many requests. Try again shortly.' });
  assert.equal(writes, 2);
});

test('an ambiguous refresh failure blocks a second attempt across tabs until sign-in', async () => {
  const storage = store();
  const shared = locks();
  let refreshes = 0;
  const fetch = async url => {
    if (url.includes('/auth/csrf')) return result(200, { csrfToken: 'csrf' });
    if (url.includes('/auth/refresh-token')) {
      refreshes++;
      throw new Error('response lost');
    }
    return required();
  };
  const one = fixture({ storage, coordination: shared, fetch });
  const two = fixture({ storage, coordination: shared, fetch });
  await Promise.all([one.verify(), two.verify()]);
  assert.equal(one.getSnapshot(), 'unauthenticated');
  assert.equal(two.getSnapshot(), 'unauthenticated');
  assert.equal(refreshes, 1);
});

test('an authentication recovery retries a read at most once', async () => {
  let reads = 0;
  let rotated = false;
  let expired = false;
  const auth = fixture({ fetch: async url => {
    if (url.includes('/auth/csrf')) return result(200, { csrfToken: 'csrf' });
    if (url.includes('/auth/refresh-token')) { rotated = true; return result(200); }
    if (url.endsWith('/profile')) return !expired || rotated ? result(200) : required();
    reads++;
    return required();
  }});
  await auth.verify();
  expired = true;
  assert.equal((await auth.request('/api/transactions')).status, 401);
  assert.equal(reads, 2);
  assert.equal(auth.getSnapshot(), 'expired');
});

test('logout waits for an in-flight refresh, clears local state immediately, and reports server failure', async () => {
  let started;
  const refreshing = new Promise(resolve => { started = resolve; });
  let finishRefresh;
  let logoutCalls = 0;
  let expired = false;
  const events = [];
  const storage = store();
  const auth = fixture({ storage, notify: event => events.push(event), fetch: async url => {
    if (url.includes('/auth/csrf')) return result(200, { csrfToken: 'csrf' });
    if (url.includes('/auth/refresh-token')) {
      started();
      return new Promise(resolve => { finishRefresh = resolve; });
    }
    if (url.includes('/auth/logout')) return result(++logoutCalls === 1 ? 503 : 200);
    return expired ? required() : result(200);
  }});
  await auth.verify();
  expired = true;
  const request = auth.request('/api/goals');
  await refreshing;
  const firstLogout = auth.logout();
  assert.equal(auth.getSnapshot(), 'logout-unconfirmed');
  assert.equal(logoutCalls, 0);
  finishRefresh(result(200));
  await request;
  assert.equal(await firstLogout, false);
  assert.equal(auth.getSnapshot(), 'logout-unconfirmed');
  assert.equal(await auth.logout(), true);
  assert.equal(auth.getSnapshot(), 'unauthenticated');
  assert.deepEqual(events, ['logout-pending', 'logout-pending', 'session-ended']);
  assert.deepEqual(storage.keys(), []);
});

test('sign-in with blocked cookies does not recurse into refresh while holding the lock', async () => {
  const auth = fixture({ fetch: async url => {
    if (url.includes('/auth/csrf')) return result(200, { csrfToken: 'csrf' });
    if (url.endsWith('/api/login')) return result(200);
    assert.ok(url.endsWith('/api/profile'));
    return required();
  }});
  await assert.rejects(auth.signIn('login', {}), /could not be verified/);
  assert.equal(auth.getSnapshot(), 'unauthenticated');
});

test('verification needs server context even when a marker is present', async () => {
  const auth = fixture({ fetch: async () => new Response('{}', { status: 200 }) });
  assert.equal(await auth.verify(), false);
  assert.equal(auth.getSnapshot(), 'unavailable');
  assert.equal((await auth.request('/api/transactions')).ok, false);
});

test('a delayed success, incomplete report or failed transport cannot survive a silent owner switch', async () => {
  for (const outcome of ['success', 'incomplete', 'failed']) {
    let owner = firstContext;
    const held = Promise.withResolvers();
    const auth = fixture({ readMarker: () => owner, fetch: (url, options) => {
      if (url.endsWith('/profile')) return Promise.resolve(result(200, {}, owner));
      assert.equal(options.headers.get(header), firstContext);
      return held.promise;
    }});
    await auth.verify();
    const previous = auth.getGeneration();
    const pending = auth.request('/api/analytics');
    owner = secondContext;
    if (outcome === 'failed') held.reject(new TypeError('fixture connection unavailable'));
    else held.resolve(result(outcome === 'success' ? 200 : 409, { income: '700.00' }));
    const response = await pending;
    assert.equal(response.ok, false);
    assert.equal((await response.json()).income, undefined);
    await auth.verify();
    assert.ok(auth.getGeneration() > previous);
    assert.equal(auth.getSnapshot(), 'authenticated');
  }
});

test('a new-owner response cannot populate an old context without cookie-marker access', async () => {
  let owner = firstContext;
  const auth = fixture({ readMarker: () => null, fetch: async url =>
    result(200, { income: url.endsWith('/profile') ? undefined : '250.00' }, owner)
  });
  await auth.verify();
  owner = secondContext;
  const response = await auth.request('/api/analytics');
  assert.equal(response.status, 409);
  assert.equal((await response.json()).income, undefined);
  await auth.verify();
  assert.equal(auth.getSnapshot(), 'authenticated');
});

test('a legacy response needs a live cookie-bound proof after its body is parsed', async () => {
  let owner = firstContext;
  const bytes = Promise.withResolvers();
  const held = new ReadableStream({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(await bytes.promise));
      controller.close();
    }
  });
  const auth = fixture({ readMarker: () => null, fetch: async url => {
    if (url.endsWith('/profile')) return result(200, {}, owner);
    return new Response(held, { headers: { [header]: firstContext } });
  }});
  await auth.verify();
  const response = await auth.request('/api/analytics');
  const parsing = response.json();
  owner = secondContext;
  bytes.resolve('{"income":"700.00"}');
  await assert.rejects(parsing, { name: 'AbortError' });
  await auth.verify();
  assert.equal(auth.getSnapshot(), 'authenticated');
});

test('owner changes while obtaining CSRF prevent sending an unsafe mutation', async () => {
  let owner = firstContext;
  let writes = 0;
  const csrf = Promise.withResolvers();
  const auth = fixture({ readMarker: () => owner, fetch: (url) => {
    if (url.endsWith('/profile')) return Promise.resolve(result(200, {}, owner));
    if (url.endsWith('/csrf')) return csrf.promise;
    writes++;
    return Promise.resolve(result(200, {}, owner));
  }});
  await auth.verify();
  const pending = auth.request('/api/transactions', { method: 'POST', body: '{}' });
  owner = secondContext;
  csrf.resolve(result(200, { csrfToken: 'synthetic' }, owner));
  assert.equal((await pending).ok, false);
  assert.equal(writes, 0);
});

test('a suspended tab revalidates before resuming and replaces its generation on owner change', async () => {
  let owner = firstContext;
  let pending;
  const auth = fixture({ readMarker: () => owner, fetch: async () =>
    pending ? pending.promise : result(200, {}, owner)
  });
  await auth.verify();
  const previous = auth.getGeneration();
  auth.suspend();
  assert.equal(auth.getSnapshot(), 'checking');
  pending = Promise.withResolvers();
  owner = secondContext;
  const verification = auth.revalidate();
  assert.equal(auth.getSnapshot(), 'checking');
  pending.resolve(result(200, {}, owner));
  await verification;
  assert.equal(auth.getSnapshot(), 'authenticated');
  assert.ok(auth.getGeneration() > previous);
});

test('same-family refresh keeps the verified generation and revocation hides protected state', async () => {
  let state = 'active';
  const auth = fixture({ fetch: async (url, options) => {
    if (url.includes('/auth/csrf')) return result(200, { csrfToken: 'synthetic' });
    if (url.includes('/auth/refresh-token')) {
      assert.equal(options.headers.get(header), firstContext);
      if (state === 'revoked') return result(401);
      state = 'active';
      return result(200);
    }
    return state === 'active' ? result(200) : required();
  }});
  await auth.verify();
  const generation = auth.getGeneration();
  state = 'expired-token';
  assert.equal((await auth.request('/api/analytics')).status, 200);
  assert.equal(auth.getGeneration(), generation);
  state = 'revoked';
  assert.equal((await auth.request('/api/analytics')).status, 401);
  assert.equal(auth.getSnapshot(), 'expired');
  assert.ok(auth.getGeneration() > generation);
});
