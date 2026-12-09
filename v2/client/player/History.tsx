import React, { useCallback, useEffect, useState } from 'react';
import type { GameHistoryItem } from '../../shared/types';
import { GamepadIcon } from '../../../components/icons';
import { Badge, Button, EmptyState, Panel, SegmentedControl, Spinner } from '../../../components/ui';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { CoinAmount } from '../components/Coin';
import { ErrorBox, usePatternName } from './shared';
import DamaHistory from './dama/DamaHistory';
import KartaHistory from './karta/KartaHistory';
import type { GameKind } from './GameSwitcher';

/** Past games of each game: Bingo, Dama or Karta. */
const History: React.FC<{ game: GameKind }> = ({ game }) => {
  const { t } = useV2Text();
  const [shown, setShown] = useState<GameKind>(game);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{t('player.history.title')}</h1>
          <p className="mt-1 text-sm text-gray-400">{t('player.history.subtitle')}</p>
        </div>
        <SegmentedControl
          label={t('player.history.games')}
          value={shown}
          onChange={setShown}
          options={[
            { value: 'bingo', label: t('game.bingo') },
            { value: 'dama', label: t('game.dama') },
            { value: 'karta', label: t('game.karta') },
          ]}
        />
      </div>
      {shown === 'bingo' ? <BingoHistory /> : shown === 'dama' ? <DamaHistory /> : <KartaHistory />}
    </div>
  );
};

/** Past and current Bingo games with their results. */
const BingoHistory: React.FC = () => {
  const { t, dateTime, errorText } = useV2Text();
  const patternName = usePatternName();
  const [items, setItems] = useState<GameHistoryItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(() => {
    setError(null);
    playerApi
      .history()
      .then((page) => {
        setItems(page.items);
        setCursor(page.nextCursor);
      })
      .catch((err) => setError(errorText(err)));
  }, [errorText]);

  useEffect(load, [load]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await playerApi.history(cursor);
      setItems((current) => [...(current ?? []), ...page.items]);
      setCursor(page.nextCursor);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const wins = items?.filter((i) => i.isWinner).length ?? 0;

  return (
    <div className="space-y-3">
      {items && <p className="text-sm text-gray-400">{t('player.history.summary', { games: items.length, wins })}</p>}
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
          <EmptyState icon={<GamepadIcon />} title={t('player.history.empty')} description={t('player.history.empty_hint')} />
        ) : (
          <ul className="divide-y divide-white/5">
            {items.map((item, index) => (
              <li key={`${item.hubId}-${index}`} className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-100">
                    {item.hubName} <span className="font-mono text-xs text-gray-500">#{item.code}</span>
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-500">
                    <span>{dateTime(item.finishedAt ?? item.createdAt)}</span>
                    <span>· {patternName(item.pattern)}</span>
                    <span>· {t('player.history.players', { count: item.playerCount })}</span>
                    <span className="inline-flex items-center gap-1">
                      · {t('common.stake')} <CoinAmount value={item.stake} />
                    </span>
                  </p>
                </div>
                <Result item={item} />
              </li>
            ))}
          </ul>
        )}
        {cursor && items && (
          <Button size="sm" variant="ghost" className="mt-2 w-full" loading={loadingMore} onClick={loadMore}>
            {t('common.load_more')}
          </Button>
        )}
      </Panel>
    </div>
  );
};

const Result: React.FC<{ item: GameHistoryItem }> = ({ item }) => {
  const { t } = useV2Text();
  if (item.isWinner) {
    return (
      <span className="flex items-center gap-2">
        <Badge tone="green">{t('player.history.won')}</Badge>
        <CoinAmount value={item.payout} signed tone="auto" />
      </span>
    );
  }
  switch (item.entryStatus) {
    case 'active':
      return <Badge tone="amber">{t('player.history.in_progress')}</Badge>;
    case 'completed':
      return (
        <span className="flex items-center gap-2">
          <Badge>{t('player.history.lost')}</Badge>
          <CoinAmount value={-item.stake} signed tone="auto" />
        </span>
      );
    case 'refunded':
      return <Badge tone="blue">{t('player.history.refunded')}</Badge>;
    case 'kicked':
      return <Badge tone="blue">{t('player.history.removed')}</Badge>;
    default:
      return <Badge tone="blue">{t('player.history.left')}</Badge>;
  }
};

export default History;
