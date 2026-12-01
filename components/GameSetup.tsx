import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BingoCard, GameSettings, LobbyConfig, PlayerSummary, User, WinningPattern } from '../types';
import { PATTERN_TEXT, WINNING_PATTERNS } from '../constants';
import { generateBingoCard } from '../services/gameLogic';
import { getEnabledWinningPatterns, getSetting } from '../services/api';
import { joinLink } from '../services/peer';
import { useLanguage } from '../contexts/LanguageContext';
import { useToast } from './Toast';
import WinningPatternVisualizer from './WinningPatternVisualizer';
import type { HostingState } from './ManagerView';
import {
  CopyIcon,
  EyeIcon,
  EyeSlashIcon,
  GamepadIcon,
  PlayIcon,
  RefreshIcon,
  ShareIcon,
  StackIcon,
  UsersIcon,
} from './icons';
import { Badge, Button, EmptyState, FieldLabel, IconButton, MiniCard, Panel, PanelHeader, SegmentedControl, Spinner, TextField, cx } from './ui';

const CARD_CHOICES = 12;
const DEFAULT_PRIZE_PERCENTAGE = 0.7;

interface GameSetupProps {
  manager: User;
  config: LobbyConfig;
  onConfigChange: (update: Partial<LobbyConfig>) => void;
  hosting: HostingState;
  gameId: string | null;
  players: PlayerSummary[];
  onOpenLobby: () => void;
  onCloseLobby: () => void;
  onStart: (settings: GameSettings) => void;
}

const money = (value: number) => `$${value.toFixed(2)}`;

const GameSetup: React.FC<GameSetupProps> = ({
  manager,
  config,
  onConfigChange,
  hosting,
  gameId,
  players,
  onOpenLobby,
  onCloseLobby,
  onStart,
}) => {
  const { pattern, speed, stake, language, callingMode, markingMode } = config;
  const { t, t_str } = useLanguage();
  const toast = useToast();

  const [cards, setCards] = useState<BingoCard[]>(() => Array.from({ length: CARD_CHOICES }, generateBingoCard));
  const [selected, setSelected] = useState<number[]>([]);
  const [prizePercentage, setPrizePercentage] = useState(DEFAULT_PRIZE_PERCENTAGE);
  const [enabledPatterns, setEnabledPatterns] = useState<WinningPattern[] | null>(null);
  const [stakeInput, setStakeInput] = useState(String(stake));
  const [showGameId, setShowGameId] = useState(true);
  const linkInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [percentage, patterns] = await Promise.all([
        getSetting('winner_prize_percentage').catch(() => null),
        getEnabledWinningPatterns(),
      ]);
      if (cancelled) return;
      const parsed = percentage === null ? NaN : parseFloat(percentage);
      if (Number.isFinite(parsed)) setPrizePercentage(parsed);
      setEnabledPatterns(patterns);
      if (patterns.length > 0 && !patterns.includes(config.pattern)) onConfigChange({ pattern: patterns[0] });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const readyPlayers = players.filter((p) => p.ready).length;
  const totalCards = selected.length + readyPlayers;
  const totalStake = stake * totalCards;
  const prize = totalStake * prizePercentage;

  // Players in the lobby see the live card count and prize.
  useEffect(() => {
    if (config.prize !== prize || config.totalPlayers !== totalCards) {
      onConfigChange({ prize, totalPlayers: totalCards });
    }
  }, [prize, totalCards, config.prize, config.totalPlayers]);

  const commitStake = (raw: string) => {
    const value = Math.max(1, Math.min(10000, Math.floor(Number(raw) || 0)));
    setStakeInput(String(value));
    onConfigChange({ stake: value });
  };

  const toggleCard = (index: number) =>
    setSelected((prev) => (prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]));

  const regenerateCards = () => {
    setCards(Array.from({ length: CARD_CHOICES }, generateBingoCard));
    setSelected([]);
  };

  const link = gameId ? joinLink(gameId) : '';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t_str('link_copied'));
    } catch {
      // Clipboard API needs a secure context (e.g. not plain http on a LAN IP).
      linkInputRef.current?.select();
      toast.info(t_str('link_copy_manually'));
    }
  };

  const shareLink = () => {
    navigator.share?.({ title: t_str('app_title'), text: t_str('share_text', { gameId: gameId ?? '' }), url: link }).catch(() => {});
  };

  const blockers: string[] = [];
  if (enabledPatterns && enabledPatterns.length === 0) blockers.push(t_str('no_winning_patterns_enabled'));
  if (totalCards < 2) blockers.push(t_str('at_least_2_cards_required'));

  const handleStart = () => {
    if (blockers.length > 0 || hosting !== 'open') return;
    onStart({
      pattern,
      speed,
      stake,
      prize,
      language,
      callingMode,
      markingMode,
      selectedCards: selected.map((index) => ({ card: cards[index], id: `manager-card-${index + 1}` })),
      totalPlayers: totalCards,
    });
  };

  const speedOptions = useMemo(
    () => [
      { value: 4000, label: t_str('slow') },
      { value: 3000, label: t_str('normal') },
      { value: 2000, label: t_str('fast') },
    ],
    [t_str],
  );

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_25rem] animate-fade-in">
      <div className="min-w-0 space-y-6">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white lg:text-4xl">{t('game_setup_title')}</h1>
          <p className="mt-1 text-gray-400">{t('welcome_manager', { name: manager.name })}</p>
        </div>

        <Panel className="p-5 sm:p-6">
          <PanelHeader icon={<GamepadIcon />} title={t('win_condition')} description={t('win_condition_description')} />
          <div className="mt-5 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
            {enabledPatterns === null ? (
              <div className="col-span-full flex justify-center py-6 text-gray-500">
                <Spinner className="size-6" />
              </div>
            ) : enabledPatterns.length === 0 ? (
              <p className="col-span-full text-sm text-rose-300">{t('no_winning_patterns_enabled')}</p>
            ) : (
              WINNING_PATTERNS.filter((p) => enabledPatterns.includes(p)).map((p) => {
                const active = pattern === p;
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => onConfigChange({ pattern: p })}
                    aria-pressed={active}
                    className={cx(
                      'flex items-center gap-4 rounded-xl p-3 text-left ring-1 transition',
                      active ? 'bg-amber-400/10 ring-2 ring-amber-400' : 'bg-white/[0.03] ring-white/10 hover:bg-white/[0.06] hover:ring-amber-400/40',
                    )}
                  >
                    <WinningPatternVisualizer pattern={p} size="small" />
                    <div className="min-w-0">
                      <h3 className="font-semibold text-white">{t(PATTERN_TEXT[p].name)}</h3>
                      <p className="text-sm text-gray-400">{t(PATTERN_TEXT[p].description)}</p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Panel>

        <Panel className="p-5 sm:p-6">
          <PanelHeader icon={<PlayIcon />} title={t('game_modes')} description={t('game_modes_description')} />
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            <div>
              <FieldLabel>{t('calling_mode')}</FieldLabel>
              <SegmentedControl
                label={t_str('calling_mode')}
                value={callingMode}
                onChange={(v) => onConfigChange({ callingMode: v })}
                options={[
                  { value: 'AUTOMATIC', label: t('automatic') },
                  { value: 'MANUAL', label: t('manual') },
                ]}
              />
            </div>
            <div>
              <FieldLabel>{t('marking_mode')}</FieldLabel>
              <SegmentedControl
                label={t_str('marking_mode')}
                value={markingMode}
                onChange={(v) => onConfigChange({ markingMode: v })}
                options={[
                  { value: 'AUTOMATIC', label: t('automatic') },
                  { value: 'MANUAL', label: t('manual') },
                ]}
              />
            </div>
            {callingMode === 'AUTOMATIC' && (
              <div>
                <FieldLabel>{t('calling_speed')}</FieldLabel>
                <SegmentedControl label={t_str('calling_speed')} value={speed} onChange={(v) => onConfigChange({ speed: v })} options={speedOptions} />
              </div>
            )}
            <div>
              <FieldLabel>{t('voice_language')}</FieldLabel>
              <SegmentedControl
                label={t_str('voice_language')}
                value={language}
                onChange={(v) => onConfigChange({ language: v })}
                options={[
                  { value: 'en', label: t('english') },
                  { value: 'am', label: t('amharic') },
                ]}
              />
            </div>
            <TextField
              label={t('stake_per_card')}
              type="number"
              inputMode="numeric"
              min={1}
              max={10000}
              value={stakeInput}
              onChange={(e) => setStakeInput(e.target.value)}
              onBlur={(e) => commitStake(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commitStake(e.currentTarget.value)}
              leading="$"
              hint={t('stake_hint', { percent: Math.round(prizePercentage * 100) })}
            />
          </div>
        </Panel>

        <Panel className="p-5 sm:p-6">
          <PanelHeader
            icon={<StackIcon />}
            title={
              <>
                {t('house_cards')} <span className="ml-1 text-sm font-medium text-gray-400">({t('selected_count', { count: selected.length })})</span>
              </>
            }
            description={t('house_cards_description')}
            actions={
              <>
                {selected.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                    {t('clear')}
                  </Button>
                )}
                <Button size="sm" icon={<RefreshIcon />} onClick={regenerateCards}>
                  {t('new_cards')}
                </Button>
              </>
            }
          />
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {cards.map((card, index) => (
              <MiniCard
                key={index}
                card={card}
                label={`${t_str('card')} #${index + 1}`}
                selected={selected.includes(index)}
                onSelect={() => toggleCard(index)}
              />
            ))}
          </div>
        </Panel>
      </div>

      <aside className="min-w-0 space-y-6 xl:sticky xl:top-24 xl:self-start">
        <Panel className="overflow-hidden">
          <div className="p-5 sm:p-6">
            <PanelHeader icon={<UsersIcon />} title={t('lobby')} />

            {hosting !== 'open' || !gameId ? (
              <div className="mt-5 space-y-4">
                <p className="text-sm text-gray-400">{t('host_game_prompt')}</p>
                <Button variant="primary" size="xl" className="w-full" loading={hosting === 'connecting'} onClick={onOpenLobby}>
                  {hosting === 'connecting' ? t('opening_lobby') : t('host_game_and_create_lobby')}
                </Button>
              </div>
            ) : (
              <div className="mt-5 space-y-5">
                <div className="rounded-xl bg-black/30 p-4 text-center ring-1 ring-white/10">
                  <p className="text-xs font-semibold tracking-wider text-gray-400 uppercase">{t('game_id_share')}</p>
                  <div className="mt-1 flex items-center justify-center gap-2">
                    <span className="font-mono text-5xl font-bold tracking-[0.2em] text-amber-300 tabular-nums">
                      {showGameId ? gameId : '••••'}
                    </span>
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={showGameId ? t_str('hide_game_id') : t_str('show_game_id')}
                      icon={showGameId ? <EyeSlashIcon /> : <EyeIcon />}
                      onClick={() => setShowGameId(!showGameId)}
                    />
                  </div>
                  <div className="mt-3 flex gap-2">
                    <input
                      ref={linkInputRef}
                      readOnly
                      value={link}
                      onFocus={(e) => e.currentTarget.select()}
                      aria-label={t_str('join_link')}
                      className="h-10 min-w-0 flex-1 rounded-lg bg-black/40 px-3 font-mono text-xs text-gray-300 ring-1 ring-white/10 focus:ring-amber-400 focus:outline-none"
                    />
                    <IconButton label={t_str('copy_link')} icon={<CopyIcon />} onClick={copyLink} />
                    {typeof navigator.share === 'function' && <IconButton label={t_str('share_link')} icon={<ShareIcon />} onClick={shareLink} />}
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">
                      {t('players')} <span className="text-gray-500">({players.length})</span>
                    </h3>
                    {players.length > 0 && (
                      <span className="text-xs text-gray-400">{t('ready_count', { ready: readyPlayers, total: players.length })}</span>
                    )}
                  </div>
                  {players.length === 0 ? (
                    <EmptyState className="py-6" title={t('waiting_for_players')} description={t('waiting_for_players_hint')} />
                  ) : (
                    <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                      {players.map((p) => (
                        <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-3 py-2 animate-fade-in-up">
                          <span className="truncate text-sm font-medium text-gray-100">{p.name}</span>
                          {p.ready ? <Badge tone="green">{t('ready')}</Badge> : <Badge>{t('choosing_card')}</Badge>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4 border-t border-white/5 bg-black/20 p-5 sm:p-6">
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div>
                <dt className="text-xs text-gray-400">{t('total_cards')}</dt>
                <dd className="font-mono text-xl font-bold text-white">{totalCards}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-400">{t('total_stake')}</dt>
                <dd className="font-mono text-xl font-bold text-white">{money(totalStake)}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-400">{t('possible_prize')}</dt>
                <dd className="font-mono text-xl font-bold text-emerald-400">{money(prize)}</dd>
              </div>
            </dl>
            {hosting === 'open' && (
              <>
                <Button variant="success" size="xl" className="w-full" icon={<PlayIcon />} disabled={blockers.length > 0} onClick={handleStart}>
                  {t('start_game_for_all', { count: totalCards })}
                </Button>
                {blockers.length > 0 && <p className="text-center text-sm text-gray-400">{blockers[0]}</p>}
                <Button variant="ghost" size="sm" className="w-full" onClick={onCloseLobby}>
                  {t('close_lobby')}
                </Button>
              </>
            )}
          </div>
        </Panel>
      </aside>
    </div>
  );
};

export default GameSetup;
