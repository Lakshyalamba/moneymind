import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../../utils/auth';
import { useLatestRequest } from '../../utils/useLatestRequest';

export const utcToday = () => new Date().toISOString().slice(0, 10);
export const accountTypes = {
  CHECKING: 'Checking', SAVINGS: 'Savings', CASH: 'Cash', DIGITAL_WALLET: 'Digital wallet', OTHER: 'Other asset'
};

async function jsonRequest(path, options) {
  const response = await apiRequest(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Unable to complete the request');
  return data;
}

export function useLedgerRead(path, revision) {
  const [result, setResult] = useState(null);
  const { start, cancel } = useLatestRequest();
  useEffect(() => {
    if (!path) return;
    const { signal, isCurrent } = start();
    jsonRequest(path, { signal }).then(data => {
      if (isCurrent()) setResult({ path, revision, data });
    }).catch(error => {
      if (isCurrent()) setResult({ path, revision, error: error.message });
    });
    return cancel;
  }, [path, revision, start, cancel]);
  return result && result.path === path && result.revision === revision ? result : {};
}

export function useAccountChoices(enabled = true, revision = 0) {
  const [result, setResult] = useState(null);
  const { start, cancel } = useLatestRequest();
  useEffect(() => {
    if (!enabled) return;
    const { signal, isCurrent } = start();
    async function load() {
      const accounts = [];
      for (let page = 1; isCurrent(); page++) {
        const batch = await jsonRequest('/api/accounts?limit=100&page=' + page, { signal });
        accounts.push(...(batch.items ?? []).filter(account => !account.archived));
        if (!batch.hasMore) break;
      }
      if (isCurrent()) setResult({ revision, accounts });
    }
    void load().catch(error => { if (isCurrent()) setResult({ revision, error: error.message }); });
    return cancel;
  }, [enabled, revision, start, cancel]);
  return enabled && result?.revision === revision ? result : {};
}

export function useLedgerAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const inflight = useRef(false);
  const previous = useRef(null);
  const { start } = useLatestRequest();

  async function submit(path, payload, completed, method = 'POST', stableKey) {
    if (inflight.current) return;
    inflight.current = true;
    const body = JSON.stringify(payload);
    const fingerprint = method + path + body;
    if (previous.current?.fingerprint !== fingerprint) {
      previous.current = { fingerprint, key: stableKey ?? crypto.randomUUID() };
    }
    const requestKey = previous.current.key;
    const { signal, isCurrent } = start();
    setPending(true);
    setError('');
    try {
      const result = await jsonRequest(path, { method, body, headers: { 'Idempotency-Key': requestKey }, signal });
      if (isCurrent()) {
        previous.current = null;
        completed(result);
      }
    } catch (err) {
      if (isCurrent()) setError(err.message);
    } finally {
      inflight.current = false;
      if (isCurrent()) setPending(false);
    }
  }
  return { submit, pending, error, clearError: () => setError('') };
}
