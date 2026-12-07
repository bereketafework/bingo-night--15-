import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * State plus a ref that always holds the latest value. Event handlers registered
 * once (PeerJS callbacks, intervals) read `ref.current`, so they never act on a
 * stale snapshot. The setter updates both immediately and returns the new value.
 */
export function useRefState<T>(initial: T) {
  const [state, setState] = useState<T>(initial);
  const ref = useRef<T>(initial);
  const set = useCallback((value: T | ((previous: T) => T)): T => {
    const next = typeof value === 'function' ? (value as (previous: T) => T)(ref.current) : value;
    ref.current = next;
    setState(next);
    return next;
  }, []);
  return [state, ref, set] as const;
}

/** useState backed by localStorage (falls back to memory when storage is unavailable). */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored === null ? initial : (JSON.parse(stored) as T);
    } catch {
      return initial;
    }
  });
  const update = useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // ignore
      }
    },
    [key],
  );
  return [value, update] as const;
}

/**
 * useState kept in sessionStorage: it survives a reload of this tab (an accidental
 * refresh) but not closing it. Falls back to memory when storage is unavailable.
 */
export function useSessionState<T>(key: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = sessionStorage.getItem(key);
      if (stored !== null) return JSON.parse(stored) as T;
    } catch {
      // fall through to the initial value
    }
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  const keyRef = useRef(key);
  keyRef.current = key;
  const update = useCallback((next: T | ((previous: T) => T)) => {
    setValue((previous) => {
      const resolved = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
      try {
        sessionStorage.setItem(keyRef.current, JSON.stringify(resolved));
      } catch {
        // ignore
      }
      return resolved;
    });
  }, []);
  return [value, update] as const;
}

/**
 * While `active`, reloading or closing the tab (F5, Ctrl+R, the browser's reload
 * button, a swipe back out of the site) first asks "Leave site?". Browsers show
 * their own wording; a page cannot change it.
 */
export function useLeaveGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers need returnValue set to show the prompt.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [active]);
}
