// Karta games against the computer, played and saved on this device. The whole
// game state is kept (it holds the shuffled stock, so it cannot be replayed from
// the moves); the person always sits at seat 0.
import type { KartaAiLevel } from '../../../shared/karta/ai';
import { KARTA_AI_LEVELS } from '../../../shared/karta/ai';
import { type KartaRules, type KartaState, SEAT_LIMITS, newMatch, normalizeRules } from '../../../shared/karta/rules';

export interface LocalKarta {
  v: 1;
  rules: KartaRules;
  level: KartaAiLevel;
  /** Seat names; seat 0 is the person. */
  names: string[];
  state: KartaState;
  startedAt: string;
}

const KEY = 'bingo_v2_karta_local';
/** Names for the computer players (seats 1-4). */
export const BOT_NAMES = ['Abebe', 'Almaz', 'Dawit', 'Hiwot'];

export function newLocalKarta(rules: KartaRules, players: number, level: KartaAiLevel, myName: string): LocalKarta {
  const dealer = Math.floor(Math.random() * players);
  return {
    v: 1,
    rules,
    level,
    names: [myName, ...BOT_NAMES.slice(0, players - 1)],
    state: newMatch(rules, players, Math.random, dealer),
    startedAt: new Date().toISOString(),
  };
}

export function loadLocalKarta(playerId: string): LocalKarta | null {
  try {
    const raw = localStorage.getItem(`${KEY}:${playerId}`);
    if (!raw) return null;
    const game = JSON.parse(raw) as LocalKarta;
    const rules = normalizeRules(game?.rules);
    const state = game?.state;
    const players = state?.seats?.length ?? 0;
    const ok =
      game?.v === 1 &&
      !!rules &&
      KARTA_AI_LEVELS.includes(game.level) &&
      Array.isArray(game.names) &&
      game.names.length === players &&
      players >= SEAT_LIMITS[rules.mode].min &&
      players <= SEAT_LIMITS[rules.mode].max &&
      Array.isArray(state.stock) &&
      Array.isArray(state.discard) &&
      Array.isArray(state.melds) &&
      Array.isArray(state.log) &&
      state.seats.every((seat) => Array.isArray(seat.hand));
    return ok ? { ...game, rules: rules!, state: { ...state, rules: rules! } } : null;
  } catch {
    return null;
  }
}

export function saveLocalKarta(playerId: string, game: LocalKarta | null): void {
  try {
    if (game) localStorage.setItem(`${KEY}:${playerId}`, JSON.stringify(game));
    else localStorage.removeItem(`${KEY}:${playerId}`);
  } catch {
    // Storage unavailable: the game lasts until the page closes.
  }
}
