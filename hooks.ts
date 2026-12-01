import { useCallback, useRef, useState } from 'react';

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
