// Pieces shared by the hub screens: header, card view, fairness proof.
import React, { useState } from 'react';
import type { BingoCard as Card, Player } from '../../../../types';
import type { HubDetail } from '../../../shared/types';
import { verifyDraw } from '../../../shared/fairness';
import BingoCardView from '../../../../components/BingoCard';
import WinningPatternVisualizer from '../../../../components/WinningPatternVisualizer';
import { CheckCircleIcon, CheckIcon, CopyIcon, WarningIcon } from '../../../../components/icons';
import { Badge, Button, IconButton, Panel, Spinner, cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { CoinAmount } from '../../components/Coin';
import { ShieldCheckIcon } from '../icons';
import { HubStatusBadge, isPattern, useCopy, usePatternName } from '../shared';

/** Hub title, join code and money summary. */
export const HubHeader: React.FC<{ hub: HubDetail; actions?: React.ReactNode }> = ({ hub, actions }) => {
  const { t } = useV2Text();
  const patternName = usePatternName();
  const { copy, copied } = useCopy();
  const over = hub.status === 'finished';
  const prize = over ? hub.prizeEach : hub.prizePreview;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <HubStatusBadge status={hub.status} />
            <Badge tone={hub.visibility === 'private' ? 'violet' : 'gray'}>{t(`hub.visibility.${hub.visibility}`)}</Badge>
            <span className="flex items-center gap-1 rounded-full bg-white/5 py-0.5 pr-1 pl-2.5 font-mono text-xs font-bold tracking-[0.2em] text-amber-200 ring-1 ring-white/10">
              {hub.code}
              <button
                type="button"
                onClick={() => copy(hub.code)}
                aria-label={copied === hub.code ? t('common.copied') : t('player.hub.copy_code')}
                title={copied === hub.code ? t('common.copied') : t('player.hub.copy_code')}
                className="grid size-6 place-items-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white"
              >
                {copied === hub.code ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
              </button>
            </span>
          </div>
          <h1 className="mt-2 truncate font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{hub.name}</h1>
          <p className="mt-0.5 text-sm text-gray-400">{t('player.lobby.hosted_by', { name: hub.ownerName })}</p>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t('common.stake')}>
          <CoinAmount value={hub.stake} className="text-amber-200" />
        </Stat>
        <Stat label={t('common.pot')}>
          <CoinAmount value={hub.pot} />
        </Stat>
        <Stat label={over ? t('player.hub.prize_each') : t('player.hub.prize_now')}>
          <CoinAmount value={prize} className="text-emerald-300" />
        </Stat>
        <Stat label={t('common.pattern')}>
          <span className="flex items-center justify-end gap-2 sm:justify-start">
            {isPattern(hub.pattern) && <WinningPatternVisualizer pattern={hub.pattern} size="tiny" />}
            <span className="truncate text-sm">{patternName(hub.pattern)}</span>
          </span>
        </Stat>
      </dl>
      <p className="text-xs text-gray-500">
        {t('player.hub.fee_note', { fee: hub.feePercent, speed: t(`speed.${hub.speed}`), seconds: (hub.callIntervalMs / 1000).toFixed(1) })}
      </p>
    </div>
  );
};

const Stat: React.FC<{ label: React.ReactNode; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-2 rounded-xl bg-gray-900/70 px-3 py-2.5 ring-1 ring-white/10 sm:block">
    <dt className="text-xs font-medium text-gray-400">{label}</dt>
    <dd className="min-w-0 text-right font-semibold text-white sm:mt-0.5 sm:text-left sm:text-lg">{children}</dd>
  </div>
);

/** A bingo card using the shared v1 card component. */
export const CardView: React.FC<{
  name: string;
  card: Card;
  marks: boolean[][];
  winningCells?: [number, number][];
  isWinner?: boolean;
  interactive?: boolean;
  onToggle?: (row: number, col: number) => void;
  tag?: React.ReactNode;
  className?: string;
}> = ({ name, card, marks, winningCells = [], isWinner = false, interactive, onToggle, tag, className }) => {
  const player: Player = {
    id: name,
    name,
    isHuman: true,
    card,
    markedCells: marks,
    isWinner,
    winningCells,
    isVisible: true,
  };
  return (
    <BingoCardView
      player={player}
      isInteractive={interactive}
      onToggleMark={onToggle ? (_id, row, col) => onToggle(row, col) : undefined}
      tag={tag}
      className={className}
    />
  );
};

type Verification = { phase: 'idle' } | { phase: 'running' } | { phase: 'done'; hashMatches: boolean; sequenceMatches: boolean } | { phase: 'unsupported' } | { phase: 'error' };

/** The provably-fair proof: published seed hash, and once over, the seed with a verify button. */
export const FairnessPanel: React.FC<{ hub: HubDetail; className?: string }> = ({ hub, className }) => {
  const { t } = useV2Text();
  const [state, setState] = useState<Verification>({ phase: 'idle' });

  const verify = async () => {
    if (!hub.seed) return;
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      setState({ phase: 'unsupported' });
      return;
    }
    setState({ phase: 'running' });
    try {
      const result = await verifyDraw({ hubId: hub.id, seed: hub.seed, seedHash: hub.seedHash, called: hub.called });
      setState({ phase: 'done', hashMatches: result.hashMatches, sequenceMatches: result.sequenceMatches });
    } catch {
      setState({ phase: 'error' });
    }
  };

  return (
    <Panel className={cx('p-4 sm:p-5', className)}>
      <div className="flex items-start gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-400/10 text-emerald-300 ring-1 ring-emerald-400/20">
          <ShieldCheckIcon className="size-5" />
        </div>
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold text-white">{t('player.fair.title')}</h2>
          <p className="mt-0.5 text-sm text-gray-400">{hub.seed ? t('player.fair.revealed') : t('player.fair.committed')}</p>
        </div>
      </div>
      <div className="mt-4 space-y-3">
        <CopyValue label={t('player.fair.seed_hash')} value={hub.seedHash} />
        {hub.seed && <CopyValue label={t('player.fair.seed')} value={hub.seed} />}
      </div>
      {hub.seed && hub.called.length > 0 && (
        <div className="mt-4">
          <Button size="sm" icon={<ShieldCheckIcon />} onClick={verify} loading={state.phase === 'running'}>
            {t('player.fair.verify')}
          </Button>
          <div aria-live="polite" className="mt-3 space-y-1.5 text-sm">
            {state.phase === 'done' && (
              <>
                <Check ok={state.hashMatches} label={state.hashMatches ? t('player.fair.hash_ok') : t('player.fair.hash_bad')} />
                <Check
                  ok={state.sequenceMatches}
                  label={state.sequenceMatches ? t('player.fair.sequence_ok', { count: hub.called.length }) : t('player.fair.sequence_bad')}
                />
              </>
            )}
            {state.phase === 'unsupported' && <p className="text-amber-200">{t('player.fair.unsupported')}</p>}
            {state.phase === 'error' && <p className="text-rose-300">{t('player.fair.error')}</p>}
            {state.phase === 'running' && (
              <p className="flex items-center gap-2 text-gray-400">
                <Spinner /> {t('player.fair.checking')}
              </p>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
};

const CopyValue: React.FC<{ label: string; value: string }> = ({ label, value }) => {
  const { t } = useV2Text();
  const { copy, copied } = useCopy();
  return (
    <div>
      <p className="text-xs font-medium text-gray-400">{label}</p>
      <div className="mt-1 flex items-center gap-1">
        <code className="min-w-0 flex-1 truncate rounded-md bg-black/30 px-2 py-1 font-mono text-[11px] text-gray-300 ring-1 ring-white/5" title={value}>
          {value}
        </code>
        <IconButton
          size="sm"
          variant="ghost"
          label={copied === value ? t('common.copied') : t('common.copy')}
          icon={copied === value ? <CheckIcon /> : <CopyIcon />}
          onClick={() => copy(value)}
        />
      </div>
    </div>
  );
};

const Check: React.FC<{ ok: boolean; label: string }> = ({ ok, label }) => (
  <p className={cx('flex items-center gap-2', ok ? 'text-emerald-300' : 'text-rose-300')}>
    {ok ? <CheckCircleIcon className="size-5 shrink-0" /> : <WarningIcon className="size-5 shrink-0" />}
    {label}
  </p>
);
