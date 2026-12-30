// Browser credentials stay in HttpOnly cookies. The API shares the SPA origin.
export const API_BASE_URL = '';
const logoutKey = 'moneymind_logout_unconfirmed';
const refreshFailureKey = 'moneymind_refresh_interrupted';
const channelName = 'moneymind-session';
const eventKey = 'moneymind_session_event';
const lockName = 'moneymind-session-operation';
const contextHeader = 'X-MoneyMind-Session-Context';
const contextFormat = /^[0-9a-f]{64}$/;
const safeMethods = new Set(['GET', 'HEAD']);
const sessionEvents = new Set(['logout-pending', 'session-ended', 'session-changed']);
const stoppedResponse = (status = 409) => Response.json({
  error: status === 401 ? 'Sign in to continue' : 'The browser session changed. Try again.'
}, { status });

export function createBrowserAuth({
  fetch: fetchRequest,
  storage,
  sessionStorage,
  locks,
  notify = () => {},
  readMarker = () => null,
  origin
}) {
  function storageAction(store, operation, ...args) {
    try {
      return store?.[operation](...args);
    } catch {
      return undefined;
    }
  }

  for (const store of [storage, sessionStorage]) {
    storageAction(store, 'removeItem', 'accessToken');
    storageAction(store, 'removeItem', 'refreshToken');
  }

  const logoutPending = () => storageAction(storage, 'getItem', logoutKey) === '1';
  let snapshot = logoutPending() ? 'logout-unconfirmed' : 'loading';
  let generation = 0;
  let context;
  let markerVerified = false;
  let recovery;
  let verification;
  let logoutInFlight;
  let logoutContext;
  const listeners = new Set();

  function publish(status, generationChanged = false) {
    if (snapshot === status && !generationChanged) return;
    snapshot = status;
    listeners.forEach(listener => listener());
  }

  function invalidate(status) {
    generation++;
    context = undefined;
    markerVerified = false;
    verification = undefined;
    publish(status, true);
  }

  function stopped() {
    return logoutPending() || snapshot === 'logout-unconfirmed' || Boolean(logoutInFlight);
  }

  function serialize(work) {
    return locks?.request ? locks.request(lockName, work) : work();
  }

  function send(input, options = {}, expected) {
    const url = new URL(input, origin);
    if (url.origin !== origin || !/^\/api\//.test(url.pathname)) {
      throw new Error('API requests must stay on the application origin');
    }
    const headers = new Headers(options.headers);
    headers.delete('Authorization');
    headers.delete(contextHeader);
    if (expected) headers.set(contextHeader, expected);
    if (options.body != null && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetchRequest(url.href, { ...options, headers, credentials: 'same-origin', redirect: 'error' });
  }

  async function protectedSend(url, options, { entry = false, expected, maySend = () => true } = {}) {
    const csrf = await send('/api/auth/csrf' + (entry ? '?intent=entry' : ''), { signal: options.signal });
    if (!csrf.ok) return csrf;
    const { csrfToken } = await csrf.json();
    if (!maySend()) return stoppedResponse();
    const headers = new Headers(options.headers);
    headers.set('X-CSRF-Token', csrfToken);
    return send(url, { ...options, headers }, expected);
  }

  const probe = () => send('/api/profile', { signal: AbortSignal.timeout(5000) });
  const responseContext = response => response.headers.get(contextHeader);
  const needsSession = async response => response.status === 401 &&
    (await response.clone().json().catch(() => null))?.code === 'SESSION_REQUIRED';

  function recover(expected) {
    const requestedGeneration = generation;
    if (recovery?.generation === requestedGeneration && recovery.expected === expected) return recovery.promise;
    if (!locks?.request || stopped()) return Promise.resolve(null);
    const active = () => requestedGeneration === generation && !stopped() &&
      (!expected || !readMarker() || readMarker() === expected);

    const task = { generation: requestedGeneration, expected };
    task.promise = serialize(async () => {
      if (!active()) return null;
      // A different tab may have refreshed while this one waited for the lock.
      const response = await probe();
      if (response.ok) return response;
      if (!await needsSession(response) || !active() || storageAction(storage, 'getItem', refreshFailureKey)) return null;

      // Leave a durable barrier before issuing a single-use refresh request.
      storageAction(storage, 'setItem', refreshFailureKey, '1');
      if (storageAction(storage, 'getItem', refreshFailureKey) !== '1') return null;
      const rotated = await protectedSend('/api/auth/refresh-token', {
        method: 'POST', signal: AbortSignal.timeout(5000)
      }, { expected, maySend: active });
      if (!rotated.ok) return null;
      storageAction(storage, 'removeItem', refreshFailureKey);
      return active() ? probe() : null;
    }).catch(() => null).finally(() => {
      if (recovery === task) recovery = undefined;
    });
    recovery = task;
    return task.promise;
  }

  function setVerified(response) {
    const next = responseContext(response);
    const marker = readMarker();
    if (!contextFormat.test(next ?? '') || (marker && marker !== next)) {
      invalidate('unavailable');
      return false;
    }
    if (context && context !== next) invalidate('loading');
    context = next;
    markerVerified = marker === next;
    publish('authenticated');
    return true;
  }

  function verify({ announce = false } = {}) {
    if (verification) return verification;
    if (!['loading', 'checking'].includes(snapshot) || stopped()) return Promise.resolve(false);
    if (announce) notify('session-changed');
    const requestedGeneration = generation;
    verification = (async () => {
      const response = await probe();
      if (generation !== requestedGeneration || stopped()) return false;
      const verified = await needsSession(response) && generation === requestedGeneration
        ? await recover(context ?? readMarker()) : response;
      if (generation !== requestedGeneration || stopped()) return false;
      if (!verified?.ok) {
        invalidate(!verified || verified.status === 401 ? (context ? 'expired' : 'unauthenticated') : 'unavailable');
        return false;
      }
      return setVerified(verified);
    })().catch(() => {
      if (generation === requestedGeneration && !stopped()) invalidate('unavailable');
      return false;
    }).finally(() => {
      if (generation === requestedGeneration) verification = undefined;
    });
    return verification;
  }

  function revalidate() {
    if (stopped() || !['authenticated', 'checking', 'loading', 'unavailable'].includes(snapshot)) return;
    if (snapshot === 'unavailable') invalidate('loading');
    if (snapshot === 'authenticated') publish('checking');
    return verify();
  }

  function changed() {
    invalidate('loading');
    void verify();
    return false;
  }

  function current(expected, requestedGeneration, signal) {
    if (requestedGeneration !== generation || context !== expected || stopped() || signal?.aborted) return false;
    const marker = readMarker();
    if ((marker && marker !== expected) || (markerVerified && !marker)) return changed();
    return true;
  }

  async function checkBodyContext(expected, requestedGeneration, signal) {
    if (!current(expected, requestedGeneration, signal)) return false;
    // Legacy sessions and browsers that cannot read the marker use a live proof after parsing.
    if (!readMarker()) {
      const proof = await probe().catch(() => null);
      if (!current(expected, requestedGeneration, signal)) return false;
      if (!proof?.ok || responseContext(proof) !== expected) return changed();
    }
    return true;
  }

  async function request(input, options = {}) {
    const pathname = new URL(input, origin).pathname;
    const method = (options.method ?? 'GET').toUpperCase();
    if (stopped()) return stoppedResponse(401);
    // Starting sign-in intentionally needs no authenticated owner. Account linking is protected.
    if (method === 'POST' && /^\/api\/(?:v1\/)?auth\/google$/.test(pathname)) return protectedSend(input, options);
    const expected = context;
    const requestedGeneration = generation;
    const { signal } = options;
    const active = () => current(expected, requestedGeneration, signal);
    if (!expected || !active()) return stoppedResponse(context ? 409 : 401);
    const safe = safeMethods.has(method);
    const read = async () => {
      try {
        return safe ? await send(input, options, expected) :
          await protectedSend(input, options, { expected, maySend: active });
      } catch (error) {
        if (!await checkBodyContext(expected, requestedGeneration, signal)) return stoppedResponse();
        throw error;
      }
    };
    let response = await read();
    if (!active()) return stoppedResponse();

    if (await needsSession(response) && active()) {
      const recovered = await recover(expected);
      if (!active()) return stoppedResponse();
      if (!recovered?.ok) {
        invalidate('expired');
        return stoppedResponse(401);
      }
      if (responseContext(recovered) !== expected) {
        changed();
        return stoppedResponse();
      }
      // Never replay a mutation after refreshing credentials.
      if (!safe) return stoppedResponse(401);
      response = await read();
    }
    if (!active()) return stoppedResponse();
    if (response.status === 401) {
      invalidate('expired');
      return stoppedResponse(401);
    }
    const tag = responseContext(response);
    if (tag !== expected && (response.ok || tag || response.status === 409)) {
      changed();
      return stoppedResponse();
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get('Retry-After'));
      const wait = Number.isInteger(seconds) && seconds >= 1 && seconds <= 60 ? seconds : null;
      if (!await checkBodyContext(expected, requestedGeneration, signal)) return stoppedResponse();
      return Response.json({ error: wait ? `Too many requests. Try again in ${wait} seconds.` : 'Too many requests. Try again shortly.' },
        { status: 429, ...(wait && { headers: { 'Retry-After': String(wait) } }) });
    }
    if (tag !== expected) {
      // Pre-auth middleware can return a generic failure without a session context.
      return Response.json({ error: 'The request was rejected before session verification.' }, { status: response.status });
    }
    if (!await checkBodyContext(expected, requestedGeneration, signal)) return stoppedResponse();

    // The application API is JSON-only. Check again after parsing a body that may have been delayed.
    return {
      ok: response.ok, status: response.status, headers: response.headers,
      async json() {
        if (!active()) throw new DOMException('The browser session changed.', 'AbortError');
        const parsed = await response.json().then(value => ({ value }), error => ({ error }));
        if (!await checkBodyContext(expected, requestedGeneration, signal)) {
          throw new DOMException('The browser session changed.', 'AbortError');
        }
        if ('error' in parsed) throw parsed.error;
        return parsed.value;
      }
    };
  }

  function signIn(kind, data) {
    if (kind !== 'login' && kind !== 'signup') throw new Error('Invalid sign-in operation');
    if (logoutInFlight) return Promise.reject(new Error('Wait for sign-out to finish'));
    return serialize(async () => {
      const requestedGeneration = generation;
      const response = await protectedSend('/api/' + kind, { method: 'POST', body: JSON.stringify(data) }, {
        entry: true, maySend: () => generation === requestedGeneration && !logoutInFlight
      });
      if (!response.ok) return response;
      if (generation !== requestedGeneration || logoutInFlight) {
        // Set-Cookie can take effect even if a local operation overtook this sign-in.
        notify('session-changed');
        if (!stopped()) changed();
        throw new Error('Session changed during sign-in');
      }

      storageAction(storage, 'removeItem', logoutKey);
      storageAction(storage, 'removeItem', refreshFailureKey);
      invalidate('loading');
      notify('session-changed');
      const verificationGeneration = generation;
      // Already holding Web Locks. Do not try refresh from here.
      const profile = await probe().catch(() => null);
      if (generation !== verificationGeneration || stopped() ||
          !profile?.ok || responseContext(response) !== responseContext(profile) || !setVerified(profile)) {
        if (generation === verificationGeneration) invalidate(profile?.ok ? 'unavailable' : 'unauthenticated');
        throw new Error('The browser session could not be verified');
      }
      return response;
    });
  }

  function logout() {
    if (logoutInFlight) return logoutInFlight;
    logoutContext ??= context ?? readMarker();
    storageAction(storage, 'setItem', logoutKey, '1');
    invalidate('logout-unconfirmed');
    notify('logout-pending');
    let replaced = false;
    logoutInFlight = serialize(async () => {
      const response = await protectedSend('/api/auth/logout', { method: 'POST' }, { expected: logoutContext });
      if (response.status === 409 && (await response.json().catch(() => null))?.code === 'SESSION_CONTEXT_CHANGED') {
        replaced = true;
      } else if (!response.ok) {
        return false;
      }
      storageAction(storage, 'removeItem', logoutKey);
      storageAction(storage, 'removeItem', refreshFailureKey);
      logoutContext = undefined;
      invalidate(replaced ? 'loading' : 'unauthenticated');
      notify(replaced ? 'session-changed' : 'session-ended');
      return !replaced;
    }).catch(() => false).finally(() => {
      logoutInFlight = undefined;
      if (replaced) void verify();
    });
    return logoutInFlight;
  }

  return {
    request, verify, revalidate, signIn, logout,
    suspend: () => { if (snapshot === 'authenticated') publish('checking'); },
    getSnapshot: () => snapshot,
    getGeneration: () => generation,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    receive(event) {
      if (event === 'logout-pending') {
        invalidate('logout-unconfirmed');
      } else if (sessionEvents.has(event) && !logoutPending() && !logoutInFlight) {
        if (event === 'session-changed' && context && readMarker() === context) {
          void revalidate();
        } else {
          changed();
        }
      }
    }
  };
}

export async function apiMessage(response, fallback) {
  const payload = await response.json().catch(() => null);
  return typeof payload?.error === 'string' ? payload.error : fallback;
}

const browser = typeof window === 'undefined' ? null : window;
function browserStorage(name) {
  try {
    return browser?.[name];
  } catch {
    return undefined;
  }
}

function readBrowserMarker() {
  try {
    for (const prefix of ['__Host-mm_context=', 'mm_context=']) {
      const value = browser.document.cookie.split('; ').find(cookie => cookie.startsWith(prefix));
      if (value) return value.slice(prefix.length);
    }
  } catch {
    return null;
  }
  return null;
}

let channel = null;
try {
  if (browser && typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel(channelName);
} catch {
  // The storage event and server verification cover browsers that block the channel.
}
export const browserAuth = browser && createBrowserAuth({
  fetch: browser.fetch.bind(browser),
  storage: browserStorage('localStorage'),
  sessionStorage: browserStorage('sessionStorage'),
  locks: browser.navigator.locks,
  readMarker: readBrowserMarker,
  origin: browser.location.origin,
  notify(type) {
    const event = { type, id: browser.crypto.randomUUID() };
    try { channel?.postMessage(event); } catch { /* Use storage or response binding. */ }
    try {
      browserStorage('localStorage')?.setItem(eventKey, JSON.stringify(event));
    } catch {
      // Response binding and visibility checks cover unavailable signaling.
    }
  }
});

if (browser) {
  const seen = new Set();
  const receive = event => {
    if (!sessionEvents.has(event?.type) || typeof event.id !== 'string' || seen.has(event.id)) return;
    seen.add(event.id);
    if (seen.size > 32) seen.delete(seen.values().next().value);
    browserAuth.receive(event.type);
  };
  channel?.addEventListener('message', event => receive(event.data));
  browser.addEventListener('storage', event => {
    if (event.key === eventKey) {
      try { receive(JSON.parse(event.newValue)); } catch { /* Ignore malformed notifications. */ }
    }
  });
  const hideSession = () => {
    browser.document.documentElement.setAttribute('data-session-paused', '');
    browserAuth.suspend();
  };
  browser.document.addEventListener('visibilitychange', () => {
    if (browser.document.hidden) hideSession();
    else void browserAuth.revalidate();
  });
  browser.document.addEventListener('freeze', hideSession);
  browser.document.addEventListener('resume', () => { if (!browser.document.hidden) void browserAuth.revalidate(); });
  browser.addEventListener('pagehide', hideSession);
  browser.addEventListener('pageshow', event => { if (event.persisted) void browserAuth.revalidate(); });
  browser.addEventListener('focus', () => { if (!browser.document.hidden) void browserAuth.revalidate(); });

  const location = new URL(browser.location.href);
  if (location.pathname === '/dashboard' && location.searchParams.get('session') === 'established') {
    location.searchParams.delete('session');
    browser.history.replaceState(browser.history.state, '', location.href);
    void browserAuth.verify({ announce: true });
  }
}

export const apiRequest = (url, options) => browserAuth.request(url, options);
export const logout = () => browserAuth.logout();
