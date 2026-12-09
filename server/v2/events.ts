// In-process event bus. Services emit after their DB transaction commits; the
// realtime layer turns events into WebSocket pushes. Without a realtime layer
// (tests, serverless) events are simply dropped.
import { EventEmitter } from 'events';
import type { NotificationKind } from '../../v2/shared/types';

export interface V2Events {
  /** A hub's state changed (members get a fresh snapshot). */
  hub: [hubId: string];
  /** The open hub list changed. */
  lobby: [];
  /** A number was called. */
  call: [hubId: string, number: number, index: number, nextCallAt: string | null];
  /** A player's balances changed. */
  wallet: [playerId: string];
  /** A player's pending invites/requests changed. */
  invites: [playerId: string];
  /** Something to tell a player. */
  notify: [playerId: string, kind: NotificationKind, params: Record<string, string | number>, extra?: { hubId?: string; requestId?: string; matchId?: string; tableId?: string }];
  /** A player left a hub (or it closed) and should drop it from view. */
  hubLeft: [playerId: string, hubId: string];
  /** A player's profile changed (email verified, suspended...). */
  profile: [playerId: string];
  /** Sessions of a player must close. */
  endSessions: [playerId: string, reason: 'logout' | 'suspended' | 'revoked' | 'version_switched'];
  /** Economy configuration changed. */
  config: [];
  /** A hub moved to running: the engine schedules its calls. */
  hubStarted: [hubId: string];
  /** A hub finished or was cancelled: the engine drops its timers. */
  hubClosed: [hubId: string];
  /** A Dama match changed (its players get a fresh view). */
  dama: [matchId: string];
  /** The list of open Dama matches changed. */
  damaLobby: [];
  /** A player's incoming Dama challenges changed. */
  damaChallenges: [playerId: string];
  /** A Karta table changed (its players get a fresh view). */
  karta: [tableId: string];
  /** The list of open Karta tables changed. */
  kartaLobby: [];
  /** A player's Karta invitations changed. */
  kartaInvites: [playerId: string];
  /** A player at a Karta table sent a quick reaction (shown to everyone seated there). */
  kartaReact: [tableId: string, seat: number, reaction: string];
}

class TypedBus extends EventEmitter {
  override emit<K extends keyof V2Events>(event: K, ...args: V2Events[K]): boolean {
    return super.emit(event, ...args);
  }
  override on<K extends keyof V2Events>(event: K, listener: (...args: V2Events[K]) => void): this {
    return super.on(event, listener as (...args: any[]) => void);
  }
}

export const events = new TypedBus();
events.setMaxListeners(50);
