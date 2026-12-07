import React, { useEffect, useMemo, useRef, useState } from 'react';
import Peer, { DataConnection } from 'peerjs';
import { BingoCard, GameAuditLog, LobbyConfig, NetworkMessage, Player, PlayerSummary, WinningPattern } from '../types';
import { PATTERN_TEXT } from '../constants';
import { cancelSpeech, checkWin, generateBingoCard, initialMarks, isValidCard, marksFromCalls, speak } from '../services/gameLogic';
import { getPeerOptions, hostPeerId } from '../services/peer';
import { useLanguage } from '../contexts/LanguageContext';
import { useLeaveGuard, usePersistentState, useRefState } from '../hooks';
import { useToast } from './Toast';
import BingoCardView from './BingoCard';
import BingoModal from './BingoModal';
import CardCreator from './CardCreator';
import CenteredLayout, { OrDivider } from './CenteredLayout';
import TopBar from './TopBar';
import WinningPatternVisualizer from './WinningPatternVisualizer';
import { CallPanel, NumberBoard } from './NumberBoard';
import { GridIcon, PrizeIcon, StakeIcon, UsersIcon, VolumeOffIcon, VolumeUpIcon, WarningIcon } from './icons';
import { Badge, Button, IconButton, MiniCard, Panel, PanelHeader, SegmentedControl, TextField, cx } from './ui';

type Step = 'JOIN' | 'LOBBY' | 'GAME';
type CardStatus = 'none' | 'pending' | 'accepted';

const LAST_CARD_KEY = 'bingo_last_used_card';
const CARD_OPTIONS = 6;

const readLastCard = (): BingoCard | null => {
  try {
    const card = JSON.parse(localStorage.getItem(LAST_CARD_KEY) ?? 'null');
    return isValidCard(card) ? card : null;
  } catch {
    return null;
  }
};

const gameIdFromUrl = () => (new URLSearchParams(window.location.search).get('game') ?? '').replace(/\D/g, '').slice(0, 4);

const PlayerClient: React.FC<{ onSwitchToManager: () => void }> = ({ onSwitchToManager }) => {
  const { t, t_str } = useLanguage();
  const toast = useToast();

  const [step, stepRef, setStep] = useRefState<Step>('JOIN');
  const [playerName, setPlayerName] = usePersistentState('bingo_player_name', '');
  const [gameIdInput, setGameIdInput] = useState(gameIdFromUrl);
  const [joinedGameId, setJoinedGameId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isMuted, setIsMuted] = usePersistentState('bingo_player_muted', false);
  const mutedRef = useRef(isMuted);
  mutedRef.current = isMuted;

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const joinTimeoutRef = useRef<number | undefined>(undefined);

  // Lobby
  const [lobbyPlayers, setLobbyPlayers] = useState<PlayerSummary[]>([]);
  const [lobbySettings, setLobbySettings] = useState<Partial<LobbyConfig>>({});
  const [cardOptions, setCardOptions] = useState<BingoCard[]>([]);
  const [hasPreviousCard, setHasPreviousCard] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [pendingCard, pendingRef, setPendingCard] = useRefState<BingoCard | null>(null);
  const [, confirmedRef, setConfirmedCard] = useRefState<BingoCard | null>(null);
  const [cardStatus, setCardStatus] = useState<CardStatus>('none');
  const [lobbyMode, setLobbyMode] = useState<'SELECT' | 'CREATE'>('SELECT');

  // Game
  const [gameSettings, gameSettingsRef, setGameSettings] = useRefState<Partial<LobbyConfig> | null>(null);
  const [myCard, setMyCard] = useState<BingoCard | null>(null);
  const [calledNumbers, setCalledNumbers] = useState<number[]>([]);
  const [manualMarks, setManualMarks] = useState<boolean[][]>(initialMarks);
  const [bingoSent, setBingoSent] = useState(false);
  const [playerCount, setPlayerCount] = useState(0);
  const [result, setResult] = useState<{ winner: Player; prize: number; auditLog: GameAuditLog } | null>(null);
  const [roundEnded, setRoundEnded] = useState(false);
  const [hostLeft, setHostLeft] = useState(false);
  const [showBoard, setShowBoard] = useState(false);

  const currentNumber = calledNumbers.length ? calledNumbers[calledNumbers.length - 1] : null;
  const isManualMarking = gameSettings?.markingMode === 'MANUAL';

  // Connected to a host: a reload drops this player out of the game, so the browser asks first.
  useLeaveGuard(joinedGameId !== null && !hostLeft && !result);

  const newCardOptions = () => {
    const previous = readLastCard();
    const fresh = Array.from({ length: previous ? CARD_OPTIONS - 1 : CARD_OPTIONS }, generateBingoCard);
    setCardOptions(previous ? [previous, ...fresh] : fresh);
    setHasPreviousCard(!!previous);
    setSelectedIndex(null);
    setPendingCard(null);
    setConfirmedCard(null);
    setCardStatus('none');
  };

  const resetGame = () => {
    setMyCard(null);
    setGameSettings(null);
    setCalledNumbers([]);
    setManualMarks(initialMarks());
    setBingoSent(false);
    setResult(null);
    setRoundEnded(false);
    setHostLeft(false);
  };

  const disconnect = () => {
    clearTimeout(joinTimeoutRef.current);
    connRef.current = null; // the close handler ignores connections we dropped on purpose
    peerRef.current?.destroy();
    peerRef.current = null;
    cancelSpeech();
  };

  const backToJoin = (message: string | null) => {
    disconnect();
    resetGame();
    setConnecting(false);
    setStatusText(null);
    setJoinedGameId(null);
    setLobbyPlayers([]);
    setStep('JOIN');
    setError(message);
  };

  useEffect(() => {
    // Closing the tab tears WebRTC down without telling the host; destroying the
    // peer first closes the connection cleanly so the host sees us leave at once.
    const onPageHide = () => peerRef.current?.destroy();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      disconnect();
    };
  }, []);

  const peerErrorMessage = (err: any): string => {
    switch (err?.type) {
      case 'browser-incompatible':
        return t_str('error_browser_incompatible');
      case 'disconnected':
        return t_str('error_disconnected_from_server');
      case 'network':
        return t_str('error_network');
      case 'peer-unavailable':
        return t_str('error_peer_unavailable');
      case 'server-error':
        return t_str('error_server_error');
      case 'webrtc':
        return t_str('error_webrtc_unsupported');
      default:
        return t_str('error_connection_failed', { message: err?.message ?? String(err) });
    }
  };

  const onMessage = (message: NetworkMessage) => {
    const payload = message.payload ?? {};
    switch (message.type) {
      case 'WELCOME_PLAYER':
        clearTimeout(joinTimeoutRef.current);
        setLobbyPlayers(payload.players);
        setLobbySettings(payload.settings);
        setConnecting(false);
        setStatusText(null);
        setStep('LOBBY');
        newCardOptions();
        break;
      case 'LOBBY_UPDATE':
        setLobbyPlayers(payload.players);
        break;
      case 'CONFIG_UPDATE':
        setLobbySettings(payload.settings);
        break;
      case 'CARD_ACCEPTED':
        setConfirmedCard(pendingRef.current);
        setCardStatus('accepted');
        break;
      case 'CARD_REJECTED_DUPLICATE':
        // The host keeps the previously accepted card, if any.
        setPendingCard(confirmedRef.current);
        setCardStatus(confirmedRef.current ? 'accepted' : 'none');
        setSelectedIndex(null);
        setError(payload.reason === 'invalid' ? t_str('error_card_invalid') : t_str('error_card_duplicate'));
        break;
      case 'GAME_START':
        resetGame();
        setMyCard(payload.card);
        setGameSettings(payload.settings);
        setPlayerCount(payload.playerCount ?? 0);
        setStep('GAME');
        try {
          localStorage.setItem(LAST_CARD_KEY, JSON.stringify(payload.card));
        } catch {
          // ignore
        }
        break;
      case 'NUMBER_CALL': {
        setCalledNumbers(payload.calledNumbers);
        const language = gameSettingsRef.current?.language;
        if (!mutedRef.current && language) void speak(payload.number, language);
        break;
      }
      case 'BINGO_REJECTED':
        setBingoSent(false);
        toast.error(t_str('bingo_rejected'));
        break;
      case 'WINNER_ANNOUNCED':
        setResult({ winner: payload.winner, prize: payload.prize, auditLog: payload.auditLog });
        break;
      case 'GAME_ENDED':
        setRoundEnded(true);
        break;
      case 'NEW_ROUND':
        resetGame();
        setLobbySettings(payload.settings);
        setLobbyPlayers(payload.players);
        setLobbyMode('SELECT');
        newCardOptions();
        setStep('LOBBY');
        if (payload.reason === 'HOST_ENDED') toast.info(t_str('host_ended_round'));
        break;
      case 'ERROR': {
        const messages: Record<string, string> = {
          GAME_STARTED: t_str('error_game_already_started'),
          NO_CARD: t_str('error_game_started_without_you'),
          LOBBY_CLOSED: t_str('error_lobby_closed'),
        };
        backToJoin(messages[payload.code] ?? payload.message ?? t_str('error_connection_lost'));
        break;
      }
    }
  };

  const onConnectionClosed = () => {
    if (result) {
      setHostLeft(true); // keep showing the result
      disconnect();
    } else {
      backToJoin(t_str('error_connection_lost'));
    }
  };

  const handlers = useRef({ onMessage, onConnectionClosed });
  handlers.current = { onMessage, onConnectionClosed };

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = playerName.trim();
    const id = gameIdInput.trim();
    if (!name || !id) return setError(t_str('error_name_id_required'));
    if (!/^\d{4}$/.test(id)) return setError(t_str('error_invalid_game_id'));

    disconnect();
    setError(null);
    setConnecting(true);
    setStatusText(t_str('status_initializing_connection'));

    const peer = new Peer(await getPeerOptions());
    peerRef.current = peer;
    // Covers the whole join, up to the host's welcome - not just opening the connection.
    joinTimeoutRef.current = window.setTimeout(() => {
      if (peerRef.current === peer && stepRef.current === 'JOIN') backToJoin(t_str('error_connection_timed_out'));
    }, 15000);

    peer.on('open', () => {
      if (peerRef.current !== peer) return;
      setStatusText(t_str('status_connecting_to_host', { hostId: id }));
      const conn = peer.connect(hostPeerId(id), { reliable: true });
      connRef.current = conn;
      conn.on('open', () => {
        setJoinedGameId(id);
        setStatusText(t_str('status_connection_successful'));
        conn.send({ type: 'PLAYER_JOIN_REQUEST', payload: { name } });
      });
      conn.on('data', (data) => {
        if (connRef.current === conn) handlers.current.onMessage(data as NetworkMessage);
      });
      conn.on('close', () => {
        if (connRef.current !== conn) return;
        handlers.current.onConnectionClosed();
      });
      conn.on('error', (err) => {
        if (connRef.current !== conn) return;
        backToJoin(t_str('error_connection_error', { message: err.message }));
      });
    });

    peer.on('error', (err: any) => {
      if (peerRef.current !== peer) return;
      // Once connected, signalling-server hiccups don't affect the open data connection.
      if (stepRef.current !== 'JOIN' && connRef.current?.open) return console.warn('PeerJS error:', err);
      backToJoin(peerErrorMessage(err));
    });
    peer.on('disconnected', () => {
      if (peerRef.current === peer && !peer.destroyed) peer.reconnect();
    });
  };

  const selectCard = (card: BingoCard, index: number | null) => {
    setError(null);
    setSelectedIndex(index);
    setPendingCard(card);
    setCardStatus('pending');
    connRef.current?.send({ type: 'CARD_SELECTION', payload: { card } });
  };

  // --- Game derived state ---
  const marks = useMemo(() => {
    if (!myCard) return initialMarks();
    return isManualMarking ? manualMarks : marksFromCalls(myCard, calledNumbers);
  }, [myCard, isManualMarking, manualMarks, calledNumbers]);

  const hasWin = !!myCard && !!gameSettings?.pattern && checkWin(marks, gameSettings.pattern as WinningPattern).win;
  const canCallBingo = isManualMarking && hasWin && !bingoSent && !result && !roundEnded;

  const toggleMark = (_: string, row: number, col: number) => {
    if (!myCard || result) return;
    const cell = myCard[row][col];
    if (typeof cell !== 'number' || !calledNumbers.includes(cell)) return;
    setManualMarks((prev) => {
      const next = prev.map((r) => [...r]);
      next[row][col] = !next[row][col];
      return next;
    });
  };

  const callBingo = () => {
    connRef.current?.send({ type: 'BINGO', payload: {} });
    setBingoSent(true);
  };

  const muteButton = (
    <IconButton
      size="sm"
      variant={isMuted ? 'secondary' : 'ghost'}
      label={isMuted ? t_str('unmute') : t_str('mute')}
      icon={isMuted ? <VolumeOffIcon /> : <VolumeUpIcon />}
      onClick={() => {
        if (!isMuted) cancelSpeech();
        setIsMuted(!isMuted);
      }}
    />
  );

  const leaveButton = (
    <Button size="sm" variant="ghost" onClick={() => backToJoin(null)}>
      {t('leave_game')}
    </Button>
  );

  // --- JOIN ---
  if (step === 'JOIN') {
    return (
      <CenteredLayout title={t('join_bingo_night')} subtitle={statusText ?? t('join_subtitle')}>
        <form onSubmit={connect} className="space-y-4" noValidate>
          <TextField
            label={t('your_name')}
            value={playerName}
            onChange={(e) => {
              setPlayerName(e.target.value.slice(0, 24));
              setError(null);
            }}
            placeholder={t_str('your_name_placeholder')}
            autoComplete="nickname"
            autoFocus={!!gameIdInput && !playerName}
            disabled={connecting}
          />
          <TextField
            label={t('game_id')}
            value={gameIdInput}
            onChange={(e) => {
              setGameIdInput(e.target.value.replace(/\D/g, '').slice(0, 4));
              setError(null);
            }}
            placeholder="0000"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            disabled={connecting}
            inputClassName="h-14 text-center font-mono text-3xl tracking-[0.5em]"
            hint={t('game_id_hint')}
          />
          {error && (
            <div role="alert" className="flex gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/20">
              <WarningIcon className="size-5 shrink-0" />
              {error}
            </div>
          )}
          <Button type="submit" variant="success" size="lg" className="w-full" loading={connecting}>
            {t('join_a_game')}
          </Button>
        </form>
        <OrDivider />
        <Button variant="ghost" className="w-full" onClick={onSwitchToManager}>
          {t('switch_to_manager_login')}
        </Button>
      </CenteredLayout>
    );
  }

  const myId = peerRef.current?.id;

  // --- LOBBY ---
  if (step === 'LOBBY') {
    const pattern = lobbySettings.pattern as WinningPattern | undefined;
    return (
      <div className="min-h-dvh">
        <TopBar actions={leaveButton} />
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8 animate-fade-in">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="font-display text-3xl font-extrabold tracking-tight text-white">{t('game_lobby')}</h1>
              <p className="mt-1 text-gray-400">{t('welcome_player', { name: <b className="text-amber-300">{playerName}</b> })}</p>
            </div>
            {joinedGameId && (
              <Badge tone="amber" className="px-3 py-1 font-mono text-sm tracking-widest">
                #{joinedGameId}
              </Badge>
            )}
          </div>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Panel className="p-5 sm:p-6">
              <SegmentedControl
                label={t_str('choose_your_card')}
                value={lobbyMode}
                onChange={setLobbyMode}
                options={[
                  { value: 'SELECT', label: t('select_a_card') },
                  { value: 'CREATE', label: t('create_your_own') },
                ]}
              />

              <div className="mt-5">
                {lobbyMode === 'SELECT' ? (
                  <>
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm text-gray-400">{cardStatus === 'none' ? t('pick_one_card') : t('can_change_card')}</p>
                      <Button size="sm" variant="ghost" onClick={newCardOptions}>
                        {t('new_cards')}
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {cardOptions.map((card, i) => (
                        <MiniCard
                          key={i}
                          card={card}
                          label={`${t_str('card')} #${i + 1}`}
                          selected={selectedIndex === i}
                          onSelect={() => selectCard(card, i)}
                          badge={hasPreviousCard && i === 0 ? <Badge tone="blue">{t('previous_card')}</Badge> : undefined}
                        />
                      ))}
                    </div>
                  </>
                ) : (
                  <CardCreator
                    onSubmit={(card) => {
                      selectCard(card, null);
                      setLobbyMode('SELECT');
                    }}
                  />
                )}
              </div>

              <div className="mt-5 min-h-12" aria-live="polite">
                {error ? (
                  <p className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/20">{error}</p>
                ) : cardStatus === 'accepted' ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl bg-emerald-500/10 p-3 ring-1 ring-emerald-500/20 sm:flex-row">
                    {pendingCard && (
                      <div className="w-24 shrink-0">
                        <MiniCard card={pendingCard} selected onSelect={() => {}} />
                      </div>
                    )}
                    <p className="text-sm font-semibold text-emerald-300">
                      {t('status_card_accepted')} {t('status_waiting_for_host')}
                    </p>
                  </div>
                ) : cardStatus === 'pending' ? (
                  <p className="text-sm text-gray-400">{t('status_confirming_card')}</p>
                ) : (
                  <p className="text-sm text-gray-500">{t('must_select_card')}</p>
                )}
              </div>
            </Panel>

            <aside className="space-y-6">
              <Panel className="p-5">
                <PanelHeader icon={<UsersIcon />} title={<>{t('players')} <span className="text-gray-500">({lobbyPlayers.length})</span></>} />
                <ul className="mt-4 max-h-64 space-y-1.5 overflow-y-auto pr-1">
                  {lobbyPlayers.map((p) => (
                    <li
                      key={p.id}
                      className={cx(
                        'flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm',
                        p.id === myId ? 'bg-amber-400/10 ring-1 ring-amber-400/30' : 'bg-white/[0.04]',
                      )}
                    >
                      <span className="truncate font-medium text-gray-100">
                        {p.name} {p.id === myId && <span className="text-amber-300">({t('you')})</span>}
                      </span>
                      {p.ready ? <Badge tone="green">{t('ready')}</Badge> : <Badge>{t('choosing_card')}</Badge>}
                    </li>
                  ))}
                </ul>
              </Panel>

              <Panel className="p-5">
                <h2 className="font-display text-lg font-bold text-white">{t('game_info')}</h2>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-gray-400">{t('pattern')}</dt>
                    <dd className="flex items-center gap-2 text-right font-semibold text-gray-100">
                      {pattern && (
                        <>
                          {t(PATTERN_TEXT[pattern].name)}
                          <WinningPatternVisualizer pattern={pattern} size="small" />
                        </>
                      )}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-gray-400">{t('marking_mode')}</dt>
                    <dd className="font-semibold text-gray-100">{lobbySettings.markingMode === 'MANUAL' ? t('manual') : t('automatic')}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="flex items-center gap-1.5 text-gray-400"><StakeIcon className="size-4" />{t('stake_per_card')}</dt>
                    <dd className="font-mono font-semibold text-gray-100">{lobbySettings.stake !== undefined ? `$${lobbySettings.stake}` : '…'}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="flex items-center gap-1.5 text-gray-400"><UsersIcon className="size-4" />{t('total_cards')}</dt>
                    <dd className="font-mono font-semibold text-gray-100">{lobbySettings.totalPlayers ?? '…'}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="flex items-center gap-1.5 text-gray-400"><PrizeIcon className="size-4" />{t('total_prize')}</dt>
                    <dd className="font-mono font-bold text-emerald-400">{lobbySettings.prize !== undefined ? `$${lobbySettings.prize.toFixed(2)}` : '…'}</dd>
                  </div>
                </dl>
              </Panel>
            </aside>
          </div>
        </main>
      </div>
    );
  }

  // --- GAME ---
  const me: Player | null = myCard
    ? {
        id: 'me',
        name: playerName,
        card: myCard,
        markedCells: marks,
        winningCells: result && result.winner.id === myId ? result.winner.winningCells : [],
        isHuman: false,
        isWinner: !!result && result.winner.id === myId,
        isVisible: true,
      }
    : null;

  return (
    <div className="min-h-dvh">
      <TopBar
        actions={
          <>
            {joinedGameId && (
              <Badge tone="amber" className="hidden font-mono tracking-widest sm:inline-flex">
                #{joinedGameId}
              </Badge>
            )}
            {muteButton}
            {leaveButton}
          </>
        }
      />
      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6 lg:py-8 animate-fade-in">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{t('lets_play_bingo')}</h1>
            <p className="mt-1 text-sm text-gray-400">
              {t('good_luck_player', { name: playerName, mode: isManualMarking ? t_str('manual') : t_str('automatic') })}
              {playerCount > 0 && <> · {t('cards_in_play', { count: playerCount })}</>}
            </p>
          </div>
          {isManualMarking && !result && (
            <Button
              variant="success"
              size="xl"
              onClick={callBingo}
              disabled={!canCallBingo}
              className={cx('min-w-40 font-display text-xl font-black tracking-wider', canCallBingo && 'animate-pulse hover:animate-none')}
            >
              {bingoSent ? t('bingo_sent_short') : 'BINGO!'}
            </Button>
          )}
        </div>

        {roundEnded && !result && (
          <div className="mb-5 rounded-xl bg-amber-400/10 p-4 text-sm text-amber-200 ring-1 ring-amber-400/30">{t('round_ended_no_winner')}</div>
        )}

        <CallPanel compact called={calledNumbers} current={currentNumber} className="sticky top-[4.5rem] z-20 mb-5 lg:hidden" />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="mx-auto w-full max-w-lg">
            {me && (
              <BingoCardView
                player={me}
                onToggleMark={toggleMark}
                isInteractive={isManualMarking && !result}
                tag={<Badge tone="amber">{t('you')}</Badge>}
              />
            )}
            <p className="mt-3 text-center text-sm text-gray-400">
              {isManualMarking ? (
                <>
                  <b className="text-amber-200">{t('manual_mode')}:</b> {t('manual_mode_description')}
                </>
              ) : (
                t('auto_mode_description')
              )}
            </p>
            {bingoSent && !result && <p className="mt-2 text-center text-sm font-semibold text-emerald-300">{t('status_bingo_sent')}</p>}
          </div>

          <aside className="space-y-4">
            <CallPanel called={calledNumbers} current={currentNumber} className="hidden lg:flex" />
            <Button className="w-full" icon={<GridIcon />} onClick={() => setShowBoard(!showBoard)} aria-expanded={showBoard}>
              {showBoard ? t('hide_board') : t('show_board')}
            </Button>
            {showBoard && (
              <Panel className="p-3 animate-fade-in">
                <NumberBoard called={calledNumbers} current={currentNumber} />
              </Panel>
            )}
          </aside>
        </div>
      </main>

      {result && (
        <BingoModal
          winner={result.winner}
          auditLog={result.auditLog}
          prize={result.prize}
          language={gameSettings?.language ?? 'en'}
          isSelfWinner={result.winner.id === myId}
          footerNote={hostLeft ? t('host_left') : t('waiting_next_round')}
          primaryAction={{ label: t_str('leave_game'), onClick: () => backToJoin(null) }}
        />
      )}
    </div>
  );
};

export default PlayerClient;
