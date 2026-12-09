// Live state for a signed-in player: one WebSocket that pushes the lobby, who is
// online, the player's hub, number calls, wallet balance and notifications.
// Reconnects with backoff; every (re)connect starts with a full "hello" snapshot.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { PublicEconomyConfig } from '../shared/config';
import type { DamaMatchView, DamaSnapshot } from '../shared/dama/match';
import type { KartaSnapshot, KartaTableView } from '../shared/karta/table';
import type {
  HubDetail,
  HubJoinRequest,
  HubSummary,
  OnlinePlayer,
  PlayerNotification,
  PlayerProfile,
  ServerMessage,
  WalletBalances,
} from '../shared/types';
import { getConnectivity, reportServerFailure, reportServerOk, subscribeConnectivity } from '../../components/connectivity';

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting';
export type SessionEndReason = 'logout' | 'suspended' | 'revoked' | 'version_switched';

export interface V2State {
  status: ConnectionStatus;
  /** True once the first snapshot arrived. */
  ready: boolean;
  player: PlayerProfile | null;
  wallet: WalletBalances | null;
  online: OnlinePlayer[];
  hubs: HubSummary[];
  /** The hub the player is in, or the finished hub they have not dismissed yet. */
  currentHub: HubDetail | null;
  invites: HubJoinRequest[];
  notifications: PlayerNotification[];
  config: PublicEconomyConfig | null;
  /** Dama: my match (live, or finished until dismissed), open matches and challenges to me. */
  dama: DamaSnapshot;
  /** Karta: my table (live, or finished until dismissed), open tables and invitations to me. */
  karta: KartaSnapshot;
  /** Quick reactions sent at Karta tables, newest last (a few are kept). */
  kartaReactions: KartaReactionEvent[];
}

export interface KartaReactionEvent {
  /** Counts up with every reaction received. */
  id: number;
  tableId: string;
  seat: number;
  reaction: string;
}
let reactionId = 0;

type Action =
  | { type: 'status'; status: ConnectionStatus }
  | { type: 'message'; message: ServerMessage }
  | { type: 'setHub'; hub: HubDetail | null }
  | { type: 'dismissHub' }
  | { type: 'setWallet'; wallet: WalletBalances }
  | { type: 'setPlayer'; player: PlayerProfile }
  | { type: 'dropNotification'; id: string }
  | { type: 'setDamaMatch'; match: DamaMatchView | null }
  | { type: 'dismissDama' }
  | { type: 'setKartaTable'; table: KartaTableView | null }
  | { type: 'dismissKarta' };

const initialState: V2State = {
  status: 'connecting',
  ready: false,
  player: null,
  wallet: null,
  online: [],
  hubs: [],
  currentHub: null,
  invites: [],
  notifications: [],
  config: null,
  dama: { current: null, open: [], challenges: [] },
  karta: { current: null, open: [], invites: [] },
  kartaReactions: [],
};

// Hubs the player closed after they ended; later pushes for them are ignored.
const dismissed = new Set<string>();
// The same for Dama matches.
const dismissedDama = new Set<string>();

// The same for Karta tables.
const dismissedKarta = new Set<string>();

const isLive = (match: { status: string }) => match.status === 'waiting' || match.status === 'active';
const STATUS_ORDER: Record<string, number> = { waiting: 0, active: 1, finished: 2, cancelled: 2 };

/** Which table a pushed view should leave on screen. */
function nextKartaCurrent(current: KartaTableView | null, incoming: KartaTableView, me: string | undefined): KartaTableView | null {
  if (dismissedKarta.has(incoming.id)) return current;
  if (current?.id === incoming.id) {
    // Never step back to an older version of the same table.
    const before = STATUS_ORDER[incoming.status] < STATUS_ORDER[current.status];
    const sameStatus = incoming.status === current.status;
    const olderGame = sameStatus && (incoming.game?.seq ?? -1) < (current.game?.seq ?? -1);
    return before || olderGame ? current : incoming;
  }
  // A new table I sit at (opened, joined, play again) replaces a finished one.
  const seated = !!me && incoming.players.some((p) => p.playerId === me && !p.left);
  if (seated && isLive(incoming) && (!current || !isLive(current))) return incoming;
  return current;
}

/** Which match a pushed view should leave on screen. */
function nextDamaCurrent(current: DamaMatchView | null, incoming: DamaMatchView): DamaMatchView | null {
  if (dismissedDama.has(incoming.id)) return current;
  if (current?.id === incoming.id) {
    // Never step back to an older version of the same match. The move list only
    // shrinks when a move is taken back, and every take-back raises the counter.
    const older =
      incoming.takeBacks < current.takeBacks || (incoming.takeBacks === current.takeBacks && incoming.moves.length < current.moves.length);
    if (older && incoming.status === current.status) return current;
    return incoming;
  }
  // A new match I sit in (joined, accepted, rematch) replaces a finished one.
  if (incoming.me && isLive(incoming) && (!current || !isLive(current))) return incoming;
  return current;
}

function reducer(state: V2State, action: Action): V2State {
  switch (action.type) {
    case 'status':
      return { ...state, status: action.status };
    case 'setHub':
      if (action.hub) dismissed.delete(action.hub.id);
      return { ...state, currentHub: action.hub };
    case 'dismissHub':
      if (state.currentHub) dismissed.add(state.currentHub.id);
      return { ...state, currentHub: null };
    case 'setWallet':
      return { ...state, wallet: action.wallet };
    case 'setPlayer':
      return { ...state, player: action.player };
    case 'dropNotification':
      return { ...state, notifications: state.notifications.filter((n) => n.id !== action.id) };
    case 'setDamaMatch':
      if (action.match) dismissedDama.delete(action.match.id);
      return {
        ...state,
        dama: { ...state.dama, current: action.match ? (nextDamaCurrent(state.dama.current, action.match) ?? action.match) : null },
      };
    case 'dismissDama':
      if (state.dama.current) dismissedDama.add(state.dama.current.id);
      return { ...state, dama: { ...state.dama, current: null } };
    case 'setKartaTable':
      if (action.table) dismissedKarta.delete(action.table.id);
      return {
        ...state,
        karta: {
          ...state.karta,
          current: action.table ? (nextKartaCurrent(state.karta.current, action.table, state.player?.id) ?? action.table) : null,
        },
      };
    case 'dismissKarta':
      if (state.karta.current) dismissedKarta.add(state.karta.current.id);
      return { ...state, karta: { ...state.karta, current: null } };
    case 'message':
      return applyMessage(state, action.message);
  }
}

function applyMessage(state: V2State, message: ServerMessage): V2State {
  switch (message.type) {
    case 'hello': {
      // Keep showing a finished hub's results across a reconnect.
      const keepFinished =
        !message.currentHub && state.currentHub && (state.currentHub.status === 'finished' || state.currentHub.status === 'cancelled');
      return {
        ...state,
        ready: true,
        status: 'open',
        player: message.player,
        wallet: message.wallet,
        online: message.online,
        hubs: message.hubs,
        currentHub: message.currentHub ?? (keepFinished ? state.currentHub : null),
        invites: message.invites,
        config: message.config,
        dama: {
          ...message.dama,
          // Keep showing a finished match's result across a reconnect.
          current:
            message.dama.current ??
            (state.dama.current && !isLive(state.dama.current) && !dismissedDama.has(state.dama.current.id) ? state.dama.current : null),
        },
        karta: {
          ...message.karta,
          // Keep showing a finished table's result across a reconnect.
          current:
            message.karta.current ??
            (state.karta.current && !isLive(state.karta.current) && !dismissedKarta.has(state.karta.current.id) ? state.karta.current : null),
        },
      };
    }
    case 'online':
      return { ...state, online: message.players };
    case 'hubs':
      return { ...state, hubs: message.hubs };
    case 'hub': {
      const hub = message.hub;
      if (dismissed.has(hub.id)) return state;
      const isCurrent = state.currentHub?.id === hub.id;
      const seated = hub.me?.status === 'active';
      if (!isCurrent && !seated) return state;
      return { ...state, currentHub: hub };
    }
    case 'call': {
      const hub = state.currentHub;
      if (!hub || hub.id !== message.hubId) return state;
      if (hub.called[message.index] === message.number) return { ...state, currentHub: { ...hub, nextCallAt: message.nextCallAt } };
      const called = hub.called.slice(0, message.index);
      called[message.index] = message.number;
      return { ...state, currentHub: { ...hub, called, nextCallAt: message.nextCallAt } };
    }
    case 'hub_left':
      return state.currentHub?.id === message.hubId ? { ...state, currentHub: null } : state;
    case 'wallet':
      return { ...state, wallet: message.wallet };
    case 'invites':
      return { ...state, invites: message.invites };
    case 'notify':
      return { ...state, notifications: [message.notification, ...state.notifications].slice(0, 30) };
    case 'config':
      return { ...state, config: message.config };
    case 'profile':
      return { ...state, player: message.player };
    case 'dama': {
      const current = nextDamaCurrent(state.dama.current, message.match);
      return current === state.dama.current ? state : { ...state, dama: { ...state.dama, current } };
    }
    case 'dama_open':
      return { ...state, dama: { ...state.dama, open: message.matches } };
    case 'dama_challenges':
      return { ...state, dama: { ...state.dama, challenges: message.challenges } };
    case 'karta': {
      const current = nextKartaCurrent(state.karta.current, message.table, state.player?.id);
      return current === state.karta.current ? state : { ...state, karta: { ...state.karta, current } };
    }
    case 'karta_open':
      return { ...state, karta: { ...state.karta, open: message.tables } };
    case 'karta_invites':
      return { ...state, karta: { ...state.karta, invites: message.invites } };
    case 'karta_react': {
      const event: KartaReactionEvent = { id: ++reactionId, tableId: message.tableId, seat: message.seat, reaction: message.reaction };
      return { ...state, kartaReactions: [...state.kartaReactions, event].slice(-12) };
    }
    default:
      return state;
  }
}

interface V2ContextValue extends V2State {
  /** Show a hub returned by a REST call right away (the push follows). */
  setCurrentHub: (hub: HubDetail | null) => void;
  /** Close a finished/cancelled hub's results and go back to the lobby. */
  dismissHub: () => void;
  setWallet: (wallet: WalletBalances) => void;
  setPlayer: (player: PlayerProfile) => void;
  dropNotification: (id: string) => void;
  /** Show a Dama match returned by a REST call right away (the push follows). */
  setDamaMatch: (match: DamaMatchView | null) => void;
  /** Close a finished Dama match and go back to the Dama lobby. */
  dismissDama: () => void;
  /** Show a Karta table returned by a REST call right away (the push follows); null after leaving. */
  setKartaTable: (table: KartaTableView | null) => void;
  /** Close a finished Karta table and go back to the Karta lobby. */
  dismissKarta: () => void;
  /** Milliseconds to add to Date.now() to match the server clock (for countdowns). */
  clockOffset: number;
}

const V2Context = createContext<V2ContextValue | null>(null);

const RECONNECT_DELAYS = [500, 1000, 2000, 4000, 8000, 15000];

export const V2RealtimeProvider: React.FC<{
  token: string;
  onSessionEnded: (reason: SessionEndReason) => void;
  children: React.ReactNode;
}> = ({ token, onSessionEnded, children }) => {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [clockOffset, setClockOffset] = useState(0);
  const endedRef = useRef(onSessionEnded);
  endedRef.current = onSessionEnded;

  useEffect(() => {
    let socket: WebSocket | null = null;
    let attempt = 0;
    let closedByUs = false;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;

    const connect = () => {
      dispatch({ type: 'status', status: attempt === 0 ? 'connecting' : 'reconnecting' });
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${protocol}://${window.location.host}/api/v2/ws`);
      socket.onopen = () => {
        socket?.send(JSON.stringify({ type: 'auth', token }));
        pingTimer = window.setInterval(() => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ type: 'ping' })), 25_000);
      };
      socket.onmessage = (event) => {
        let message: ServerMessage;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message.type === 'session_ended') {
          closedByUs = true;
          endedRef.current(message.reason);
          return;
        }
        if (message.type === 'hello') {
          attempt = 0;
          reportServerOk();
        }
        dispatch({ type: 'message', message });
      };
      socket.onclose = (event) => {
        window.clearInterval(pingTimer);
        if (closedByUs) return;
        if (event.code === 4001 || event.code === 4002) {
          endedRef.current(event.code === 4002 ? 'version_switched' : 'revoked');
          return;
        }
        const delay = RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)];
        attempt++;
        dispatch({ type: 'status', status: 'reconnecting' });
        // Lost the line: let the connection banner find out whether the server is down.
        reportServerFailure();
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();
    // Reconnect immediately when the device comes back online or the tab wakes up.
    const wake = () => {
      if (socket && socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING && !closedByUs) {
        window.clearTimeout(reconnectTimer);
        attempt = 0;
        connect();
      }
    };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    // ...and as soon as a health check finds the server back, without waiting out the backoff.
    let wasReachable = true;
    const stopWatching = subscribeConnectivity(() => {
      const { online, server } = getConnectivity();
      const reachable = online && server === 'up';
      if (reachable && !wasReachable) wake();
      wasReachable = reachable;
    });

    // Estimate the server clock once, from the Date header (countdowns use it).
    fetch('/api/app-config', { method: 'HEAD' })
      .then((response) => {
        const serverDate = response.headers.get('date');
        if (serverDate) setClockOffset(new Date(serverDate).getTime() + 500 - Date.now());
      })
      .catch(() => {});

    return () => {
      closedByUs = true;
      window.clearTimeout(reconnectTimer);
      window.clearInterval(pingTimer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
      stopWatching();
      socket?.close(1000, 'bye');
    };
  }, [token]);

  const setCurrentHub = useCallback((hub: HubDetail | null) => dispatch({ type: 'setHub', hub }), []);
  const dismissHub = useCallback(() => dispatch({ type: 'dismissHub' }), []);
  const setWallet = useCallback((wallet: WalletBalances) => dispatch({ type: 'setWallet', wallet }), []);
  const setPlayer = useCallback((player: PlayerProfile) => dispatch({ type: 'setPlayer', player }), []);
  const dropNotification = useCallback((id: string) => dispatch({ type: 'dropNotification', id }), []);
  const setDamaMatch = useCallback((match: DamaMatchView | null) => dispatch({ type: 'setDamaMatch', match }), []);
  const dismissDama = useCallback(() => dispatch({ type: 'dismissDama' }), []);
  const setKartaTable = useCallback((table: KartaTableView | null) => dispatch({ type: 'setKartaTable', table }), []);
  const dismissKarta = useCallback(() => dispatch({ type: 'dismissKarta' }), []);

  const value = useMemo<V2ContextValue>(
    () => ({
      ...state,
      setCurrentHub,
      dismissHub,
      setWallet,
      setPlayer,
      dropNotification,
      setDamaMatch,
      dismissDama,
      setKartaTable,
      dismissKarta,
      clockOffset,
    }),
    [state, setCurrentHub, dismissHub, setWallet, setPlayer, dropNotification, setDamaMatch, dismissDama, setKartaTable, dismissKarta, clockOffset],
  );
  return <V2Context.Provider value={value}>{children}</V2Context.Provider>;
};

export const useV2 = (): V2ContextValue => {
  const context = useContext(V2Context);
  if (!context) throw new Error('useV2 must be used inside V2RealtimeProvider');
  return context;
};

/** Re-renders every `intervalMs` and returns ms left until `iso` (0 when past). */
export function useCountdown(iso: string | null | undefined, clockOffset = 0, intervalMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [iso, intervalMs]);
  if (!iso) return 0;
  return Math.max(0, new Date(iso).getTime() - (now + clockOffset));
}
