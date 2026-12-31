import { useCallback, useEffect, useRef } from 'react';
import { browserAuth } from './auth';

// A signal cancels transport work. Identity also guards work that already resolved or ignores abort.
export function useLatestRequest() {
  const active = useRef(null);
  const cancel = useCallback(() => {
    const previous = active.current;
    active.current = null;
    previous?.controller.abort();
  }, []);

  const start = useCallback(() => {
    cancel();
    const request = { controller: new AbortController(), generation: browserAuth.getGeneration() };
    active.current = request;
    return {
      signal: request.controller.signal,
      isCurrent: () => active.current === request && browserAuth.getGeneration() === request.generation
    };
  }, [cancel]);

  useEffect(() => {
    const unsubscribe = browserAuth.subscribe(() => {
      if (active.current && active.current.generation !== browserAuth.getGeneration()) cancel();
    });
    return () => {
      unsubscribe();
      cancel();
    };
  }, [cancel]);

  return { start, cancel };
}
