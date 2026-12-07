// Finished online Dama matches, newest first.
import React, { useCallback, useEffect, useState } from 'react';
import type { DamaHistoryItem } from '../../../shared/dama/match';
import { Badge, EmptyState, Panel, Spinner } from '../../../../components/ui';
import { damaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { ErrorBox } from '../shared';
import { MiniCap } from './Cap';
import { CoinAmount } from '../../components/Coin';
import { ModeBadge, StakeTag, movesText } from './parts';

const DamaHistory: React.FC = () => {
  const { t, dateTime, errorText } = useV2Text();
  const [items, setItems] = useState<DamaHistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    damaApi
      .history()
      .then(setItems)
      .catch((err) => setError(errorText(err)));
  }, [errorText]);
  useEffect(load, [load]);

  const wins = items?.filter((i) => i.result?.winner === i.side).length ?? 0;
  const games = items?.filter((i) => i.status === 'finished').length ?? 0;

  return (
    <div className="space-y-3">
      {items && items.length > 0 && <p className="text-sm text-gray-400">{t('player.history.summary', { games, wins })}</p>}
      <Panel className="p-2 sm:p-3">
        {error && !items ? (
          <div className="p-3">
            <ErrorBox message={error} onRetry={load} retryLabel={t('common.retry')} />
          </div>
        ) : !items ? (
          <div className="flex justify-center py-12 text-gray-500">
            <Spinner className="size-6" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<MiniCap side="light" className="size-7" />} title={t('dama.history.empty')} description={t('dama.history.empty_hint')} />
        ) : (
          <ul className="divide-y divide-white/5">
            {items.map((item) => {
              const winner = item.result?.winner;
              const reason = item.result ? t(`dama.reason.${item.result.reason}`, { loser: winner ? (winner === item.side ? item.opponentName : t('dama.you')) : '' }) : '';
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <MiniCap side={item.side} className="size-8" />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-100">{t('dama.history.vs', { name: item.opponentName })}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                        <ModeBadge mode={item.rules.mode} />
                        {item.stake > 0 && <StakeTag stake={item.stake} />}
                        <span>{t(`dama.time.${item.timeControl}`)}</span>
                        <span>· {dateTime(item.finishedAt)}</span>
                        {item.plies > 0 && <span>· {movesText(t, item.plies)}</span>}
                      </p>
                      {reason && <p className="mt-0.5 text-xs text-gray-500">{reason}</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {item.stake > 0 && item.payout !== null && item.payout !== item.stake && (
                      <CoinAmount value={item.payout - item.stake} signed tone="auto" className="text-sm" />
                    )}
                    {item.status === 'cancelled' || !item.result ? (
                      <Badge>{t('dama.history.cancelled')}</Badge>
                    ) : !winner ? (
                      <Badge tone="blue">{t('dama.history.draw')}</Badge>
                    ) : winner === item.side ? (
                      <Badge tone="green">{t('dama.history.won')}</Badge>
                    ) : (
                      <Badge tone="red">{t('dama.history.lost')}</Badge>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
};

export default DamaHistory;
