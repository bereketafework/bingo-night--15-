import React, { useEffect, useMemo, useState } from 'react';
import { type CallSpeed, CALL_SPEEDS, type PublicEconomyConfig, feeBps, splitPot } from '../../shared/config';
import type { CreateHubInput, HubSummary } from '../../shared/types';
import WinningPatternVisualizer from '../../../components/WinningPatternVisualizer';
import { Button, FieldLabel, Modal, SegmentedControl, TextField, cx } from '../../../components/ui';
import { useV2Text } from '../i18n';
import { CoinAmount } from '../components/Coin';
import { isPattern, usePatternName } from './shared';
import CardPicker, { type CardPickerState, cardChoiceOf, initialCardPicker } from './cards/CardPicker';

/** Form for a new hub. The creator's own stake is taken when the hub is created. */
const CreateHubDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  config: PublicEconomyConfig;
  spendable: number;
  hubs: HubSummary[];
  initialStake: number | null;
  busy: boolean;
  onCreate: (input: CreateHubInput) => void;
}> = ({ open, onClose, config, spendable, hubs, initialStake, busy, onCreate }) => {
  const { t, coins } = useV2Text();
  const patternName = usePatternName();

  const defaultStake = () => {
    if (initialStake && config.stakeOptions.includes(initialStake)) return initialStake;
    return [...config.stakeOptions].reverse().find((s) => s <= spendable) ?? config.stakeOptions[0];
  };

  const [name, setName] = useState('');
  const [stake, setStake] = useState<number>(defaultStake);
  const [customStake, setCustomStake] = useState('');
  const [pattern, setPattern] = useState(config.enabledPatterns[0]);
  const [maxPlayers, setMaxPlayers] = useState(() => Math.max(config.minPlayersToStart, Math.min(10, config.maxPlayersPerHub)));
  const [speed, setSpeed] = useState<CallSpeed>('normal');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [autoStart, setAutoStart] = useState(true);
  const [picker, setPicker] = useState<CardPickerState>(initialCardPicker);

  // Fresh defaults every time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setStake(defaultStake());
    setCustomStake('');
    setPicker(initialCardPicker());
    if (!config.enabledPatterns.includes(pattern)) setPattern(config.enabledPatterns[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const custom = customStake.trim() !== '';
  const customValue = Number(customStake);
  const customValid = !custom || (Number.isInteger(customValue) && customValue >= config.minStake && customValue <= config.maxStake);
  const effectiveStake = custom ? customValue : stake;
  const affordable = spendable >= effectiveStake;
  const openAtStake = hubs.filter((h) => h.status === 'waiting' && h.stake === effectiveStake).length;
  const atLimit = openAtStake >= config.maxOpenHubsPerStake;
  const maxValid = Number.isInteger(maxPlayers) && maxPlayers >= config.minPlayersToStart && maxPlayers <= config.maxPlayersPerHub;

  const prizeIfFull = useMemo(
    () => (Number.isFinite(effectiveStake) && maxValid ? splitPot(effectiveStake * maxPlayers, feeBps(config.houseFeePercent), 1).prizeEach : 0),
    [effectiveStake, maxPlayers, maxValid, config.houseFeePercent],
  );

  const cardChoice = cardChoiceOf(picker, config);
  const canSubmit =
    !busy && customValid && affordable && maxValid && !atLimit && !config.newHubsPaused && Number.isFinite(effectiveStake) && cardChoice !== null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !cardChoice) return;
    onCreate({ name: name.trim() || undefined, stake: effectiveStake, pattern, maxPlayers, speed, visibility, autoStart, card: cardChoice });
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={t('player.create.title')} size="lg">
      <form onSubmit={submit} className="p-5 sm:p-6">
        <h2 className="pr-8 font-display text-xl font-bold text-white">{t('player.create.title')}</h2>
        <p className="mt-1 text-sm text-gray-400">{t('player.create.subtitle')}</p>

        <div className="mt-5 space-y-5">
          <TextField
            label={
              <>
                {t('player.create.name')} <span className="text-gray-500">({t('common.optional')})</span>
              </>
            }
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('player.create.name_placeholder')}
          />

          <div>
            <FieldLabel>{t('common.stake')}</FieldLabel>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('common.stake')}>
              {config.stakeOptions.map((option) => {
                const active = !custom && stake === option;
                const count = hubs.filter((h) => h.status === 'waiting' && h.stake === option).length;
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setStake(option);
                      setCustomStake('');
                    }}
                    className={cx(
                      'flex flex-col items-center rounded-xl px-3 py-2 ring-1 transition',
                      active ? 'bg-amber-400 text-gray-950 ring-amber-400' : 'bg-white/[0.04] text-gray-100 ring-white/10 hover:ring-amber-400/50',
                      spendable < option && !active && 'opacity-50',
                    )}
                  >
                    <span className="font-mono text-sm font-bold">{coins(option)}</span>
                    <span className={cx('text-[10px]', active ? 'text-gray-800' : 'text-gray-500')}>
                      {t('player.create.open_count', { count, max: config.maxOpenHubsPerStake })}
                    </span>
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
            {!affordable && Number.isFinite(effectiveStake) && (
              <p className="mt-2 text-sm text-rose-300">{t('player.lobby.need_coins', { amount: effectiveStake })}</p>
            )}
            {atLimit && <p className="mt-2 text-sm text-amber-200">{t('error.STAKE_HUB_LIMIT', { limit: config.maxOpenHubsPerStake, stake: effectiveStake })}</p>}
          </div>

          <div>
            <FieldLabel>{t('common.pattern')}</FieldLabel>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('common.pattern')}>
              {config.enabledPatterns.map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={pattern === p}
                  onClick={() => setPattern(p)}
                  className={cx(
                    'flex items-center gap-2 rounded-xl p-2.5 text-left text-sm font-medium ring-1 transition',
                    pattern === p ? 'bg-amber-400/10 text-white ring-amber-400/60' : 'bg-white/[0.03] text-gray-300 ring-white/10 hover:bg-white/[0.06]',
                  )}
                >
                  {isPattern(p) && <WinningPatternVisualizer pattern={p} size="tiny" />}
                  <span className="min-w-0 truncate">{patternName(p)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <TextField
              label={t('player.create.max_players', { min: config.minPlayersToStart, max: config.maxPlayersPerHub })}
              type="number"
              inputMode="numeric"
              min={config.minPlayersToStart}
              max={config.maxPlayersPerHub}
              value={Number.isFinite(maxPlayers) ? String(maxPlayers) : ''}
              onChange={(e) => setMaxPlayers(e.target.value === '' ? NaN : Number(e.target.value))}
              error={maxValid ? undefined : t('player.create.max_players_error', { min: config.minPlayersToStart, max: config.maxPlayersPerHub })}
            />
            <div>
              <FieldLabel>{t('player.create.speed')}</FieldLabel>
              <SegmentedControl
                label={t('player.create.speed')}
                value={speed}
                onChange={setSpeed}
                options={CALL_SPEEDS.map((s) => ({ value: s, label: t(`speed.${s}`) }))}
              />
              <p className="mt-1.5 text-xs text-gray-500">
                {t('player.create.speed_hint', { seconds: (config.callIntervalsMs[speed] / 1000).toFixed(1) })}
              </p>
            </div>
          </div>

          <div>
            <FieldLabel>{t('player.create.who_can_join')}</FieldLabel>
            <SegmentedControl
              label={t('player.create.who_can_join')}
              value={visibility}
              onChange={setVisibility}
              options={[
                { value: 'public', label: t('hub.visibility.public') },
                { value: 'private', label: t('hub.visibility.private') },
              ]}
            />
            <p className="mt-1.5 text-xs text-gray-500">
              {visibility === 'public' ? t('player.create.public_hint') : t('player.create.private_hint')}
            </p>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/10">
            <input type="checkbox" checked={autoStart} onChange={(e) => setAutoStart(e.target.checked)} className="mt-0.5 size-4 accent-amber-400" />
            <span>
              <span className="block text-sm font-medium text-white">{t('player.create.auto_start')}</span>
              <span className="block text-xs text-gray-400">{t('player.create.auto_start_hint')}</span>
            </span>
          </label>

          <CardPicker value={picker} onChange={setPicker} config={config} />

          <div className="rounded-xl bg-emerald-400/[0.06] p-3 text-sm ring-1 ring-emerald-400/20">
            <p className="flex flex-wrap items-center gap-1.5 text-gray-200">
              {t('player.create.summary_stake')} <CoinAmount value={Number.isFinite(effectiveStake) ? effectiveStake : 0} className="text-amber-200" />
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-gray-400">
              {t('player.create.summary_prize', { fee: config.houseFeePercent })} <CoinAmount value={prizeIfFull} className="text-emerald-300" />
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!canSubmit}>
            {t('player.create.submit')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default CreateHubDialog;
