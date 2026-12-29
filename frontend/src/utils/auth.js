// All browser credentials stay in HttpOnly cookies. The API shares the SPA origin.
export const API_BASE_URL = '';
const logoutKey = 'moneymind_logout_unconfirmed';
const refreshFailureKey = 'moneymind_refresh_interrupted';
const channelName = 'moneymind-session';
const lockName = 'moneymind-session-operation';
const safeMethods = new Set(['GET', 'HEAD']);

export function createBrowserAuth({
  fetch: fetchRequest,
  storage,
  sessionStorage,
  locks,
  notify = () => {},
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
  let recovery;
  let initial;
  let logoutInFlight;
  const listeners = new Set();

  function publish(status, generationChanged = false) {
    if (snapshot === status && !generationChanged) return;
    snapshot = status;
    listeners.forEach(listener => listener());
  }

  function invalidate(status) {
    generation++;
    initial = undefined;
    publish(status, true);
  }

  function stopped() {
    return logoutPending() || snapshot === 'logout-unconfirmed' || Boolean(logoutInFlight);
  }

  function serialize(work) {
    return locks?.request ? locks.request(lockName, work) : work();
  }

  function send(input, options = {}) {
    const url = new URL(input, origin);
    if (url.origin !== origin || !/^\/api\//.test(url.pathname)) {
      throw new Error('API requests must stay on the application origin');
    }
    const headers = new Headers(options.headers);
    headers.delete('Authorization');
    if (options.body != null && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetchRequest(url.href, { ...options, headers, credentials: 'same-origin', redirect: 'error' });
  }

  async function protectedSend(url, options, entry = false, maySend = () => true) {
    const csrf = await send('/api/auth/csrf' + (entry ? '?intent=entry' : ''), {
      signal: options.signal
    });
    if (!csrf.ok) return csrf;
    const { csrfToken } = await csrf.json();
    if (!maySend()) return new Response(JSON.stringify({ error: 'Session changed. Try again.' }), { status: 409 });
    const headers = new Headers(options.headers);
    headers.set('X-CSRF-Token', csrfToken);
    return send(url, { ...options, headers });
  }

  async function needsSession(response) {
    return response.status === 401 &&
      (await response.clone().json().catch(() => null))?.code === 'SESSION_REQUIRED';
  }

  function recover() {
    if (recovery) return recovery;
    const requestedGeneration = generation;
    // Per-tab coordination alone would risk family revocation on browsers without Web Locks.
    if (!locks?.request || stopped()) return Promise.resolve(false);

    recovery = serialize(async () => {
      if (requestedGeneration !== generation || stopped()) return false;
      // A different tab may have refreshed while this one waited for the lock.
      const probe = await send('/api/profile');
      if (probe.ok) return true;
      if (!await needsSession(probe) || requestedGeneration !== generation || stopped() ||
          storageAction(storage, 'getItem', refreshFailureKey)) return false;

      // Leave a non-credential recovery barrier durable before sending. A lost response or
      // closed tab must not cause another context to replay a potentially consumed cookie.
      storageAction(storage, 'setItem', refreshFailureKey, '1');
      if (storageAction(storage, 'getItem', refreshFailureKey) !== '1') return false;
      const response = await protectedSend('/api/auth/refresh-token', { method: 'POST' }, false,
        () => requestedGeneration === generation && !stopped());
      if (!response.ok) return false;
      storageAction(storage, 'removeItem', refreshFailureKey);
      if (requestedGeneration !== generation || stopped()) return false;
      return (await send('/api/profile')).ok;
    }).catch(() => false).finally(() => { recovery = undefined; });
    return recovery;
  }

  async function request(input, options = {}) {
    const method = (options.method ?? 'GET').toUpperCase();
    const safe = safeMethods.has(method);
    const requestedGeneration = generation;
    if (stopped()) return new Response(JSON.stringify({ error: 'Sign in to continue' }), { status: 401 });
    const response = safe ? await send(input, options) : await protectedSend(input, options, false,
      () => requestedGeneration === generation && !stopped());
    if (!await needsSession(response) || requestedGeneration !== generation || options.signal?.aborted) return response;

    // A mutation is never automatically sent a second time. Recover for the next explicit action.
    const recovered = await recover();
    if (requestedGeneration !== generation || stopped()) return response;
    if (!recovered) {
      invalidate(snapshot === 'loading' ? 'unauthenticated' : 'expired');
      return response;
    }
    if (!safe || options.signal?.aborted) return response;
    const retried = await send(input, options);
    if (await needsSession(retried) && requestedGeneration === generation) invalidate('expired');
    return retried;
  }

  function verify() {
    if (initial) return initial;
    if (snapshot !== 'loading' || stopped()) return Promise.resolve();
    const requestedGeneration = generation;
    initial = request('/api/profile').then(response => {
      if (requestedGeneration !== generation || stopped()) return;
      publish(response.ok ? 'authenticated' : (response.status === 401 ? 'unauthenticated' : 'unavailable'));
    }).catch(() => {
      if (requestedGeneration === generation && !stopped()) publish('unavailable');
    });
    return initial;
  }

  function signIn(kind, data) {
    if (kind !== 'login' && kind !== 'signup') throw new Error('Invalid sign-in operation');
    if (logoutInFlight) return Promise.reject(new Error('Wait for sign-out to finish'));
    return serialize(async () => {
      const requestedGeneration = generation;
      const response = await protectedSend('/api/' + kind, { method: 'POST', body: JSON.stringify(data) }, true);
      if (response.ok && requestedGeneration === generation) {
        storageAction(storage, 'removeItem', logoutKey);
        storageAction(storage, 'removeItem', refreshFailureKey);
        invalidate('loading');
        const verificationGeneration = generation;
        // Already holding the cross-tab lock. Verify directly without entering refresh.
        const profile = await send('/api/profile').catch(() => null);
        if (generation !== verificationGeneration || stopped()) {
          throw new Error('Session changed during sign-in');
        }
        if (!profile?.ok) {
          invalidate(profile ? 'unauthenticated' : 'unavailable');
          throw new Error('The browser session could not be verified');
        }
        publish('authenticated');
        notify('session-changed');
      }
      return response;
    });
  }

  function logout() {
    if (logoutInFlight) return logoutInFlight;
    storageAction(storage, 'setItem', logoutKey, '1');
    invalidate('logout-unconfirmed');
    notify('logout-pending');
    logoutInFlight = serialize(async () => {
      const response = await protectedSend('/api/auth/logout', { method: 'POST' });
      if (!response.ok) return false;
      storageAction(storage, 'removeItem', logoutKey);
      storageAction(storage, 'removeItem', refreshFailureKey);
      invalidate('unauthenticated');
      notify('session-ended');
      return true;
    }).catch(() => false).finally(() => { logoutInFlight = undefined; });
    return logoutInFlight;
  }

  return {
    request, verify, signIn, logout,
    getSnapshot: () => snapshot,
    getGeneration: () => generation,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    receive(event) {
      if (event === 'logout-pending') invalidate('logout-unconfirmed');
      else if (event === 'session-ended') invalidate('unauthenticated');
      else if (event === 'session-changed' && !logoutPending() && !logoutInFlight) invalidate('loading');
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

const channel = browser && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(channelName) : null;
export const browserAuth = browser && createBrowserAuth({
  fetch: browser.fetch.bind(browser),
  storage: browserStorage('localStorage'),
  sessionStorage: browserStorage('sessionStorage'),
  locks: browser.navigator.locks,
  origin: browser.location.origin,
  notify: event => channel?.postMessage(event)
});
channel?.addEventListener('message', event => browserAuth.receive(event.data));
browser?.addEventListener('storage', event => {
  if (event.key === logoutKey) {
    // The shared marker is removed by either server-confirmed logout or a new explicit sign-in.
    browserAuth.receive(event.newValue === '1' ? 'logout-pending' : 'session-changed');
  }
});

export const apiRequest = (url, options) => browserAuth.request(url, options);
export const logout = () => browserAuth.logout();
