import React, { useEffect, useRef, useState } from 'react';
import { GameAuditLog, GameSettings, GameStatus, Player } from '../types';
import { PATTERN_TEXT } from '../constants';
import { useLanguage } from '../contexts/LanguageContext';
import BingoCard from './BingoCard';
import BingoModal from './BingoModal';
import DisplayBoard from './DisplayBoard';
import { CallPanel, NumberBoard } from './NumberBoard';
import WinningPatternVisualizer from './WinningPatternVisualizer';
import {
  BackArrowIcon,
  ExpandIcon,
  EyeIcon,
  GridIcon,
  PauseIcon,
  PlayIcon,
  PrizeIcon,
  RefreshIcon,
  SpeedIcon,
  StackIcon,
  StakeIcon,
  UsersIcon,
  VolumeOffIcon,
  VolumeUpIcon,
} from './icons';
import { Badge, Button, ConfirmDialog, EmptyState, IconButton, Panel, SegmentedControl } from './ui';

interface GameScreenProps {
  gameId: string | null;
  settings: GameSettings;
  players: Player[];
  status: GameStatus;
  winner: Player | null;
  auditLog: GameAuditLog | null;
  calledNumbers: number[];
  currentNumber: number | null;
  isMuted: boolean;
  onPrimaryAction: () => void;
  onToggleMute: () => void;
  onToggleCardVisibility: (playerId: string) => void;
  onToggleMark: (playerId: string, row: number, col: number) => void;
  onCheckBingo: () => void;
  onEndGame: () => void;
  onNewRound: () => void;
}

const HiddenCard: React.FC<{ player: Player; onShow: () => void }> = ({ player, onShow }) => {
  const { t } = useLanguage();
  return (
    <div className="flex aspect-[4/5] flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-white/10 bg-gray-900/40 p-4 text-center">
      <p className="font-semibold text-gray-200">{player.name}</p>
      <p className="text-sm text-gray-500">{t('card_is_hidden')}</p>
      <Button size="sm" icon={<EyeIcon />} onClick={onShow}>
        {t('show_card')}
      </Button>
    </div>
  );
};

const Stat: React.FC<{ icon: React.ReactNode; label: string; children: React.ReactNode }> = ({ icon, label, children }) => (
  <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-3 py-1.5 ring-1 ring-white/5" title={label}>
    <span className="text-gray-400 [&_svg]:size-4">{icon}</span>
    <span className="sr-only">{label}:</span>
    <span className="text-sm font-semibold whitespace-nowrap text-gray-100">{children}</span>
  </div>
);

const GameScreen: React.FC<GameScreenProps> = ({
  gameId,
  settings,
  players,
  status,
  winner,
  auditLog,
  calledNumbers,
  currentNumber,
  isMuted,
  onPrimaryAction,
  onToggleMute,
  onToggleCardVisibility,
  onToggleMark,
  onCheckBingo,
  onEndGame,
  onNewRound,
}) => {
  const { t, t_str } = useLanguage();
  const [view, setView] = useState<'cards' | 'board'>('cards');
  const [displayOpen, setDisplayOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [modalDismissed, setModalDismissed] = useState(false);

  const activePlayers = players.filter((p) => !p.disconnected).length;
  const totalStake = settings.stake * players.length;
  const isOver = status === GameStatus.Over;
  const isManualMarking = settings.markingMode === 'MANUAL';
  const inProgress = status === GameStatus.Running || status === GameStatus.Paused;

  // Space bar triggers the main action (call next / pause / resume) when focus isn't on a control.
  const primaryRef = useRef(onPrimaryAction);
  primaryRef.current = onPrimaryAction;
  useEffect(() => {
    if (isOver) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, button, [role="dialog"], [contenteditable="true"]')) return;
      e.preventDefault();
      primaryRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOver]);

  useEffect(() => {
    if (!winner) setModalDismissed(false);
  }, [winner]);

  const primary = (() => {
    if (settings.callingMode === 'MANUAL') {
      return status === GameStatus.Waiting
        ? { icon: <PlayIcon />, label: t('call_first_number'), variant: 'success' as const }
        : { icon: <PlayIcon />, label: t('call_next'), variant: 'primary' as const };
    }
    if (status === GameStatus.Running) return { icon: <PauseIcon />, label: t('pause'), variant: 'secondary' as const };
    if (status === GameStatus.Paused) return { icon: <PlayIcon />, label: t('resume'), variant: 'success' as const };
    return { icon: <PlayIcon />, label: t('start'), variant: 'success' as const };
  })();

  const statusBadge =
    status === GameStatus.Running ? (
      <Badge tone="green">
        <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" /> {t('status_live')}
      </Badge>
    ) : status === GameStatus.Paused ? (
      <Badge tone="amber">{t('status_paused')}</Badge>
    ) : status === GameStatus.Over ? (
      <Badge tone="violet">{t('status_finished')}</Badge>
    ) : (
      <Badge>{t('status_ready')}</Badge>
    );

  return (
    <div className="space-y-6 animate-fade-in">
      <Panel className="p-4 sm:p-5">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{t('lets_play_bingo')}</h1>
              {statusBadge}
              {gameId && (
                <Badge tone="amber" className="font-mono tracking-widest">
                  #{gameId}
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2 py-1 ring-1 ring-white/5" title={t_str('winning_pattern')}>
                <WinningPatternVisualizer pattern={settings.pattern} size="tiny" />
                <span className="text-sm font-semibold text-gray-100">{t(PATTERN_TEXT[settings.pattern].name)}</span>
              </div>
              <Stat icon={<StakeIcon />} label={t_str('stake_per_card')}>
                ${settings.stake} / {t('card')}
              </Stat>
              <Stat icon={<StakeIcon />} label={t_str('total_stake')}>
                {t('total')}: ${totalStake.toFixed(2)}
              </Stat>
              <Stat icon={<PrizeIcon />} label={t_str('possible_prize')}>
                <span className="text-emerald-400">${settings.prize.toFixed(2)}</span>
              </Stat>
              <Stat icon={<UsersIcon />} label={t_str('number_of_players')}>
                {activePlayers === players.length ? players.length : `${activePlayers}/${players.length}`}
              </Stat>
              {settings.callingMode === 'AUTOMATIC' && (
                <Stat icon={<SpeedIcon />} label={t_str('calling_speed')}>
                  {settings.speed / 1000}s
                </Stat>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isOver ? (
              <Button variant="primary" size="lg" icon={<RefreshIcon />} onClick={onNewRound}>
                {t('new_round')}
              </Button>
            ) : (
              <Button variant={primary.variant} size="lg" icon={primary.icon} onClick={onPrimaryAction} className="min-w-40">
                {primary.label}
                <kbd className="ml-1 hidden rounded bg-black/20 px-1.5 py-0.5 font-sans text-[10px] font-semibold opacity-70 lg:inline">
                  {t('key_space')}
                </kbd>
              </Button>
            )}
            {isManualMarking && inProgress && (
              <Button variant="success" size="lg" onClick={onCheckBingo} className="animate-pulse hover:animate-none">
                BINGO!
              </Button>
            )}
            <IconButton
              size="lg"
              variant={isMuted ? 'secondary' : 'primary'}
              label={isMuted ? t_str('unmute') : t_str('mute')}
              icon={isMuted ? <VolumeOffIcon /> : <VolumeUpIcon />}
              onClick={onToggleMute}
            />
            <IconButton size="lg" label={t_str('open_display')} icon={<ExpandIcon />} onClick={() => setDisplayOpen(true)} />
            {!isOver && (
              <Button size="lg" variant="ghost" icon={<BackArrowIcon />} onClick={() => setConfirmEnd(true)} className="text-rose-300 hover:text-rose-200">
                <span className="hidden sm:inline">{t('end')}</span>
              </Button>
            )}
          </div>
        </div>
      </Panel>

      {isOver && !winner && (
        <Panel className="flex flex-col items-start gap-3 p-5 ring-amber-400/30 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-gray-200">{t('all_numbers_called')}</p>
          <Button variant="primary" icon={<RefreshIcon />} onClick={onNewRound}>
            {t('new_round')}
          </Button>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] 3xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4">
          <SegmentedControl
            label={t_str('view')}
            className="w-full sm:w-80"
            value={view}
            onChange={setView}
            options={[
              { value: 'cards', label: <span className="inline-flex items-center gap-1.5"><StackIcon className="size-4" />{t('cards')} ({players.length})</span> },
              { value: 'board', label: <span className="inline-flex items-center gap-1.5"><GridIcon className="size-4" />{t('board')}</span> },
            ]}
          />

          {view === 'board' ? (
            <Panel className="p-4 sm:p-6">
              <NumberBoard called={calledNumbers} current={currentNumber} />
            </Panel>
          ) : players.length === 0 ? (
            <Panel>
              <EmptyState title={t('no_players_in_game')} />
            </Panel>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 3xl:grid-cols-4 4xl:grid-cols-5">
              {players.map((player) =>
                player.isVisible ? (
                  <BingoCard
                    key={player.id}
                    player={player}
                    onToggleMark={onToggleMark}
                    onToggleVisibility={onToggleCardVisibility}
                    isInteractive={player.isHuman && isManualMarking && inProgress && !winner}
                  />
                ) : (
                  <HiddenCard key={player.id} player={player} onShow={() => onToggleCardVisibility(player.id)} />
                ),
              )}
            </div>
          )}
          {isManualMarking && inProgress && players.some((p) => p.isHuman) && (
            <p className="text-sm text-amber-200/80">
              <b>{t('manual_mode')}:</b> {t('manual_mode_description')}
            </p>
          )}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          <CallPanel called={calledNumbers} current={currentNumber} />
        </aside>
      </div>

      {winner && auditLog && !modalDismissed && (
        <BingoModal
          winner={winner}
          auditLog={auditLog}
          prize={settings.prize}
          language={settings.language}
          isSelfWinner={winner.isHuman}
          primaryAction={{ label: t_str('new_round'), onClick: onNewRound }}
          onClose={() => setModalDismissed(true)}
        />
      )}

      <DisplayBoard
        open={displayOpen}
        onClose={() => setDisplayOpen(false)}
        gameId={gameId}
        settings={settings}
        calledNumbers={calledNumbers}
        currentNumber={currentNumber}
        winner={winner}
      />

      <ConfirmDialog
        open={confirmEnd}
        title={t_str('end_game_title')}
        message={t('end_game_message')}
        confirmLabel={t_str('end_game_confirm')}
        cancelLabel={t_str('keep_playing')}
        onCancel={() => setConfirmEnd(false)}
        onConfirm={() => {
          setConfirmEnd(false);
          onEndGame();
        }}
      />
    </div>
  );
};

export default GameScreen;
