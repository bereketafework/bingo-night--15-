// "My cards", shared by the My cards page and every card picker, so a card
// saved in one place shows up everywhere without a reload.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { SavedCard } from '../../../shared/types';
import { playerApi } from '../../api';

interface State {
  cards: SavedCard[] | null;
  loading: boolean;
  error: unknown;
  /** Set when the server may have changed the list (e.g. a card saved while joining). */
  stale: boolean;
}

let state: State = { cards: null, loading: false, error: null, stale: true };
const listeners = new Set<() => void>();
let inFlight: Promise<void> | null = null;

const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};

export const savedCardsStore = {
  load(force = false): Promise<void> {
    if (inFlight) return inFlight;
    if (!force && !state.stale && state.cards) return Promise.resolve();
    set({ loading: true, error: null });
    inFlight = playerApi
      .cards()
      .then((cards) => set({ cards, loading: false, stale: false }))
      // Not stale any more: a failed load waits for a manual retry instead of looping.
      .catch((error) => set({ loading: false, error, stale: false }))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
  /** Mark the list out of date; the next screen that needs it reloads. */
  invalidate() {
    set({ stale: true });
  },
  upsert(card: SavedCard) {
    const cards = state.cards ?? [];
    const exists = cards.some((c) => c.id === card.id);
    set({ cards: exists ? cards.map((c) => (c.id === card.id ? card : c)) : [card, ...cards] });
  },
  remove(id: string) {
    set({ cards: (state.cards ?? []).filter((c) => c.id !== id) });
  },
  /** Forget everything (sign-out). */
  reset() {
    state = { cards: null, loading: false, error: null, stale: true };
    listeners.forEach((listener) => listener());
  },
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => state;

/** The saved cards, loading them on first use (and again when marked stale). */
export function useSavedCards() {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    if (current.stale && !current.loading) savedCardsStore.load();
  }, [current.stale, current.loading]);
  const reload = useCallback(() => savedCardsStore.load(true), []);
  return { cards: current.cards, loading: current.loading && !current.cards, error: current.cards ? null : current.error, reload };
}
