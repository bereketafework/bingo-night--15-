// Choosing a Karta game before it starts: Konker or Seka, how many players, how
// long the game lasts, the house rules (called wild cards, table policing, high
// aces) and, depending on where it is played, the computer's strength or the
// turn time, who may join and the stake. Choices are remembered.
import React, { useEffect, useState } from 'react';
import { feeBps, splitPot } from '../../../shared/config';
import { type KartaAiLevel, KARTA_AI_LEVELS } from '../../../shared/karta/ai';
import { rankLabel } from '../../../shared/karta/cards';
import {
  type KartaFormat,
  type KartaMode,
  type KartaRules,
  type WildColor,
  KARTA_LIMITS,
  KARTA_MODES,
  SEAT_LIMITS,
  normalizeRules,
} from '../../../shared/karta/rules';
import { DEFAULT_TURN_SECONDS, KARTA_TURN_SECONDS, type KartaVisibility } from '../../../shared/karta/table';
import { Button, FieldLabel, Modal, SegmentedControl, TextField, cx } from '../../../../components/ui';
import { usePersistentState } from '../../../../hooks';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { PlayingCard } from './cards';
import { Toggle } from './parts';

export type SetupKind = 'online' | 'computer';

export interface SetupChoice {
  rules: KartaRules;
  /** Players at the table, the person included. */
  players: number;
  level: KartaAiLevel;
  turnSeconds: number;
  visibility: KartaVisibility;
  /** Coins each player stakes (online only; 0 = free). */
  stake: number;
}

interface Prefs {
  mode: KartaMode;
  players: Record<KartaMode, number>;
  level: KartaAiLevel;
  format: KartaFormat;
  limit: number;
  wild: boolean;
  wildRank: number;
  wildColor: WildColor;
  policing: boolean;
  aceHigh: boolean;
  turnSeconds: number;
  visibility: KartaVisibility;
  stake: number;
}

const DEFAULT_PREFS: Prefs = {
  mode: 'konker',
  players: { konker: 4, seka: 3 },
  level: 'medium',
  format: 'single',
  limit: 200,
  wild: false,
  wildRank: 7,
  wildColor: 'red',
  policing: false,
  aceHigh: false,
  turnSeconds: DEFAULT_TURN_SECONDS,
  visibility: 'public',
  stake: 0,
};

const LEVEL_DOTS: Record<KartaAiLevel, number> = { easy: 1, medium: 2, hard: 3 };

const SetupDialog: React.FC<{
  open: boolean;
  kind: SetupKind;
  /** Online: a player to invite right away. */
  invite?: { id: string; name: string } | null;
  busy?: boolean;
  onClose: () => void;
  onStart: (choice: SetupChoice) => void;
}> = ({ open, kind, invite, busy, onClose, onStart }) => {
  const { t, coins } = useV2Text();
  const { config, wallet } = useV2();
  const [saved, setSaved] = usePersistentState<Prefs>('bingo_v2_karta_setup', DEFAULT_PREFS);
  const [prefs, setPrefs] = useState<Prefs>({ ...DEFAULT_PREFS, ...saved });
  const [customStake, setCustomStake] = useState('');
  useEffect(() => {
    if (open) {
      setPrefs({ ...DEFAULT_PREFS, ...saved, players: { ...DEFAULT_PREFS.players, ...saved.players } });
      setCustomStake('');
    }
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs((current) => ({ ...current, [key]: value }));

  const online = kind === 'online';
  const { min, max } = SEAT_LIMITS[prefs.mode];
  const players = Math.min(max, Math.max(min, prefs.players[prefs.mode] ?? min));
  const konker = prefs.mode === 'konker';

  // Stakes: the same amounts and wallet as bingo hubs.
  const coinTables = online && !!config?.kartaStakesEnabled && !config.newHubsPaused;
  const spendable = wallet?.spendable ?? 0;
  const custom = customStake.trim() !== '';
  const customValue = Number(customStake);
  const customValid = !custom || (!!config && Number.isInteger(customValue) && customValue >= config.minStake && customValue <= config.maxStake);
  const listedStake = coinTables && config && (config.stakeOptions.includes(prefs.stake) || config.allowCustomStake) ? prefs.stake : 0;
  const stake = !coinTables ? 0 : custom ? customValue : listedStake;
  const affordable = !Number.isFinite(stake) || stake <= spendable;
  const prize = config && stake > 0 && customValid ? splitPot(stake * players, feeBps(config.houseFeePercent), 1).prizeEach : 0;
  const canStart = !busy && customValid && affordable;

  const start = () => {
    if (!canStart) return;
    setSaved({ ...prefs, stake: custom ? prefs.stake : listedStake });
    const rules = normalizeRules({
      mode: prefs.mode,
      format: prefs.format,
      limit: prefs.limit,
      calledWild: konker && prefs.wild ? { rank: prefs.wildRank, color: prefs.wildColor } : null,
      policing: prefs.policing,
      aceHigh: prefs.aceHigh,
    })!;
    onStart({ rules, players, level: prefs.level, turnSeconds: prefs.turnSeconds, visibility: prefs.visibility, stake });
  };

  const title = online ? t('karta.setup.title_online') : t('karta.setup.title_computer');

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} size="lg">
      <div className="flex max-h-[92dvh] flex-col">
        <div className="overflow-y-auto p-5 sm:p-6">
          <h2 className="pr-8 font-display text-xl font-bold text-white">{title}</h2>
          {invite && <p className="mt-1 text-sm text-amber-200">{t('karta.setup.inviting', { name: invite.name })}</p>}

          {/* Game */}
          <FieldLabel className="mt-5">{t('karta.setup.game')}</FieldLabel>
          <div role="radiogroup" aria-label={t('karta.setup.game')} className="grid gap-3 sm:grid-cols-2">
            {KARTA_MODES.map((mode) => {
              const active = prefs.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set('mode', mode)}
                  className={cx(
                    'group relative flex flex-col justify-start overflow-hidden rounded-2xl p-4 text-left ring-2 transition',
                    active ? 'bg-amber-400/[0.08] ring-amber-400' : 'bg-white/[0.03] ring-white/10 hover:ring-white/25',
                  )}
                >
                  <div className="flex w-full items-start justify-between gap-3 pr-7">
                    <div className="min-w-0">
                      <p className="font-display text-lg font-extrabold text-white">{t(`karta.mode.${mode}`)}</p>
                      <p className="text-sm text-amber-200/80">
                        {t(`karta.mode.${mode}_native`)} · {t(`karta.mode.${mode}_players`)}
                      </p>
                    </div>
                    <ModeGlyph mode={mode} />
                  </div>
                  <p className="mt-2 text-sm text-gray-400">{t(`karta.mode.${mode}_desc`)}</p>
                  <span
                    className={cx('absolute top-3 right-3 grid size-5 place-items-center rounded-full ring-2 transition', active ? 'bg-amber-400 ring-amber-400' : 'ring-white/20')}
                    aria-hidden="true"
                  >
                    {active && <span className="size-2 rounded-full bg-gray-950" />}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Players */}
          <FieldLabel className="mt-5">{online ? t('karta.setup.players') : t('karta.setup.opponents')}</FieldLabel>
          <SegmentedControl
            label={online ? t('karta.setup.players') : t('karta.setup.opponents')}
            value={players}
            onChange={(value) => set('players', { ...prefs.players, [prefs.mode]: value })}
            options={Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => ({ value: n, label: online ? String(n) : String(n - 1) }))}
          />

          {/* Computer level */}
          {!online && (
            <>
              <FieldLabel className="mt-5">{t('karta.setup.level')}</FieldLabel>
              <div role="radiogroup" aria-label={t('karta.setup.level')} className="grid grid-cols-3 gap-2">
                {KARTA_AI_LEVELS.map((level) => {
                  const active = prefs.level === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => set('level', level)}
                      className={cx(
                        'flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left ring-2 transition',
                        active ? 'bg-amber-400/[0.08] ring-amber-400' : 'bg-white/[0.03] ring-white/10 hover:ring-white/25',
                      )}
                    >
                      <span className="text-sm font-semibold text-white">{t(`karta.level.${level}`)}</span>
                      <span className="flex gap-0.5" aria-hidden="true">
                        {[1, 2, 3].map((dot) => (
                          <span
                            key={dot}
                            className={cx(
                              'h-3 w-1.5 rounded-full',
                              dot <= LEVEL_DOTS[level] ? (level === 'hard' ? 'bg-rose-400' : level === 'medium' ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-white/10',
                            )}
                          />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* Length */}
          <FieldLabel className="mt-5">{t('karta.setup.format')}</FieldLabel>
          <SegmentedControl
            label={t('karta.setup.format')}
            value={prefs.format}
            onChange={(value) => set('format', value)}
            options={[
              { value: 'single', label: t('karta.format.single') },
              { value: 'elimination', label: t('karta.format.elimination') },
            ]}
          />
          <p className="mt-1.5 text-xs text-gray-400">{t(`karta.format.${prefs.format}_hint`)}</p>
          {prefs.format === 'elimination' && (
            <div className="mt-3">
              <FieldLabel>{t('karta.setup.limit')}</FieldLabel>
              <SegmentedControl
                label={t('karta.setup.limit')}
                value={prefs.limit}
                onChange={(value) => set('limit', value)}
                options={KARTA_LIMITS.map((limit) => ({ value: limit, label: t('karta.setup.points', { points: limit }) }))}
              />
            </div>
          )}

          {/* House rules */}
          <div className="mt-5 rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
            <p className="text-sm font-semibold text-white">{t('karta.setup.house_rules')}</p>
            <div className="mt-3 space-y-4">
              {konker ? (
                <>
                  <div>
                    <Toggle label={t('karta.setup.wild')} description={t('karta.setup.wild_hint')} checked={prefs.wild} onChange={(value) => set('wild', value)} />
                    {prefs.wild && (
                      <div className="mt-3 space-y-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/5">
                        <div className="flex items-center gap-3">
                          <span className="text-[11px]" aria-hidden="true">
                            <PlayingCard card={(prefs.wildColor === 'red' ? 13 : 0) + prefs.wildRank - 1} rules={normalizeRules({ mode: 'konker', calledWild: { rank: prefs.wildRank, color: prefs.wildColor } })!} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <FieldLabel>{t('karta.setup.wild_color')}</FieldLabel>
                            <SegmentedControl
                              label={t('karta.setup.wild_color')}
                              value={prefs.wildColor}
                              onChange={(value) => set('wildColor', value)}
                              options={[
                                { value: 'red', label: <span className="text-rose-300">♥♦ {t('karta.color.red')}</span> },
                                { value: 'black', label: <span>♠♣ {t('karta.color.black')}</span> },
                              ]}
                            />
                          </div>
                        </div>
                        <div>
                          <FieldLabel>{t('karta.setup.wild_rank')}</FieldLabel>
                          <div role="radiogroup" aria-label={t('karta.setup.wild_rank')} className="grid grid-cols-7 gap-1.5 sm:grid-cols-13">
                            {Array.from({ length: 13 }, (_, i) => i + 1).map((rank) => (
                              <button
                                key={rank}
                                type="button"
                                role="radio"
                                aria-checked={prefs.wildRank === rank}
                                onClick={() => set('wildRank', rank)}
                                className={cx(
                                  'h-9 rounded-lg font-display text-sm font-bold ring-1 transition',
                                  prefs.wildRank === rank ? 'bg-amber-400 text-gray-950 ring-amber-400' : 'bg-white/[0.04] text-gray-200 ring-white/10 hover:ring-amber-400/50',
                                )}
                              >
                                {rankLabel(rank)}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                  <Toggle label={t('karta.setup.policing')} description={t('karta.setup.policing_hint')} checked={prefs.policing} onChange={(value) => set('policing', value)} />
                </>
              ) : (
                <Toggle label={t('karta.setup.ace_high')} description={t('karta.setup.ace_high_hint')} checked={prefs.aceHigh} onChange={(value) => set('aceHigh', value)} />
              )}
            </div>
          </div>

          {/* Turn time and who can join */}
          {online && (
            <>
              <FieldLabel className="mt-5">{t('karta.setup.turn')}</FieldLabel>
              <SegmentedControl
                label={t('karta.setup.turn')}
                value={prefs.turnSeconds}
                onChange={(value) => set('turnSeconds', value)}
                options={KARTA_TURN_SECONDS.map((seconds) => ({ value: seconds, label: t('karta.setup.seconds', { seconds }) }))}
              />
              <FieldLabel className="mt-5">{t('karta.setup.visibility')}</FieldLabel>
              <SegmentedControl
                label={t('karta.setup.visibility')}
                value={prefs.visibility}
                onChange={(value) => set('visibility', value)}
                options={[
                  { value: 'public', label: t('karta.setup.public') },
                  { value: 'private', label: t('karta.setup.private') },
                ]}
              />
            </>
          )}

          {/* Stake */}
          {coinTables && config && (
            <div className="mt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <FieldLabel>{t('karta.setup.stake')}</FieldLabel>
                <span className="flex items-center gap-1.5 text-xs text-gray-400">
                  {t('dama.stake.balance')} <CoinAmount value={spendable} className="text-gray-200" />
                </span>
              </div>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('karta.setup.stake')}>
                {[0, ...config.stakeOptions].map((option) => {
                  const active = !custom && listedStake === option;
                  const short = option > spendable;
                  return (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        set('stake', option);
                        setCustomStake('');
                      }}
                      className={cx(
                        'flex min-w-16 items-center justify-center gap-1 rounded-xl px-3 py-2 font-mono text-sm font-bold ring-1 transition',
                        active ? 'bg-amber-400 text-gray-950 ring-amber-400' : 'bg-white/[0.04] text-gray-100 ring-white/10 hover:ring-amber-400/50',
                        short && !active && 'opacity-45',
                      )}
                    >
                      {option === 0 ? (
                        <span className="font-sans">{t('karta.stake.free')}</span>
                      ) : (
                        <>
                          <CoinIcon className="size-4" />
                          {coins(option)}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
              {config.allowCustomStake && (
                <TextField
                  className="mt-3"
                  label={t('player.create.custom_stake', { min: config.minStake, max: config.maxStake })}
                  type="number"
                  inputMode="numeric"
                  min={config.minStake}
                  max={config.maxStake}
                  value={customStake}
                  onChange={(e) => setCustomStake(e.target.value)}
                  error={customValid ? undefined : t('player.create.custom_stake_error', { min: config.minStake, max: config.maxStake })}
                />
              )}
              {stake > 0 && customValid ? (
                <p className={cx('mt-2 text-xs', affordable ? 'text-gray-400' : 'text-rose-300')}>
                  {affordable
                    ? t('karta.setup.stake_hint', { stake: coins(stake), players, prize: coins(prize) })
                    : t('player.lobby.need_coins', { amount: stake })}
                </p>
              ) : (
                <p className="mt-2 text-xs text-gray-500">{t('karta.setup.free_note')}</p>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-white/5 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="text-xs text-gray-500">
            {online && stake > 0 && customValid ? (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                {t('dama.stake.pot')} <CoinAmount value={stake * players} />
              </span>
            ) : online ? (
              t('karta.setup.free_note')
            ) : (
              ''
            )}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={start} loading={busy} disabled={!canStart} data-autofocus>
              {online ? t('karta.setup.open') : t('karta.setup.start')}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

/** A tiny picture of each game: two decks and a joker, or one deck. */
const ModeGlyph: React.FC<{ mode: KartaMode }> = ({ mode }) => (
  <span className="relative flex h-12 w-14 shrink-0 items-center justify-center text-[7px]" aria-hidden="true">
    {mode === 'konker' ? (
      <>
        <span className="absolute top-0 left-0 -rotate-12">
          <PlayingCard card={13 + 6} />
        </span>
        <span className="absolute top-0 left-3 z-10">
          <PlayingCard card={104} />
        </span>
        <span className="absolute top-0 left-6 rotate-12">
          <PlayingCard card={39 + 12} />
        </span>
      </>
    ) : (
      <>
        <span className="absolute top-0 left-1 -rotate-6">
          <PlayingCard card={0} />
        </span>
        <span className="absolute top-0 left-5 rotate-6">
          <PlayingCard card={26 + 12} />
        </span>
      </>
    )}
  </span>
);

export default SetupDialog;
