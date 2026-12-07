import React, { useCallback, useEffect, useRef, useState } from 'react';
import Peer, { DataConnection } from 'peerjs';
import GameSetup from './GameSetup';
import GameScreen from './GameScreen';
import AuditScreen from './AuditScreen';
import TopBar from './TopBar';
import { useToast } from './Toast';
import { AuditLogIcon } from './icons';
import { Button, ConfirmDialog } from './ui';
import {
  GameAuditLog,
  GameSettings,
  GameStatus,
  HostErrorCode,
  LobbyConfig,
  NetworkMessage,
  Player,
  PlayerSummary,
  User,
} from '../types';
import { WINNING_PATTERNS } from '../constants';
import { areCardsIdentical, cancelSpeech, checkWin, initialMarks, isValidCard, marksFromCalls, speak } from '../services/gameLogic';
import { saveGameLog } from '../services/api';
import { getPeerOptions, hostPeerId } from '../services/peer';
import { useLanguage } from '../contexts/LanguageContext';
import { useLeaveGuard, usePersistentState, useRefState } from '../hooks';

type Screen = 'setup' | 'game' | 'history';
export type HostingState = 'idle' | 'connecting' | 'open';

const ALL_NUMBERS = Array.from({ length: 75 }, (_, i) => i + 1);
const MAX_HOST_ATTEMPTS = 3;
const MAX_NAME_LENGTH = 24;

const summarize = (players: Player[]): PlayerSummary[] =>
  players.filter((p) => !p.isHuman).map((p) => ({ id: p.id, name: p.name, ready: p.card.length === 5 }));

interface ManagerViewProps {
  manager: User;
  onLogout: () => void;
}

const ManagerView: React.FC<ManagerViewProps> = ({ manager, onLogout }) => {
  const { t, t_str } = useLanguage();
  const toast = useToast();

  const [screen, screenRef, setScreen] = useRefState<Screen>('setup');
  const [setupKey, setSetupKey] = useState(0);
  const [isMuted, setIsMuted] = usePersistentState('bingo_host_muted', false);
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;
  const [confirmLogout, setConfirmLogout] = useState(false);

  // --- Lobby state ---
  const [lobbyConfig, lobbyConfigRef, setLobbyConfig] = useRefState<LobbyConfig>({
    pattern: WINNING_PATTERNS[0],
    speed: 3000,
    stake: 5,
    language: 'en',
    prize: 0,
    totalPlayers: 0,
    callingMode: 'AUTOMATIC',
    markingMode: 'AUTOMATIC',
  });
  const [hosting, setHosting] = useState<HostingState>('idle');
  const [gameId, setGameId] = useState<string | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const connections = useRef(new Map<string, DataConnection>());

  // --- Game state (refs mirror state for PeerJS callbacks and timers) ---
  const [players, playersRef, setPlayers] = useRefState<Player[]>([]);
  const [status, statusRef, setStatus] = useRefState<GameStatus>(GameStatus.Waiting);
  const [settings, settingsRef, setSettings] = useRefState<GameSettings | null>(null);
  const [calledNumbers, calledRef, setCalledNumbers] = useRefState<number[]>([]);
  const [winner, winnerRef, setWinner] = useRefState<Player | null>(null);
  const [auditLog, setAuditLog] = useState<GameAuditLog | null>(null);
  const auditBaseRef = useRef<GameAuditLog | null>(null);
  const currentNumber = calledNumbers.length ? calledNumbers[calledNumbers.length - 1] : null;

  // --- Messaging ---

  const send = (peerId: string, message: NetworkMessage) => {
    const conn = connections.current.get(peerId);
    if (conn?.open) conn.send(message);
  };

  const broadcast = (message: NetworkMessage) => {
    connections.current.forEach((conn) => {
      if (conn.open) conn.send(message);
    });
  };

  const broadcastLobby = (list: Player[]) => broadcast({ type: 'LOBBY_UPDATE', payload: { players: summarize(list) } });

  /** Tells a player why, then closes their connection. */
  const dropPlayer = (peerId: string, code: HostErrorCode) => {
    const conn = connections.current.get(peerId);
    connections.current.delete(peerId);
    if (!conn) return;
    if (conn.open) conn.send({ type: 'ERROR', payload: { code } });
    setTimeout(() => conn.close(), 500);
  };

  // The lobby stays open while the host browses game history; only a running game closes it.
  const lobbyIsOpen = () => screenRef.current !== 'game' && statusRef.current === GameStatus.Waiting;

  const onConnection = (conn: DataConnection) => {
    conn.on('open', () => {
      if (!lobbyIsOpen()) {
        conn.send({ type: 'ERROR', payload: { code: 'GAME_STARTED' } });
        setTimeout(() => conn.close(), 500);
        return;
      }
      connections.current.set(conn.peer, conn);
    });
    conn.on('data', (data) => handlers.current.onMessage(conn.peer, data as NetworkMessage));
    conn.on('close', () => handlers.current.onClose(conn.peer));
    conn.on('error', (err) => console.error(`Connection error with ${conn.peer}:`, err));
  };

  const onMessage = (peerId: string, message: NetworkMessage) => {
    if (!connections.current.has(peerId)) return;
    switch (message.type) {
      case 'PLAYER_JOIN_REQUEST': {
        if (!lobbyIsOpen()) return dropPlayer(peerId, 'GAME_STARTED');
        const name = String(message.payload?.name ?? '').trim().slice(0, MAX_NAME_LENGTH) || 'Player';
        const newPlayer: Player = {
          id: peerId,
          name,
          card: [],
          isHuman: false,
          isVisible: true,
          isWinner: false,
          markedCells: initialMarks(),
          winningCells: [],
        };
        const list = setPlayers((prev) => [...prev.filter((p) => p.id !== peerId), newPlayer]);
        send(peerId, { type: 'WELCOME_PLAYER', payload: { players: summarize(list), settings: lobbyConfigRef.current } });
        broadcastLobby(list);
        break;
      }
      case 'CARD_SELECTION': {
        if (!lobbyIsOpen()) return;
        const card = message.payload?.card;
        if (!isValidCard(card)) {
          send(peerId, { type: 'CARD_REJECTED_DUPLICATE', payload: { reason: 'invalid' } });
          return;
        }
        const taken = playersRef.current.some((p) => p.id !== peerId && p.card.length === 5 && areCardsIdentical(p.card, card));
        if (taken) {
          send(peerId, { type: 'CARD_REJECTED_DUPLICATE', payload: { reason: 'duplicate' } });
          return;
        }
        const list = setPlayers((prev) => prev.map((p) => (p.id === peerId ? { ...p, card, markedCells: initialMarks() } : p)));
        send(peerId, { type: 'CARD_ACCEPTED', payload: {} });
        broadcastLobby(list);
        break;
      }
      case 'BINGO': {
        if (statusRef.current !== GameStatus.Running && statusRef.current !== GameStatus.Paused) return;
        if (!declareWinner(peerId)) send(peerId, { type: 'BINGO_REJECTED', payload: {} });
        break;
      }
    }
  };

  const onClose = (peerId: string) => {
    connections.current.delete(peerId);
    if (screenRef.current === 'game') {
      setPlayers((prev) => prev.map((p) => (p.id === peerId ? { ...p, disconnected: true } : p)));
    } else {
      broadcastLobby(setPlayers((prev) => prev.filter((p) => p.id !== peerId)));
    }
  };

  // --- Hosting ---

  const openLobby = async (attempt = 1) => {
    setHosting('connecting');
    const id = String(Math.floor(1000 + Math.random() * 9000));
    const peer = new Peer(hostPeerId(id), await getPeerOptions());
    peerRef.current = peer;

    peer.on('open', () => {
      if (peerRef.current !== peer) return;
      setGameId(id);
      setHosting('open');
    });
    peer.on('connection', (conn) => handlers.current.onConnection(conn));
    peer.on('disconnected', () => {
      // Lost the signalling server; existing player connections keep working.
      if (peerRef.current === peer && !peer.destroyed) peer.reconnect();
    });
    peer.on('error', (err: any) => {
      if (peerRef.current !== peer) return;
      if (err.type === 'unavailable-id' && attempt < MAX_HOST_ATTEMPTS) {
        peer.destroy();
        handlers.current.openLobby(attempt + 1);
        return;
      }
      if (!peer.open) {
        peer.destroy();
        peerRef.current = null;
        setHosting('idle');
        setGameId(null);
      }
      toast.error(t_str('error_hosting_failed', { message: err.message ?? err.type }));
    });
  };

  const closeLobby = () => {
    broadcast({ type: 'ERROR', payload: { code: 'LOBBY_CLOSED' } });
    const peer = peerRef.current;
    peerRef.current = null;
    connections.current.clear();
    setTimeout(() => peer?.destroy(), 300); // let the goodbye message flush
    setHosting('idle');
    setGameId(null);
    setPlayers([]);
  };

  // Keep players in the lobby up to date with the host's settings.
  useEffect(() => {
    if (hosting === 'open' && screen === 'setup') {
      broadcast({ type: 'CONFIG_UPDATE', payload: { settings: lobbyConfig } });
    }
  }, [lobbyConfig, hosting, screen]);

  useEffect(() => {
    // Tell players the lobby is gone when the host closes or reloads the tab.
    const onPageHide = () => {
      connections.current.forEach((conn) => conn.open && conn.send({ type: 'ERROR', payload: { code: 'LOBBY_CLOSED' } }));
      peerRef.current?.destroy();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      peerRef.current?.destroy();
      cancelSpeech();
    };
  }, []);

  // --- Game flow ---

  const startGame = (gameSettings: GameSettings) => {
    // Players still choosing a card cannot play this round.
    playersRef.current.filter((p) => p.card.length !== 5).forEach((p) => dropPlayer(p.id, 'NO_CARD'));
    const remote = playersRef.current.filter((p) => p.card.length === 5 && connections.current.has(p.id));

    const ownCards: Player[] = gameSettings.selectedCards.map((sc, i) => ({
      id: sc.id,
      name: t_str('manager_card_name', { name: manager.name, number: i + 1 }),
      isHuman: true,
      card: sc.card,
      isVisible: true,
      isWinner: false,
      markedCells: initialMarks(),
      winningCells: [],
    }));
    const all: Player[] = [
      ...ownCards,
      ...remote.map((p) => ({ ...p, markedCells: initialMarks(), isWinner: false, winningCells: [], disconnected: false })),
    ];

    const finalSettings: GameSettings = { ...gameSettings, totalPlayers: all.length };
    setSettings(finalSettings);
    setPlayers(all);
    setCalledNumbers([]);
    setWinner(null);
    setAuditLog(null);
    setStatus(GameStatus.Waiting);
    auditBaseRef.current = {
      gameId: `BINGO-${Date.now()}`,
      startTime: new Date().toISOString(),
      managerId: manager.id,
      managerName: manager.name,
      settings: {
        pattern: finalSettings.pattern,
        stake: finalSettings.stake,
        prize: finalSettings.prize,
        numberOfPlayers: all.length,
        language: finalSettings.language,
      },
      players: [],
      calledNumbersSequence: [],
      winner: null,
    };

    const { selectedCards: _ownCards, ...shared } = finalSettings;
    remote.forEach((p) => send(p.id, { type: 'GAME_START', payload: { settings: shared, card: p.card, playerCount: all.length } }));
    setScreen('game');
  };

  const callNextNumber = () => {
    const s = settingsRef.current;
    if (!s || winnerRef.current || statusRef.current !== GameStatus.Running) return;

    const calledSet = new Set(calledRef.current);
    const available = ALL_NUMBERS.filter((n) => !calledSet.has(n));
    if (available.length === 0) {
      setStatus(GameStatus.Over);
      broadcast({ type: 'GAME_ENDED', payload: { reason: 'NO_NUMBERS' } });
      toast.info(t_str('all_numbers_called'));
      return;
    }

    const next = available[Math.floor(Math.random() * available.length)];
    const called = setCalledNumbers([...calledRef.current, next]);
    broadcast({ type: 'NUMBER_CALL', payload: { number: next, calledNumbers: called } });
    // Speech runs in the background so it can never hold up marking or win checks.
    if (!mutedRef.current) void speak(next, s.language);

    if (s.markingMode === 'AUTOMATIC') {
      const updated = setPlayers((prev) =>
        prev.map((p) =>
          p.disconnected || !p.card.some((row) => row.includes(next)) ? p : { ...p, markedCells: marksFromCalls(p.card, called) },
        ),
      );
      const first = updated.find((p) => !p.disconnected && checkWin(p.markedCells, s.pattern).win);
      if (first) declareWinner(first.id);
    }
  };

  /** Validates a claim against the called numbers; on success ends the game. */
  const declareWinner = (playerId: string): boolean => {
    const s = settingsRef.current;
    if (!s || winnerRef.current || statusRef.current === GameStatus.Over) return false;
    const called = calledRef.current;
    const claimant = playersRef.current.find((p) => p.id === playerId);
    if (!claimant || claimant.disconnected) return false;

    const { win, winningCells } = checkWin(marksFromCalls(claimant.card, called), s.pattern);
    if (!win) return false;

    // Final marks are computed from the called numbers so the audit log is authoritative.
    const finalPlayers = setPlayers((prev) =>
      prev.map((p) => {
        const markedCells = marksFromCalls(p.card, called);
        return p.id === playerId ? { ...p, markedCells, isWinner: true, winningCells } : { ...p, markedCells };
      }),
    );
    const winnerPlayer = finalPlayers.find((p) => p.id === playerId)!;
    setWinner(winnerPlayer);
    setStatus(GameStatus.Over);

    const log: GameAuditLog = {
      ...auditBaseRef.current!,
      players: finalPlayers.map((p) => ({ name: p.name, card: p.card, finalMarkedCells: p.markedCells })),
      calledNumbersSequence: called,
      winner: {
        name: winnerPlayer.name,
        winningCard: winnerPlayer.card,
        winningCells,
        winningNumber: called[called.length - 1],
      },
    };
    setAuditLog(log);
    broadcast({ type: 'WINNER_ANNOUNCED', payload: { winner: winnerPlayer, prize: s.prize, auditLog: log } });
    saveGameLog(log).catch((err) => toast.error(t_str('error_saving_game_log', { message: err.message })));
    return true;
  };

  const primaryAction = () => {
    const s = settingsRef.current;
    const current = statusRef.current;
    if (!s || current === GameStatus.Over) return;
    if (s.callingMode === 'MANUAL') {
      if (current !== GameStatus.Running) setStatus(GameStatus.Running);
      callNextNumber();
    } else {
      setStatus(current === GameStatus.Running ? GameStatus.Paused : GameStatus.Running);
    }
  };

  /** Back to the lobby for another round, keeping connected players. */
  const newRound = (reason?: 'HOST_ENDED') => {
    cancelSpeech();
    const lobbyPlayers = setPlayers((prev) =>
      prev
        .filter((p) => !p.isHuman && !p.disconnected && connections.current.has(p.id))
        .map((p) => ({ ...p, card: [], markedCells: initialMarks(), isWinner: false, winningCells: [] })),
    );
    setStatus(GameStatus.Waiting);
    setSettings(null);
    setCalledNumbers([]);
    setWinner(null);
    setAuditLog(null);
    setSetupKey((k) => k + 1);
    setScreen('setup');
    broadcast({ type: 'NEW_ROUND', payload: { settings: lobbyConfigRef.current, players: summarize(lobbyPlayers), reason } });
  };

  const checkManagerBingo = () => {
    const ownCards = playersRef.current.filter((p) => p.isHuman);
    if (!ownCards.some((p) => declareWinner(p.id))) toast.info(t_str('no_bingo_yet'));
  };

  const toggleMark = useCallback((playerId: string, row: number, col: number) => {
    const s = settingsRef.current;
    const current = statusRef.current;
    if (!s || s.markingMode !== 'MANUAL' || winnerRef.current) return;
    if (current !== GameStatus.Running && current !== GameStatus.Paused) return;
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.id !== playerId || !p.isHuman) return p;
        const cell = p.card[row][col];
        if (typeof cell !== 'number' || !calledRef.current.includes(cell)) return p;
        const markedCells = p.markedCells.map((r) => [...r]);
        markedCells[row][col] = !markedCells[row][col];
        return { ...p, markedCells };
      }),
    );
  }, []);

  const toggleCardVisibility = useCallback((playerId: string) => {
    setPlayers((prev) => prev.map((p) => (p.id === playerId ? { ...p, isVisible: !p.isVisible } : p)));
  }, []);

  // Handlers registered once with PeerJS/timers always call the latest versions.
  const handlers = useRef({ onConnection, onMessage, onClose, openLobby, callNextNumber });
  handlers.current = { onConnection, onMessage, onClose, openLobby, callNextNumber };

  // Automatic calling loop.
  useEffect(() => {
    if (status !== GameStatus.Running || settings?.callingMode !== 'AUTOMATIC') {
      if (status !== GameStatus.Running) cancelSpeech();
      return;
    }
    let timer: number;
    const tick = () => {
      handlers.current.callNextNumber();
      timer = window.setTimeout(tick, settings.speed);
    };
    timer = window.setTimeout(tick, calledRef.current.length === 0 ? 800 : settings.speed);
    return () => clearTimeout(timer);
  }, [status, settings]);

  const requestLogout = () => {
    if (hosting !== 'idle') setConfirmLogout(true);
    else onLogout();
  };

  // This browser runs the game: reloading or closing it would end the lobby or game
  // for every player, so the browser asks first.
  useLeaveGuard(hosting !== 'idle');

  return (
    <div className="min-h-dvh">
      <TopBar
        user={manager}
        onLogout={requestLogout}
        actions={
          screen === 'setup' && (
            <Button size="sm" variant="ghost" icon={<AuditLogIcon />} onClick={() => setScreen('history')}>
              <span className="hidden sm:inline">{t('game_history')}</span>
            </Button>
          )
        }
      />
      <main className="mx-auto max-w-[110rem] px-4 py-6 sm:px-6 lg:py-8">
        {screen === 'history' ? (
          <AuditScreen onBack={() => setScreen('setup')} />
        ) : screen === 'game' && settings ? (
          <GameScreen
            gameId={gameId}
            settings={settings}
            players={players}
            status={status}
            winner={winner}
            auditLog={auditLog}
            calledNumbers={calledNumbers}
            currentNumber={currentNumber}
            isMuted={isMuted}
            onPrimaryAction={primaryAction}
            onToggleMute={() => setIsMuted(!isMuted)}
            onToggleCardVisibility={toggleCardVisibility}
            onToggleMark={toggleMark}
            onCheckBingo={checkManagerBingo}
            onEndGame={() => newRound('HOST_ENDED')}
            onNewRound={() => newRound()}
          />
        ) : (
          <GameSetup
            key={setupKey}
            manager={manager}
            config={lobbyConfig}
            onConfigChange={(update) => setLobbyConfig((prev) => ({ ...prev, ...update }))}
            hosting={hosting}
            gameId={gameId}
            players={summarize(players)}
            onOpenLobby={() => openLobby()}
            onCloseLobby={closeLobby}
            onStart={startGame}
          />
        )}
      </main>

      <ConfirmDialog
        open={confirmLogout}
        title={t_str('logout_while_hosting_title')}
        message={t('logout_while_hosting_message')}
        confirmLabel={t_str('logout')}
        cancelLabel={t_str('cancel')}
        onCancel={() => setConfirmLogout(false)}
        onConfirm={() => {
          closeLobby();
          setConfirmLogout(false);
          onLogout();
        }}
      />
    </div>
  );
};

export default ManagerView;
