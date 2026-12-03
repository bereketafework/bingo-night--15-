import React, { useState } from 'react';
import type { HubDetail } from '../../shared/types';
import { verifyDraw } from '../../shared/fairness';
import { adminApi } from '../api';
import { Badge, Button, Modal } from '../../../components/ui';
import { CheckCircleIcon, WarningIcon } from '../../../components/icons';
import BingoCard from '../../../components/BingoCard';
import { NumberBoard } from '../../../components/NumberBoard';
import { marksFromCalls } from '../../../services/gameLogic';
import { CoinAmount } from '../components/Coin';
import { useV2Text } from '../i18n';
import LedgerTxList from './LedgerTxList';
import { CancelHubDialog, cancelReasonText } from './HubsTab';
import {
  CopyButton,
  ErrorBlock,
  HubStatusBadge,
  KeyValues,
  ListState,
  LoadingBlock,
  LoadMore,
  Mono,
  OnlineDot,
  useAdminNav,
  usePaged,
  useResource,
} from './kit';

const HubMovements: React.FC<{ hubId: string; version: number }> = ({ hubId, version }) => {
  const { t } = useV2Text();
  const list = usePaged((cursor) => adminApi.ledger({ hubId, cursor }), [hubId, version]);
  return (
    <ListState loading={list.loading} error={list.error} empty={list.items.length === 0} emptyTitle={t('admin.hub.no_movements')} onRetry={list.reload}>
      <LedgerTxList items={list.items} />
      <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
    </ListState>
  );
};

const Fairness: React.FC<{ hub: HubDetail }> = ({ hub }) => {
  const { t, errorText } = useV2Text();
  const [result, setResult] = useState<{ hashMatches: boolean; sequenceMatches: boolean } | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const check = async () => {
    if (!hub.seed) return;
    setChecking(true);
    setError(null);
    try {
      setResult(await verifyDraw({ hubId: hub.id, seed: hub.seed, seedHash: hub.seedHash, called: hub.called }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-2 rounded-2xl bg-black/20 p-4 text-sm ring-1 ring-white/5">
      <h3 className="text-xs font-semibold tracking-wider text-gray-400 uppercase">{t('admin.hub.fairness')}</h3>
      <p className="text-xs text-gray-500">{t('admin.hub.fairness_hint')}</p>
      <p className="flex items-center gap-1 break-all">
        <span className="shrink-0 text-gray-500">{t('admin.hub.seed_hash')}:</span>
        <Mono>{hub.seedHash}</Mono>
        <CopyButton value={hub.seedHash} />
      </p>
      <p className="flex items-center gap-1 break-all">
        <span className="shrink-0 text-gray-500">{t('admin.hub.seed')}:</span>
        {hub.seed ? (
          <>
            <Mono>{hub.seed}</Mono>
            <CopyButton value={hub.seed} />
          </>
        ) : (
          <span className="text-gray-500">{t('admin.hub.seed_hidden')}</span>
        )}
      </p>
      {hub.seed && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" loading={checking} onClick={check}>
            {t('admin.hub.verify_draw')}
          </Button>
          {result &&
            (result.hashMatches && result.sequenceMatches ? (
              <Badge tone="green">
                <CheckCircleIcon className="size-3.5" /> {t('admin.hub.verify_ok')}
              </Badge>
            ) : (
              <Badge tone="red">
                <WarningIcon className="size-3.5" /> {t('admin.hub.verify_failed')}
              </Badge>
            ))}
          {error && <span className="text-xs text-rose-300">{error}</span>}
        </div>
      )}
    </div>
  );
};

const HubDetailView: React.FC<{ hubId: string }> = ({ hubId }) => {
  const { t, dateTime, coins } = useV2Text();
  const nav = useAdminNav();
  const { data: hub, loading, error, reload } = useResource(() => adminApi.hub(hubId), [hubId]);
  const [cancelling, setCancelling] = useState(false);
  const [version, setVersion] = useState(0);

  if (loading && !hub) return <LoadingBlock className="py-24" />;
  if (error && !hub) return <ErrorBlock error={error} onRetry={() => reload()} className="py-24" />;
  if (!hub) return null;
  const live = hub.status === 'waiting' || hub.status === 'running';
  const current = hub.called.length ? hub.called[hub.called.length - 1] : null;

  return (
    <div className="space-y-6 p-5 pt-12 sm:p-6 sm:pt-12">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate font-display text-2xl font-extrabold text-white">{hub.name}</h2>
            <HubStatusBadge status={hub.status} />
            <Badge>{t(`hub.visibility.${hub.visibility}`)}</Badge>
          </div>
          <Mono className="mt-1 block">
            {hub.code} · {hub.id}
          </Mono>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => reload(true)}>
            {t('admin.refresh')}
          </Button>
          {live && (
            <Button size="sm" variant="secondary" className="text-rose-200" onClick={() => setCancelling(true)}>
              {t('admin.hubs.cancel')}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
          <KeyValues
            items={[
              [
                t('admin.hubs.owner'),
                <button key="o" type="button" onClick={() => nav.openPlayer(hub.ownerId)} className="text-sky-300 hover:underline">
                  {hub.ownerName}
                </button>,
              ],
              [t('common.stake'), <CoinAmount key="s" value={hub.stake} />],
              [t('common.pattern'), hub.pattern],
              [t('admin.hub.speed'), t(`speed.${hub.speed}`)],
              [t('common.players'), `${hub.playerCount} / ${hub.maxPlayers} (${t('admin.hub.min', { min: hub.minPlayers })})`],
              [t('common.fee'), `${hub.feePercent}%`],
              [t('common.pot'), <CoinAmount key="p" value={hub.pot} />],
              ...(hub.status === 'finished'
                ? ([
                    [t('admin.hub.fee_taken'), <CoinAmount key="f" value={hub.fee} />],
                    [t('admin.hub.prize_each'), <CoinAmount key="e" value={hub.prizeEach} className="text-emerald-300" />],
                    [t('admin.hub.winning_number'), hub.winningNumber ?? '—'],
                  ] as [React.ReactNode, React.ReactNode][])
                : []),
              [t('admin.hub.created'), dateTime(hub.createdAt)],
              [t('admin.hub.started'), dateTime(hub.startedAt)],
              [t('admin.hub.finished'), dateTime(hub.finishedAt)],
              ...(hub.cancelReason ? ([[t('common.reason'), cancelReasonText(t, hub.cancelReason)]] as [React.ReactNode, React.ReactNode][]) : []),
            ]}
          />
        </div>
        <div className="space-y-4">
          <div className="rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
            <h3 className="mb-3 text-xs font-semibold tracking-wider text-gray-400 uppercase">
              {t('common.players')} ({hub.players.length})
            </h3>
            {hub.players.length === 0 ? (
              <p className="text-sm text-gray-500">{t('common.none')}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {hub.players.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => nav.openPlayer(p.id)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-sm text-gray-200 ring-1 ring-white/10 hover:bg-white/10"
                    >
                      <OnlineDot online={p.online} />
                      {p.name}
                      {p.isOwner && <Badge tone="amber">{t('admin.hub.owner_badge')}</Badge>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Fairness hub={hub} />
        </div>
      </div>

      <div>
        <h3 className="mb-3 text-xs font-semibold tracking-wider text-gray-400 uppercase">
          {t('admin.hub.called', { count: hub.called.length })}
        </h3>
        <NumberBoard called={hub.called} current={hub.status === 'running' ? current : null} />
      </div>

      {hub.winners.length > 0 && (
        <div>
          <h3 className="mb-3 text-xs font-semibold tracking-wider text-gray-400 uppercase">{t('admin.hubs.winners')}</h3>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {hub.winners.map((w) => (
              <div key={w.playerId} className="space-y-2">
                <p className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-amber-300">{w.name}</span>
                  <CoinAmount value={w.payout} className="text-emerald-300" />
                </p>
                <BingoCard
                  player={{
                    id: w.playerId,
                    name: w.name,
                    isHuman: false,
                    card: w.card,
                    markedCells: marksFromCalls(w.card, hub.called),
                    isWinner: true,
                    winningCells: w.winningCells,
                    isVisible: true,
                  }}
                />
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-gray-500">
            {t('admin.hub.split_hint', { pot: coins(hub.pot), fee: coins(hub.fee), winners: hub.winners.length })}
          </p>
        </div>
      )}

      {nav.isSuperAdmin && (
        <div className="overflow-hidden rounded-2xl ring-1 ring-white/10">
          <h3 className="border-b border-white/10 px-5 py-3 text-xs font-semibold tracking-wider text-gray-400 uppercase">
            {t('admin.hub.movements')}
          </h3>
          <HubMovements hubId={hub.id} version={version} />
        </div>
      )}

      {cancelling && (
        <CancelHubDialog
          hub={hub}
          onClose={() => setCancelling(false)}
          onDone={() => {
            setCancelling(false);
            reload(true);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
};

const HubDetailModal: React.FC<{ hubId: string | null; onClose: () => void }> = ({ hubId, onClose }) => {
  const { t } = useV2Text();
  return (
    <Modal open={!!hubId} onClose={onClose} title={t('admin.hub.title')} size="xl">
      {hubId && <HubDetailView key={hubId} hubId={hubId} />}
    </Modal>
  );
};

export default HubDetailModal;
