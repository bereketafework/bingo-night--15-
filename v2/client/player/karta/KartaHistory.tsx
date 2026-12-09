// Finished online Karta tables, newest first.
import React, { useCallback, useEffect, useState } from 'react';
import type { KartaHistoryItem } from '../../../shared/karta/table';
import { Badge, EmptyState, Panel, Spinner } from '../../../../components/ui';
import { kartaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { CoinAmount } from '../../components/Coin';
import { ErrorBox } from '../shared';
import { KartaGlyph, ModeBadge, StakeTag } from './parts';

const KartaHistory: React.FC = () => {
  const { t, dateTime, errorText } = useV2Text();
  const [items, setItems] = useState<KartaHistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    kartaApi
      .history()
      .then(setItems)
      .catch((err) => setError(errorText(err)));
  }, [errorText]);
  useEffect(load, [load]);

  const wins = items?.filter((i) => i.won).length ?? 0;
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
          <EmptyState icon={<KartaGlyph className="size-7" />} title={t('karta.history.empty')} />
        ) : (
          <ul className="divide-y divide-white/5">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <KartaGlyph className="size-8 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-100">{t('karta.history.with', { names: item.players.join(', ') })}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                      <ModeBadge mode={item.mode} />
                      {item.stake > 0 && <StakeTag stake={item.stake} />}
                      <span>{t(`karta.format.${item.rules.format}`)}</span>
                      {item.rounds > 0 && <span>· {item.rounds === 1 ? t('karta.history.round_one') : t('karta.history.rounds', { count: item.rounds })}</span>}
                      <span>· {dateTime(item.finishedAt)}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {item.stake > 0 && item.payout !== null && item.payout !== item.stake && (
                    <CoinAmount value={item.payout - item.stake} signed tone="auto" className="text-sm" />
                  )}
                  {item.status === 'cancelled' ? (
                    <Badge>{t('karta.history.cancelled')}</Badge>
                  ) : item.won ? (
                    <Badge tone="green">{t(item.shared ? 'karta.history.shared' : 'karta.history.won')}</Badge>
                  ) : (
                    <Badge tone="red">{t('karta.history.lost')}</Badge>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
};

export default KartaHistory;
