// Browser-side helpers for Dama: asking the computer for a move (in a Web Worker)
// and saving games played on this device.
import { type AiLevel, type AiOptions, chooseAction } from '../../../shared/dama/ai';
import {
  type DamaAction,
  type DamaMoveRecord,
  type DamaRules,
  type DamaState,
  type Side,
  applyAction,
  endGame,
  initialState,
  normalizeRules,
} from '../../../shared/dama/rules';
import { type DamaOptions, normalizeDamaOptions } from '../../../shared/dama/match';

// --- The computer opponent ---

let worker: Worker | null = null;
let workerBroken = false;
let nextRequest = 1;
const waiting = new Map<number, { resolve: (action: DamaAction | null) => void; state: DamaState; options: AiOptions }>();

function getWorker(): Worker | null {
  if (worker || workerBroken || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ id: number; action: DamaAction | null }>) => {
      const request = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      request?.resolve(event.data.action);
    };
    worker.onerror = () => {
      // Fall back to thinking on the main thread for this and later requests.
      workerBroken = true;
      worker?.terminate();
      worker = null;
      for (const [id, request] of waiting) {
        waiting.delete(id);
        request.resolve(chooseAction(request.state, request.options));
      }
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

/** Asks the computer for its next action. */
export function askComputer(state: DamaState, options: { level: AiLevel; timeMs?: number }): Promise<DamaAction | null> {
  const w = getWorker();
  if (!w) return new Promise((resolve) => window.setTimeout(() => resolve(chooseAction(state, options)), 0));
  return new Promise((resolve) => {
    const id = nextRequest++;
    waiting.set(id, { resolve, state, options });
    w.postMessage({ id, state, options });
  });
}

// --- Games on this device (against the computer, or pass and play) ---

export interface LocalSetup {
  kind: 'computer' | 'local';
  rules: DamaRules;
  level: AiLevel;
  /** Against the computer: the side the person plays. */
  humanSide: Side;
  /** Move guides and the Undo button (games saved before these options existed get both). */
  options: DamaOptions;
}

export interface LocalGame {
  v: 1;
  setup: LocalSetup;
  actions: DamaAction[];
  /** The side that resigned, if any. */
  resigned: Side | null;
  startedAt: string;
}

const LOCAL_KEY = 'bingo_v2_dama_local';

export function loadLocalGame(playerId: string): LocalGame | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_KEY}:${playerId}`);
    if (!raw) return null;
    const game = JSON.parse(raw) as LocalGame;
    const rules = normalizeRules(game?.setup?.rules);
    if (game?.v !== 1 || !rules || !Array.isArray(game.actions)) return null;
    const setup: LocalSetup = { ...game.setup, rules, options: normalizeDamaOptions(game.setup.options) };
    rebuildLocalGame({ ...game, setup }); // throws if the saved moves are not legal
    return { ...game, setup };
  } catch {
    return null;
  }
}

export function saveLocalGame(playerId: string, game: LocalGame | null): void {
  try {
    if (game) localStorage.setItem(`${LOCAL_KEY}:${playerId}`, JSON.stringify(game));
    else localStorage.removeItem(`${LOCAL_KEY}:${playerId}`);
  } catch {
    // Storage unavailable: the game lasts until the page closes.
  }
}

/** Replays a saved game: the current position and the move list. */
export function rebuildLocalGame(game: LocalGame): { state: DamaState; records: DamaMoveRecord[] } {
  let state = initialState(game.setup.rules);
  const records: DamaMoveRecord[] = [];
  for (const action of game.actions) {
    const result = applyAction(state, action);
    state = result.state;
    records.push(result.record);
  }
  if (game.resigned && !state.result) {
    state = endGame(state, { winner: game.resigned === 'light' ? 'dark' : 'light', reason: 'resign' });
  }
  return { state, records };
}

export function newLocalGame(setup: LocalSetup): LocalGame {
  return { v: 1, setup, actions: [], resigned: null, startedAt: new Date().toISOString() };
}
