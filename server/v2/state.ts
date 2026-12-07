// In-memory runtime state shared by the realtime layer, hub service and engine.
// Nothing here is authoritative: the database is. This only holds who is
// connected, timer schedules and caches that can be rebuilt at any time.
import { drawSequence } from './fairness';

/** playerId -> number of open WebSocket connections. */
const connections = new Map<string, number>();
/** playerId -> when their last connection closed. */
const offlineSince = new Map<string, number>();
const STARTED_AT = Date.now();

export const presence = {
  add(playerId: string): boolean {
    const n = (connections.get(playerId) ?? 0) + 1;
    connections.set(playerId, n);
    offlineSince.delete(playerId);
    return n === 1; // came online
  },
  remove(playerId: string): boolean {
    const n = (connections.get(playerId) ?? 1) - 1;
    if (n <= 0) {
      connections.delete(playerId);
      offlineSince.set(playerId, Date.now());
      if (offlineSince.size > 50_000) offlineSince.delete(offlineSince.keys().next().value!);
      return true; // went offline
    }
    connections.set(playerId, n);
    return false;
  },
  isOnline: (playerId: string) => connections.has(playerId),
  /** When a disconnected player went offline (server start if unknown); null while connected. */
  awaySince: (playerId: string): number | null => (connections.has(playerId) ? null : (offlineSince.get(playerId) ?? STARTED_AT)),
  /** Test hook: pretend a player went offline at `at`. */
  setAwaySinceForTests: (playerId: string, at: number) => {
    connections.delete(playerId);
    offlineSince.set(playerId, at);
  },
  onlineIds: () => [...connections.keys()],
  count: () => connections.size,
};

/** hubId -> when the next number will be called. */
export const nextCalls = new Map<string, Date>();

// Draw sequences are derived from the seed; cache the most recent ones.
const sequences = new Map<string, number[]>();
const MAX_CACHED_SEQUENCES = 500;

export async function sequenceFor(hubId: string, seed: string): Promise<number[]> {
  const cached = sequences.get(hubId);
  if (cached) return cached;
  const sequence = await drawSequence(seed, hubId);
  sequences.set(hubId, sequence);
  if (sequences.size > MAX_CACHED_SEQUENCES) sequences.delete(sequences.keys().next().value!);
  return sequence;
}

export const forgetHub = (hubId: string) => {
  nextCalls.delete(hubId);
  sequences.delete(hubId);
};
