// Choosing a game before it starts: the mode (Egiregna or Tankegna), the house
// rules the players agree on, the move guides and take-backs, and, depending on
// the game, the stake, clock, colours, who may join, or how strong the computer
// plays. Choices are remembered.
import React, { useEffect, useState } from 'react';
import type { DamaColorChoice, DamaOptions, DamaTimeControl, DamaVisibility } from '../../../shared/dama/match';
import { DAMA_TIME_CONTROLS } from '../../../shared/dama/match';
import { feeBps, splitPot } from '../../../shared/config';
import type { AiLevel } from '../../../shared/dama/ai';
import { AI_LEVELS } from '../../../shared/dama/ai';
import { type CaptureRule, type DamaMode, type DamaRules, DAMA_MODES, normalizeRules } from '../../../shared/dama/rules';
import { Button, FieldLabel, Modal, SegmentedControl, TextField, cx } from '../../../../components/ui';
import { usePersistentState } from '../../../../hooks';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { MiniCap } from './Cap';
import { timeDetail } from './parts';

export type SetupKind = 'online' | 'challenge' | 'computer' | 'local';

export interface SetupChoice {
  rules: DamaRules;
  timeControl: DamaTimeControl;
  color: DamaColorChoice;
  visibility: DamaVisibility;
  level: AiLevel;
  /** Coins each player stakes (online only; 0 = free). */
  stake: number;
  options: DamaOptions;
}

interface Prefs {
  mode: DamaMode;
  capture: CaptureRule;
  menCaptureKings: boolean;
  menCaptureBackward: boolean;
  timeControl: DamaTimeControl;
  color: DamaColorChoice;
  visibility: DamaVisibility;
  level: AiLevel;
  stake: number;
  guides: boolean;
  takeBack: boolean;
}

const DEFAULT_PREFS: Prefs = {
  mode: 'egiregna',
  capture: 'forced',
  menCaptureKings: false,
  menCaptureBackward: true,
  timeControl: 'rapid',
  color: 'random',
  visibility: 'public',
  level: 'medium',
  stake: 0,
  guides: true,
  takeBack: true,
};

const LEVEL_DOTS: Record<AiLevel, number> = { easy: 1, medium: 2, hard: 3 };

const SetupDialog: React.FC<{
  open: boolean;
  kind: SetupKind;
  /** For a challenge: who it goes to. */
  opponentName?: string;
  busy?: boolean;
  onClose: () => void;
  onStart: (choice: SetupChoice) => void;
}> = ({ open, kind, opponentName, busy, onClose, onStart }) => {
  const { t, coins } = useV2Text();
  const { config, wallet } = useV2();
  const [saved, setSaved] = usePersistentState<Prefs>('bingo_v2_dama_setup', DEFAULT_PREFS);
  const [customStake, setCustomStake] = useState('');
  const [prefs, setPrefs] = useState<Prefs>({ ...DEFAULT_PREFS, ...saved });
  useEffect(() => {
    if (open) {
      setPrefs({ ...DEFAULT_PREFS, ...saved });
      setCustomStake('');
    }
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = <K extends keyof Prefs>(key: K, value: Prefs[K]) => setPrefs((current) => ({ ...current, [key]: value }));

  const title =
    kind === 'online'
      ? t('dama.setup.online_title')
      : kind === 'challenge'
        ? t('dama.setup.challenge_title', { name: opponentName ?? '' })
        : kind === 'computer'
          ? t('dama.setup.computer_title')
          : t('dama.setup.local_title');
  const startLabel = kind === 'online' ? t('dama.setup.open') : kind === 'challenge' ? t('dama.setup.send') : t('dama.setup.start');
  const online = kind === 'online' || kind === 'challenge';

  // Stakes: the same amounts and wallet as bingo hubs.
  const coinMatches = online && !!config?.damaStakesEnabled && !config.newHubsPaused;
  const spendable = wallet?.spendable ?? 0;
  const custom = customStake.trim() !== '';
  const customValue = Number(customStake);
  const customValid =
    !custom || (!!config && Number.isInteger(customValue) && customValue >= config.minStake && customValue <= config.maxStake);
  const listedStake = coinMatches && config && (config.stakeOptions.includes(prefs.stake) || config.allowCustomStake) ? prefs.stake : 0;
  const stake = !coinMatches ? 0 : custom ? customValue : listedStake;
  const affordable = !Number.isFinite(stake) || stake <= spendable;
  const prize = config && stake > 0 && customValid ? splitPot(stake * 2, feeBps(config.houseFeePercent), 1).prizeEach : 0;
  const canStart = !busy && customValid && affordable;

  const start = () => {
    if (!canStart) return;
    setSaved({ ...prefs, stake: custom ? prefs.stake : listedStake });
    const rules = normalizeRules({
      mode: prefs.mode,
      capture: prefs.capture,
      menCaptureKings: prefs.menCaptureKings,
      menCaptureBackward: prefs.menCaptureBackward,
    })!;
    onStart({
      rules,
      timeControl: prefs.timeControl,
      color: prefs.color,
      visibility: prefs.visibility,
      level: prefs.level,
      stake,
      options: { guides: prefs.guides, takeBack: prefs.takeBack },
    });
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} size="lg">
      <div className="flex max-h-[92dvh] flex-col">
        <div className="overflow-y-auto p-5 sm:p-6">
          <h2 className="pr-8 font-display text-xl font-bold text-white">{title}</h2>

          {/* Stake */}
          {coinMatches && config && (
            <div className="mt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <FieldLabel>{t('dama.stake.label')}</FieldLabel>
                <span className="flex items-center gap-1.5 text-xs text-gray-400">
                  {t('dama.stake.balance')} <CoinAmount value={spendable} className="text-gray-200" />
                </span>
              </div>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('dama.stake.label')}>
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
                        <span className="font-sans">{t('dama.stake.free')}</span>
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
                    ? t(config.damaFeeOnDraw ? 'dama.stake.summary_fee_draw' : 'dama.stake.summary', {
                        stake: coins(stake),
                        prize: coins(prize),
                        fee: config.houseFeePercent,
                      })
                    : t('player.lobby.need_coins', { amount: stake })}
                </p>
              ) : (
                <p className="mt-2 text-xs text-gray-500">{t('dama.setup.free')}</p>
              )}
            </div>
          )}

          {/* Mode */}
          <FieldLabel className="mt-5">{t('dama.setup.mode')}</FieldLabel>
          <div role="radiogroup" aria-label={t('dama.setup.mode')} className="grid gap-3 sm:grid-cols-2">
            {DAMA_MODES.map((mode) => {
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
                  <div className="flex w-full items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-display text-lg font-extrabold text-white">{t(`dama.mode.${mode}`)}</p>
                      <p className="text-sm text-amber-200/80">
                        {t(`dama.mode.${mode}_native`)} · {t(`dama.mode.${mode}_meaning`)}
                      </p>
                    </div>
                    <ModeGlyph mode={mode} />
                  </div>
                  <p className="mt-2 text-sm text-gray-400">{t(`dama.mode.${mode}_desc`)}</p>
                  <span
                    className={cx(
                      'absolute top-3 right-3 grid size-5 place-items-center rounded-full ring-2 transition',
                      active ? 'bg-amber-400 ring-amber-400' : 'ring-white/20',
                    )}
                    aria-hidden="true"
                  >
                    {active && <span className="size-2 rounded-full bg-gray-950" />}
                  </span>
                </button>
              );
            })}
          </div>

          {/* House rules */}
          <div className="mt-5 rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
            <p className="text-sm font-semibold text-white">{t('dama.setup.house_rules')}</p>
            <p className="text-xs text-gray-500">{t('dama.setup.house_rules_hint')}</p>
            <div className="mt-3 space-y-4">
              <div>
                <FieldLabel>{t('dama.rule.capture')}</FieldLabel>
                <SegmentedControl
                  label={t('dama.rule.capture')}
                  value={prefs.capture}
                  onChange={(value) => set('capture', value)}
                  options={[
                    { value: 'forced', label: t('dama.rule.forced') },
                    { value: 'huff', label: t('dama.rule.huff') },
                  ]}
                />
                <p className="mt-1.5 text-xs text-gray-400">{t(prefs.capture === 'forced' ? 'dama.rule.forced_desc' : 'dama.rule.huff_desc')}</p>
              </div>
              {prefs.mode === 'egiregna' ? (
                <Toggle
                  label={t('dama.rule.men_kings')}
                  description={t('dama.rule.men_kings_desc')}
                  checked={prefs.menCaptureKings}
                  onChange={(value) => set('menCaptureKings', value)}
                />
              ) : (
                <Toggle
                  label={t('dama.rule.men_backward')}
                  description={t('dama.rule.men_backward_desc')}
                  checked={prefs.menCaptureBackward}
                  onChange={(value) => set('menCaptureBackward', value)}
                />
              )}
            </div>
          </div>

          {/* Guides and take-backs */}
          <div className="mt-5 rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
            <p className="text-sm font-semibold text-white">{t('dama.options.title')}</p>
            <p className="text-xs text-gray-500">{t(online ? 'dama.options.hint_online' : 'dama.options.hint')}</p>
            <div className="mt-3 space-y-4">
              <Toggle
                label={t('dama.options.guides')}
                description={t(online ? 'dama.options.guides_desc_online' : 'dama.options.guides_desc')}
                checked={prefs.guides}
                onChange={(value) => set('guides', value)}
              />
              <Toggle
                label={t('dama.options.take_back')}
                description={t(online ? 'dama.options.take_back_desc_online' : 'dama.options.take_back_desc')}
                checked={prefs.takeBack}
                onChange={(value) => set('takeBack', value)}
              />
            </div>
          </div>

          {/* Difficulty */}
          {kind === 'computer' && (
            <>
              <FieldLabel className="mt-5">{t('dama.setup.level')}</FieldLabel>
              <div role="radiogroup" aria-label={t('dama.setup.level')} className="grid gap-2 sm:grid-cols-3">
                {AI_LEVELS.map((level) => {
                  const active = prefs.level === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => set('level', level)}
                      className={cx(
                        'flex flex-col justify-start rounded-xl p-3 text-left ring-2 transition',
                        active ? 'bg-amber-400/[0.08] ring-amber-400' : 'bg-white/[0.03] ring-white/10 hover:ring-white/25',
                      )}
                    >
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="font-semibold text-white">{t(`dama.level.${level}`)}</span>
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
                      </span>
                      <span className="mt-1 block text-xs text-gray-400">{t(`dama.level.${level}_desc`)}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* Colour */}
          {kind !== 'local' && (
            <>
              <FieldLabel className="mt-5">{t('dama.setup.color')}</FieldLabel>
              <SegmentedControl
                label={t('dama.setup.color')}
                value={prefs.color}
                onChange={(value) => set('color', value)}
                options={(['light', 'dark', 'random'] as DamaColorChoice[]).map((color) => ({
                  value: color,
                  label: (
                    <span className="inline-flex items-center justify-center gap-1.5">
                      {color === 'random' ? (
                        <span className="flex -space-x-1.5">
                          <MiniCap side="light" className="size-4" />
                          <MiniCap side="dark" className="size-4" />
                        </span>
                      ) : (
                        <MiniCap side={color} className="size-4" />
                      )}
                      {t(color === 'random' ? 'dama.side.random' : `dama.side.${color}`)}
                    </span>
                  ),
                }))}
              />
              <p className="mt-1.5 text-xs text-gray-500">{t('dama.setup.first_move')}</p>
            </>
          )}

          {/* Clock and who can join */}
          {online && (
            <>
              <FieldLabel className="mt-5">{t('dama.setup.time')}</FieldLabel>
              <SegmentedControl
                label={t('dama.setup.time')}
                value={prefs.timeControl}
                onChange={(value) => set('timeControl', value)}
                options={DAMA_TIME_CONTROLS.map((control) => ({ value: control, label: t(`dama.time.${control}`) }))}
              />
              <p className="mt-1.5 text-xs text-gray-400">{timeDetail(t, prefs.timeControl)}</p>
            </>
          )}
          {kind === 'online' && (
            <>
              <FieldLabel className="mt-5">{t('dama.setup.visibility')}</FieldLabel>
              <SegmentedControl
                label={t('dama.setup.visibility')}
                value={prefs.visibility}
                onChange={(value) => set('visibility', value)}
                options={[
                  { value: 'public', label: t('dama.visibility.public') },
                  { value: 'private', label: t('dama.visibility.private') },
                ]}
              />
              <p className="mt-1.5 text-xs text-gray-400">{t(`dama.visibility.${prefs.visibility}_desc`)}</p>
            </>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-white/5 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="text-xs text-gray-500">
            {online && stake > 0 && customValid ? (
              <span className="inline-flex items-center gap-1.5 text-amber-200">
                {t('dama.stake.pot')} <CoinAmount value={stake * 2} />
              </span>
            ) : online && !coinMatches ? (
              // Without the stake picker, say here that no coins are involved.
              t('dama.setup.free')
            ) : (
              ''
            )}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={start} loading={busy} disabled={!canStart} data-autofocus>
              {startLabel}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

/** On/off switch with a label and an explanation. */
const Toggle: React.FC<{ label: string; description: string; checked: boolean; onChange: (value: boolean) => void }> = ({
  label,
  description,
  checked,
  onChange,
}) => {
  const { t } = useV2Text();
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-200">{label}</span>
        <span className="block text-xs text-gray-400">{description}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="text-xs font-semibold text-gray-400">{checked ? t('dama.rule.on') : t('dama.rule.off')}</span>
        <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span
          className={cx(
            'relative h-6 w-11 rounded-full ring-1 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300',
            checked ? 'bg-amber-400 ring-amber-400' : 'bg-white/10 ring-white/15',
          )}
          aria-hidden="true"
        >
          <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-[left]', checked ? 'left-[1.375rem]' : 'left-0.5')} />
        </span>
      </span>
    </label>
  );
};

/** A tiny picture of each mode: a king stepping one square, or flying along a diagonal. */
const ModeGlyph: React.FC<{ mode: DamaMode }> = ({ mode }) => (
  <svg viewBox="0 0 40 40" className="mr-7 size-12 shrink-0 rounded-md" aria-hidden="true">
    {Array.from({ length: 16 }, (_, i) => {
      const x = i % 4;
      const y = Math.floor(i / 4);
      return <rect key={i} x={x * 10} y={y * 10} width="10" height="10" fill={(x + y) % 2 ? '#6b3b1f' : '#e9cf9f'} />;
    })}
    {mode === 'egiregna' ? (
      <>
        <path d="M15 25 L25 15" stroke="#fcd34d" strokeWidth="1.8" strokeDasharray="2 2" />
        <circle cx="15" cy="25" r="3.6" fill="#f0e2c0" stroke="#8c7444" />
        <circle cx="25" cy="15" r="2" fill="#fcd34d" />
      </>
    ) : (
      <>
        <path d="M5 35 L35 5" stroke="#fcd34d" strokeWidth="1.8" strokeDasharray="2 2" />
        <circle cx="5" cy="35" r="3.6" fill="#dc3a2d" stroke="#4a0b07" />
        <circle cx="35" cy="5" r="2" fill="#fcd34d" />
      </>
    )}
  </svg>
);

export default SetupDialog;
