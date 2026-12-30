import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest, API_BASE_URL } from '../../utils/auth';
import { useLatestRequest } from '../../utils/useLatestRequest';

export const questionLimit = 1200;
const suggestions = [
  'How much did I spend this month?',
  'Where did most of my money go?',
  "Compare this month's food spending with last month",
  'How much money do I have across my accounts?',
  'Which budgets am I close to exceeding?',
  'What recurring bills are coming up?'
];

const welcome = 'Ask about your recorded spending, accounts, budgets or recurring bills. I’ll show the financial evidence behind each answer.';
const historyLimit = 24;
const message = (role, content, result) => ({
  id: globalThis.crypto?.randomUUID?.() ?? `${role}-${Date.now()}-${Math.random()}`, role, content, ...(result && { result })
});

export function useFinanceChat({ onUnauthorized } = {}) {
  const [messages, setMessages] = useState(() => [message('assistant', welcome)]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [failed, setFailed] = useState(null);
  const [retryAfter, setRetryAfter] = useState(0);
  const sending = useRef(false);
  const prior = useRef(null);
  const { start, cancel } = useLatestRequest();

  useEffect(() => {
    if (!retryAfter) return;
    const timer = setTimeout(() => setRetryAfter(0), retryAfter * 1000);
    return () => clearTimeout(timer);
  }, [retryAfter]);

  const append = item => setMessages(current => [...current, item].slice(-historyLimit));
  const sendMessage = useCallback(async (raw, retry = false) => {
    const question = String(raw ?? '').trim();
    if (!question || question.length > questionLimit || sending.current || retryAfter) return false;
    const { signal, isCurrent } = start();
    const previousQuestion = retry ? failed?.previousQuestion : prior.current;
    sending.current = true;
    setErrorMessage('');
    setFailed(null);
    setIsLoading(true);
    if (!retry) append(message('user', question));

    try {
      const response = await apiRequest(API_BASE_URL + '/api/ai/copilot', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, ...(previousQuestion && { previousQuestion }) })
      });
      const data = await response.json();
      if (!isCurrent()) return false;
      if (response.status === 401) {
        onUnauthorized?.();
        return false;
      }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'));
        if (Number.isInteger(seconds) && seconds > 0 && seconds <= 60) setRetryAfter(seconds);
      }
      if (!response.ok) throw new Error(data?.error || 'The Copilot is temporarily unavailable.');
      if (data?.version !== '1' || typeof data.answer !== 'string' || !Array.isArray(data.facts)) {
        throw new Error('The Copilot returned an unreadable response.');
      }
      prior.current = question;
      append(message('assistant', data.answer, data));
      return true;
    } catch (error) {
      if (!isCurrent() || error.name === 'AbortError') return false;
      setErrorMessage(error.message || 'The Copilot is temporarily unavailable.');
      setFailed({ question, previousQuestion });
      return false;
    } finally {
      if (isCurrent()) {
        sending.current = false;
        setIsLoading(false);
      }
    }
  }, [failed, onUnauthorized, retryAfter, start]);

  const cancelRequest = useCallback(() => {
    cancel();
    sending.current = false;
    setIsLoading(false);
  }, [cancel]);

  const clearConversation = useCallback(() => {
    cancelRequest();
    prior.current = null;
    setMessages([message('assistant', welcome)]);
    setErrorMessage('');
    setFailed(null);
  }, [cancelRequest]);

  return {
    errorMessage, isLoading, messages, sendMessage, clearConversation, cancelRequest, suggestions,
    retry: failed ? () => sendMessage(failed.question, true) : null,
    admissionPaused: Boolean(retryAfter),
    showSuggestions: !messages.some(item => item.role === 'user') && !isLoading
  };
}
