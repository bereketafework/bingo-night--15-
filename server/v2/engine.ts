// The game engine calls numbers for running hubs, detects winners and settles
// pots. The database is the source of truth: each call is one transaction that
// increments `calls_made` under the hub's row lock, so a restart simply resumes
// from the stored count (the draw order is derived from the stored seed).
//
// Winners are detected by the server after every call: every seat whose card
// completes the hub's pattern on that number wins, and they split the prize.
import type { BingoCard } from '../../types';
import { WinningPattern } from '../../types';
import { checkWin, marksFromCalls } from '../../services/gameLogic';
import { splitPot } from '../../v2/shared/config';
import { num, pool, withTransaction } from './db';
import { getAccountBalance, Accounts } from './ledger';
import { settlePot } from './wallet';
import { cancelHub, sweep } from './hubs';
import { events } from './events';
import { forgetHub, nextCalls, sequenceFor } from './state';

const timers = new Map<string, NodeJS.Timeout>();
const failures = new Map<string, number>();
const MAX_TICK_FAILURES = 5;
let sweeper: NodeJS.Timeout | null = null;
let started = false;

function schedule(hubId: string, at: Date): void {
  clearTimeout(timers.get(hubId));
  nextCalls.set(hubId, at);
  const delay = Math.max(0, at.getTime() - Date.now());
  timers.set(
    hubId,
    setTimeout(() => {
      timers.delete(hubId);
      tick(hubId).catch((err) => console.error(`[v2] Engine tick failed for hub ${hubId}:`, err));
    }, delay),
  );
}

function stop(hubId: string): void {
  clearTimeout(timers.get(hubId));
  timers.delete(hubId);
  failures.delete(hubId);
  forgetHub(hubId);
}

interface TickResult {
  number: number;
  index: number;
  finished: boolean;
  next: Date | null;
  winners: { playerId: string; payout: number }[];
  losers: string[];
  hubName: string;
}

/** Calls the next number for a running hub (one DB transaction). */
async function tick(hubId: string): Promise<void> {
  let result: TickResult | null;
  try {
    result = await withTransaction(async (tx) => {
      const { rows } = await tx.query('SELECT * FROM v2_hubs WHERE id = $1 FOR UPDATE', [hubId]);
      const hub = rows[0];
      if (!hub || hub.status !== 'running') return null;
      const startsAt = hub.starts_at ? new Date(hub.starts_at).getTime() : 0;
      if (startsAt - Date.now() > 50) {
        // Woke early (e.g. after a restart during the countdown).
        return { early: new Date(startsAt) } as any;
      }

      const sequence = await sequenceFor(hub.id, hub.seed);
      const index = hub.calls_made; // 0-based index of the number being called
      if (index >= sequence.length) throw new Error('All numbers were called without a winner');
      const number = sequence[index];
      const called = sequence.slice(0, index + 1);

      const { rows: entries } = await tx.query(
        "SELECT id, player_id, card FROM v2_hub_entries WHERE hub_id = $1 AND status = 'active' ORDER BY joined_at",
        [hubId],
      );
      const pattern = hub.pattern as WinningPattern;
      const winners: { entryId: string; playerId: string; cells: [number, number][] }[] = [];
      for (const entry of entries) {
        const { win, winningCells } = checkWin(marksFromCalls(entry.card as BingoCard, called), pattern);
        if (win) winners.push({ entryId: entry.id, playerId: entry.player_id, cells: winningCells });
      }

      if (winners.length === 0) {
        await tx.query('UPDATE v2_hubs SET calls_made = $2 WHERE id = $1', [hubId, index + 1]);
        const next = new Date(Math.max(Date.now(), startsAt) + hub.call_interval_ms);
        return { number, index, finished: false, next, winners: [], losers: [], hubName: hub.name };
      }

      // Settle: the pot is exactly what escrow holds for the live seats.
      const pot = await getAccountBalance(tx, Accounts.escrow(hubId).code);
      const expected = num(hub.stake) * entries.length;
      if (pot !== expected) throw new Error(`Escrow for hub ${hubId} holds ${pot}, expected ${expected}`);
      const split = splitPot(pot, hub.fee_bps, winners.length);
      const payouts = winners.map((w) => ({ playerId: w.playerId, amount: split.prizeEach }));
      await settlePot(tx, hubId, pot, payouts, split.toVault);

      for (const w of winners) {
        await tx.query('UPDATE v2_hub_entries SET is_winner = true, payout = $2, winning_cells = $3::jsonb WHERE id = $1', [
          w.entryId,
          split.prizeEach,
          JSON.stringify(w.cells),
        ]);
      }
      await tx.query("UPDATE v2_hub_entries SET status = 'completed' WHERE hub_id = $1 AND status = 'active'", [hubId]);
      await tx.query(
        `UPDATE v2_hubs SET status = 'finished', calls_made = $2, finished_at = now(), pot = $3, fee = $4,
           prize_each = $5, winning_number = $6 WHERE id = $1`,
        [hubId, index + 1, pot, split.toVault, split.prizeEach, number],
      );
      const winnerIds = new Set(winners.map((w) => w.playerId));
      return {
        number,
        index,
        finished: true,
        next: null,
        winners: payouts.map((p) => ({ playerId: p.playerId, payout: p.amount })),
        losers: entries.map((e) => e.player_id as string).filter((id) => !winnerIds.has(id)),
        hubName: hub.name,
      };
    });
  } catch (err) {
    const count = (failures.get(hubId) ?? 0) + 1;
    failures.set(hubId, count);
    console.error(`[v2] Could not call a number for hub ${hubId} (attempt ${count}):`, (err as Error).message);
    if (count >= MAX_TICK_FAILURES) {
      // Something is persistently wrong: refund everyone rather than leaving stakes stuck.
      stop(hubId);
      await cancelHub(hubId, 'engine_error', null).catch((cancelErr) =>
        console.error(`[v2] Could not cancel failing hub ${hubId}:`, cancelErr.message),
      );
    } else {
      schedule(hubId, new Date(Date.now() + 2000 * count));
    }
    return;
  }
  failures.delete(hubId);

  if (!result) {
    stop(hubId);
    return;
  }
  if ((result as any).early) {
    schedule(hubId, (result as any).early);
    return;
  }

  if (result.finished) {
    stop(hubId);
    events.emit('call', hubId, result.number, result.index, null);
    events.emit('hub', hubId);
    events.emit('lobby');
    for (const winner of result.winners) {
      events.emit('wallet', winner.playerId);
      events.emit('notify', winner.playerId, 'game_won', { hub: result.hubName, amount: winner.payout }, { hubId });
    }
    for (const loser of result.losers) {
      events.emit('notify', loser, 'game_lost', { hub: result.hubName, winners: result.winners.length }, { hubId });
    }
    return;
  }
  schedule(hubId, result.next!);
  events.emit('call', hubId, result.number, result.index, result.next!.toISOString());
}

/** Starts timers for hubs that are running (also after a restart) and the housekeeping sweeper. */
export async function startEngine(): Promise<void> {
  if (started) return;
  started = true;
  events.on('hubStarted', (hubId) => {
    pool()
      .query("SELECT starts_at FROM v2_hubs WHERE id = $1 AND status = 'running'", [hubId])
      .then(({ rows }) => rows[0] && schedule(hubId, new Date(rows[0].starts_at)))
      .catch((err) => console.error(`[v2] Could not schedule hub ${hubId}:`, err.message));
  });
  events.on('hubClosed', (hubId) => stop(hubId));

  const { rows } = await pool().query(
    "SELECT id, starts_at, calls_made, call_interval_ms FROM v2_hubs WHERE status = 'running'",
  );
  for (const hub of rows) {
    const startsAt = new Date(hub.starts_at).getTime();
    // Resume a little after now so reconnecting players do not miss the next call.
    const at = hub.calls_made === 0 ? Math.max(startsAt, Date.now() + 1000) : Date.now() + Math.min(hub.call_interval_ms, 3000);
    schedule(hub.id, new Date(at));
  }
  if (rows.length) console.log(`[v2] Resumed ${rows.length} running game(s).`);

  sweeper = setInterval(() => {
    sweep().catch((err) => console.error('[v2] Sweep failed:', err.message));
  }, 15_000);
  sweeper.unref();
}

/** Stops all timers (tests, shutdown). Running games resume on the next start. */
export function stopEngine(): void {
  for (const hubId of [...timers.keys()]) stop(hubId);
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
  started = false;
  events.removeAllListeners('hubStarted');
  events.removeAllListeners('hubClosed');
}

/** Test hook: run the next call now instead of waiting for the timer. */
export async function callNowForTests(hubId: string): Promise<void> {
  clearTimeout(timers.get(hubId));
  timers.delete(hubId);
  await tick(hubId);
}
