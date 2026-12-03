import React from 'react';
import type { HubSummary } from '../../shared/types';
import WinningPatternVisualizer from '../../../components/WinningPatternVisualizer';
import { Badge, Button, cx } from '../../../components/ui';
import { useV2Text } from '../i18n';
import { CoinAmount } from '../components/Coin';
import { LockIcon } from './icons';
import { isPattern, usePatternName } from './shared';

/** One open hub in the lobby list. */
const HubListCard: React.FC<{
  hub: HubSummary;
  spendable: number;
  paused: boolean;
  busy: boolean;
  disabled: boolean;
  onJoin: () => void;
}> = ({ hub, spendable, paused, busy, disabled, onJoin }) => {
  const { t, ago } = useV2Text();
  const patternName = usePatternName();
  const full = hub.playerCount >= hub.maxPlayers;
  const affordable = spendable >= hub.stake;
  const fill = Math.min(100, (hub.playerCount / hub.maxPlayers) * 100);

  let label = hub.visibility === 'private' ? t('player.lobby.request_join') : t('player.lobby.join');
  if (full) label = t('player.lobby.full');
  else if (!affordable) label = t('player.lobby.need_coins_short', { amount: hub.stake });

  return (
    <article className="flex flex-col rounded-2xl bg-gray-900/70 p-4 shadow-xl shadow-black/20 ring-1 ring-white/10 transition hover:ring-amber-400/30">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 truncate font-display text-base font-bold text-white">
            {hub.visibility === 'private' && <LockIcon className="size-4 shrink-0 text-gray-400" />}
            <span className="truncate">{hub.name}</span>
          </h3>
          <p className="truncate text-xs text-gray-400">{t('player.lobby.hosted_by', { name: hub.ownerName })}</p>
        </div>
        <CoinAmount value={hub.stake} className="shrink-0 text-lg text-amber-200" />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {isPattern(hub.pattern) && <WinningPatternVisualizer pattern={hub.pattern} size="tiny" />}
        <Badge>{patternName(hub.pattern)}</Badge>
        <Badge tone={hub.visibility === 'private' ? 'violet' : 'gray'}>{t(`hub.visibility.${hub.visibility}`)}</Badge>
        <Badge tone="gray">{t(`speed.${hub.speed}`)}</Badge>
      </div>

      <div className="mt-3">
        <div className="flex items-center justify-between text-xs text-gray-400">
          <span>{t('player.lobby.players_count', { count: hub.playerCount, max: hub.maxPlayers })}</span>
          <span className="flex items-center gap-1">
            {t('player.lobby.prize_now')} <CoinAmount value={hub.prizePreview} className="text-emerald-300" />
          </span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/5" aria-hidden="true">
          <div className={cx('h-full rounded-full', full ? 'bg-rose-400' : 'bg-emerald-400')} style={{ width: `${fill}%` }} />
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="text-xs text-gray-500">{hub.expiresAt ? t('player.lobby.closes', { when: ago(hub.expiresAt) }) : ''}</span>
        <Button
          size="sm"
          variant={hub.visibility === 'private' ? 'secondary' : 'primary'}
          disabled={full || !affordable || paused || disabled}
          loading={busy}
          onClick={onJoin}
          title={!affordable ? t('player.lobby.need_coins', { amount: hub.stake }) : undefined}
        >
          {label}
        </Button>
      </div>
    </article>
  );
};

export default HubListCard;
