// Everything about one player: profile, balances, stats, requests, games and
// the full coin movement history, plus suspend / adjust actions.
import React, { useState } from 'react';
import type { WalletBucket } from '../../shared/config';
import type { AdminPlayerDetail, CoinRequest } from '../../shared/types';
import { adminApi } from '../api';
import { Badge, Button, Modal, SegmentedControl, TextField, cx } from '../../../components/ui';
import { KeyIcon, WarningIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { CoinAmount } from '../components/Coin';
import { useV2Text } from '../i18n';
import LedgerTxList from './LedgerTxList';
import { RequestActions, ReviewDialog } from './RequestsTab';
import {
  Callout,
  ErrorBlock,
  HubStatusBadge,
  KeyValues,
  ListState,
  LoadingBlock,
  LoadMore,
  Mono,
  OnlineDot,
  PlayerStatusBadge,
  RequestStatusBadge,
  SelectField,
  TableWrap,
  Td,
  TextAreaField,
  Th,
  THead,
  TX_TYPES,
  useAdminNav,
  usePaged,
  useResource,
} from './kit';

// --- Suspend / reactivate ---

const StatusDialog: React.FC<{ player: AdminPlayerDetail; open: boolean; onClose: () => void; onDone: () => void }> = ({
  player,
  open,
  onClose,
  onDone,
}) => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const suspend = player.status === 'active';
  const valid = !suspend || reason.trim().length >= 5;

  const submit = async () => {
    setBusy(true);
    try {
      await adminApi.setPlayerStatus(player.id, suspend ? 'suspended' : 'active', reason.trim() || undefined);
      toast.success(t(suspend ? 'admin.player.suspended_toast' : 'admin.player.reactivated_toast', { name: player.name }));
      setReason('');
      onDone();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const title = t(suspend ? 'admin.player.suspend_title' : 'admin.player.reactivate_title', { name: player.name });
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} size="sm" showClose={false}>
      <div className="space-y-4 p-6">
        <h2 className="font-display text-lg font-bold text-white">{title}</h2>
        <Callout tone={suspend ? 'red' : 'blue'}>{t(suspend ? 'admin.player.suspend_effect' : 'admin.player.reactivate_effect')}</Callout>
        <TextAreaField
          label={suspend ? t('admin.player.suspend_reason') : `${t('common.reason')} (${t('common.optional')})`}
          value={reason}
          onChange={setReason}
          maxLength={500}
          error={suspend && reason.length > 0 && !valid ? t('admin.reason_min') : undefined}
          data-autofocus
        />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={suspend ? 'danger' : 'primary'} loading={busy} disabled={!valid} onClick={submit}>
            {t(suspend ? 'admin.player.suspend' : 'admin.player.reactivate')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

// --- Balance adjustment (Super Admin) ---

const AdjustDialog: React.FC<{ player: AdminPlayerDetail; open: boolean; onClose: () => void; onDone: () => void }> = ({
  player,
  open,
  onClose,
  onDone,
}) => {
  const { t, coins, errorText } = useV2Text();
  const toast = useToast();
  const [bucket, setBucket] = useState<WalletBucket>('purchased');
  const [direction, setDirection] = useState<'credit' | 'debit'>('credit');
  const [amountText, setAmountText] = useState('');
  const [source, setSource] = useState<'issuance' | 'vault'>('issuance');
  const [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);

  const amount = Number(amountText);
  const amountValid = Number.isSafeInteger(amount) && amount > 0 && amount <= 1_000_000_000;
  const available = player.balances[bucket];
  const overdraw = direction === 'debit' && amountValid && amount > available;
  const valid = amountValid && !overdraw && reason.trim().length >= 5;

  const reset = () => {
    setAmountText('');
    setReason('');
    setReviewing(false);
  };
  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const submit = async () => {
    setBusy(true);
    try {
      await adminApi.adjustBalance(player.id, {
        bucket,
        amount: direction === 'credit' ? amount : -amount,
        reason: reason.trim(),
        source: direction === 'credit' ? source : undefined,
      });
      toast.success(t('admin.adjust.done', { name: player.name }));
      reset();
      onDone();
    } catch (err) {
      toast.error(errorText(err));
      setReviewing(false);
    } finally {
      setBusy(false);
    }
  };

  const effect =
    direction === 'credit'
      ? t(source === 'issuance' ? 'admin.adjust.effect_credit_issuance' : 'admin.adjust.effect_credit_vault', {
          amount: coins(amount || 0),
          bucket: t(`bucket.${bucket}`),
          name: player.name,
        })
      : t('admin.adjust.effect_debit', { amount: coins(amount || 0), bucket: t(`bucket.${bucket}`), name: player.name });

  return (
    <Modal open={open} onClose={close} title={t('admin.adjust.title')} size="md" dismissible={!busy}>
      <div className="space-y-4 p-6">
        <h2 className="font-display text-lg font-bold text-white">{t('admin.adjust.title')}</h2>
        {!reviewing ? (
          <>
            <Callout tone="amber">{t('admin.adjust.warning')}</Callout>
            <div>
              <p className="mb-1.5 text-sm font-medium text-gray-300">{t('admin.adjust.direction')}</p>
              <SegmentedControl
                label={t('admin.adjust.direction')}
                value={direction}
                onChange={setDirection}
                options={[
                  { value: 'credit', label: t('admin.adjust.credit') },
                  { value: 'debit', label: t('admin.adjust.debit') },
                ]}
              />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-medium text-gray-300">{t('admin.adjust.bucket')}</p>
              <SegmentedControl
                label={t('admin.adjust.bucket')}
                value={bucket}
                onChange={setBucket}
                options={(['bonus', 'purchased', 'winnings'] as WalletBucket[]).map((b) => ({ value: b, label: t(`bucket.${b}`) }))}
              />
              <p className="mt-1.5 text-xs text-gray-500">{t('admin.adjust.current', { amount: coins(available) })}</p>
            </div>
            <TextField
              label={t('common.amount')}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              error={amountText && !amountValid ? t('admin.adjust.amount_invalid') : overdraw ? t('admin.adjust.overdraw', { amount: coins(available) }) : undefined}
            />
            {direction === 'credit' && (
              <div>
                <p className="mb-1.5 text-sm font-medium text-gray-300">{t('admin.adjust.source')}</p>
                <SegmentedControl
                  label={t('admin.adjust.source')}
                  value={source}
                  onChange={setSource}
                  options={[
                    { value: 'issuance', label: t('admin.adjust.source_issuance') },
                    { value: 'vault', label: t('admin.adjust.source_vault') },
                  ]}
                />
                <p className="mt-1.5 text-xs text-gray-500">
                  {t(source === 'issuance' ? 'admin.adjust.source_issuance_hint' : 'admin.adjust.source_vault_hint')}
                </p>
              </div>
            )}
            {direction === 'debit' && <p className="text-xs text-gray-500">{t('admin.adjust.debit_hint')}</p>}
            <TextAreaField
              label={t('common.reason')}
              value={reason}
              onChange={setReason}
              maxLength={500}
              hint={t('admin.adjust.reason_hint')}
              error={reason.length > 0 && reason.trim().length < 5 ? t('admin.reason_min') : undefined}
            />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={close}>{t('common.cancel')}</Button>
              <Button variant="primary" disabled={!valid} onClick={() => setReviewing(true)}>
                {t('admin.adjust.review')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Callout tone={direction === 'credit' ? 'amber' : 'red'}>
              <p className="font-semibold">{effect}</p>
              <p className="mt-1 opacity-80">
                {t('common.reason')}: {reason.trim()}
              </p>
            </Callout>
            <p className="text-sm text-gray-400">{t('admin.adjust.permanent')}</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button onClick={() => setReviewing(false)} disabled={busy}>
                {t('common.back')}
              </Button>
              <Button variant={direction === 'credit' ? 'primary' : 'danger'} loading={busy} onClick={submit} data-autofocus>
                {t('admin.adjust.confirm')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

// --- Sections ---

const Movements: React.FC<{ playerId: string; version: number }> = ({ playerId, version }) => {
  const { t } = useV2Text();
  const [type, setType] = useState('all');
  const list = usePaged((cursor) => adminApi.playerMovements(playerId, { cursor, type: type === 'all' ? undefined : type }), [playerId, type, version]);
  return (
    <div>
      <div className="flex justify-end p-3 sm:px-5">
        <SelectField
          className="w-full sm:w-64"
          label={t('admin.ledger.type_filter')}
          value={type}
          onChange={setType}
          options={[{ value: 'all', label: t('common.all') }, ...TX_TYPES.map((value) => ({ value, label: t(`tx.${value}`) }))]}
        />
      </div>
      <ListState loading={list.loading} error={list.error} empty={list.items.length === 0} emptyTitle={t('admin.player.no_movements')} onRetry={list.reload}>
        <LedgerTxList items={list.items} highlightOwnerId={playerId} className="border-t border-white/5" />
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
    </div>
  );
};

const Requests: React.FC<{ requests: CoinRequest[]; onChanged: () => void }> = ({ requests, onChanged }) => {
  const { t, ago, dateTime } = useV2Text();
  const [decision, setDecision] = useState<{ request: CoinRequest; action: 'approve' | 'reject' } | null>(null);
  if (requests.length === 0) return <p className="p-5 text-sm text-gray-500">{t('admin.player.no_requests')}</p>;
  return (
    <>
      <TableWrap minWidth="44rem">
        <THead>
          <Th>{t('common.type')}</Th>
          <Th align="right">{t('common.amount')}</Th>
          <Th>{t('common.status')}</Th>
          <Th>{t('common.note')}</Th>
          <Th>{t('common.date')}</Th>
          <Th />
        </THead>
        <tbody className="divide-y divide-white/5">
          {requests.map((request) => (
            <tr key={request.id}>
              <Td>
                <Badge tone={request.type === 'purchase' ? 'green' : 'blue'}>{t(`request.${request.type}`)}</Badge>
              </Td>
              <Td align="right">
                <CoinAmount value={request.amount} className="text-white" />
              </Td>
              <Td>
                <RequestStatusBadge status={request.status} />
              </Td>
              <Td className="max-w-56 text-xs text-gray-400">
                <span className="line-clamp-2">{request.adminNote ?? request.note ?? request.paymentReference ?? '—'}</span>
              </Td>
              <Td className="whitespace-nowrap text-xs text-gray-400">
                <span title={dateTime(request.createdAt)}>{ago(request.createdAt)}</span>
              </Td>
              <Td align="right">
                <RequestActions request={request} onReview={setDecision} />
              </Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
      <ReviewDialog
        decision={decision}
        onClose={() => setDecision(null)}
        onDone={() => {
          setDecision(null);
          onChanged();
        }}
      />
    </>
  );
};

const Games: React.FC<{ player: AdminPlayerDetail }> = ({ player }) => {
  const { t, ago } = useV2Text();
  const nav = useAdminNav();
  if (player.recentHubs.length === 0) return <p className="p-5 text-sm text-gray-500">{t('admin.player.no_games')}</p>;
  return (
    <TableWrap minWidth="40rem">
      <THead>
        <Th>{t('admin.hubs.hub')}</Th>
        <Th align="right">{t('common.stake')}</Th>
        <Th>{t('common.status')}</Th>
        <Th align="right">{t('admin.player.payout')}</Th>
        <Th>{t('common.date')}</Th>
      </THead>
      <tbody className="divide-y divide-white/5">
        {player.recentHubs.map((hub) => (
          <tr key={`${hub.hubId}-${hub.createdAt}`}>
            <Td>
              <button type="button" onClick={() => nav.openHub(hub.hubId)} className="text-left font-medium text-amber-200 hover:underline">
                {hub.hubName}
              </button>
              <Mono className="ml-2">{hub.code}</Mono>
            </Td>
            <Td align="right">
              <CoinAmount value={hub.stake} className="text-gray-200" />
            </Td>
            <Td>
              <div className="flex flex-wrap gap-1">
                <HubStatusBadge status={hub.status} />
                {hub.isWinner && <Badge tone="green">{t('admin.player.winner')}</Badge>}
                {['left', 'kicked', 'refunded'].includes(hub.entryStatus) && <Badge>{t(`admin.entry_status.${hub.entryStatus}`)}</Badge>}
              </div>
            </Td>
            <Td align="right">{hub.payout ? <CoinAmount value={hub.payout} className="text-emerald-300" /> : <span className="text-gray-600">—</span>}</Td>
            <Td className="whitespace-nowrap text-xs text-gray-400">{ago(hub.finishedAt ?? hub.createdAt)}</Td>
          </tr>
        ))}
      </tbody>
    </TableWrap>
  );
};

// --- Detail ---

type Section = 'movements' | 'requests' | 'games';

const PlayerDetail: React.FC<{ playerId: string }> = ({ playerId }) => {
  const { t, dateTime, coins } = useV2Text();
  const nav = useAdminNav();
  const { data: player, loading, error, reload } = useResource(() => adminApi.player(playerId), [playerId]);
  const [section, setSection] = useState<Section>('movements');
  const [statusOpen, setStatusOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [version, setVersion] = useState(0);

  const refresh = () => {
    reload(true);
    setVersion((v) => v + 1);
  };

  if (loading && !player) return <LoadingBlock className="py-24" />;
  if (error && !player) return <ErrorBlock error={error} onRetry={() => reload()} className="py-24" />;
  if (!player) return null;

  const b = player.balances;
  return (
    <div className="space-y-6 p-5 pt-12 sm:p-6 sm:pt-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <OnlineDot online={player.online} />
            <h2 className="truncate font-display text-2xl font-extrabold text-white">{player.name}</h2>
            <PlayerStatusBadge status={player.status} />
          </div>
          {player.status === 'suspended' && player.statusReason && (
            <p className="mt-1 text-sm text-rose-300">
              {t('common.reason')}: {player.statusReason}
            </p>
          )}
          <Mono className="mt-1 block">{player.id}</Mono>
        </div>
        <div className="flex flex-wrap gap-2">
          {nav.isSuperAdmin && (
            <Button size="sm" variant="primary" icon={<KeyIcon />} onClick={() => setAdjustOpen(true)}>
              {t('admin.adjust.open')}
            </Button>
          )}
          <Button
            size="sm"
            variant={player.status === 'active' ? 'secondary' : 'success'}
            className={player.status === 'active' ? 'text-rose-200' : undefined}
            icon={player.status === 'active' ? <WarningIcon /> : undefined}
            onClick={() => setStatusOpen(true)}
          >
            {t(player.status === 'active' ? 'admin.player.suspend' : 'admin.player.reactivate')}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
          <h3 className="mb-3 text-xs font-semibold tracking-wider text-gray-400 uppercase">{t('admin.player.profile')}</h3>
          <KeyValues
            items={[
              [
                t('admin.player.email'),
                player.email ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    {player.email}
                    {player.emailVerified ? <Badge tone="green">{t('admin.players.verified')}</Badge> : <Badge>{t('admin.players.unverified')}</Badge>}
                  </span>
                ) : (
                  '—'
                ),
              ],
              [t('admin.player.phone'), player.phone ?? '—'],
              [t('admin.player.registration_ip'), <Mono key="ip">{player.registrationIp ?? '—'}</Mono>],
              [t('admin.players.joined'), dateTime(player.createdAt)],
              [t('admin.players.last_seen'), dateTime(player.lastSeenAt)],
            ]}
          />
        </div>
        <div className="rounded-2xl bg-black/20 p-4 ring-1 ring-white/5">
          <h3 className="mb-3 text-xs font-semibold tracking-wider text-gray-400 uppercase">{t('admin.player.stats')}</h3>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {[
              [t('admin.player.games'), coins(player.stats.games)],
              [t('admin.player.wins'), coins(player.stats.wins)],
              [t('admin.player.staked'), <CoinAmount key="s" value={player.stats.totalStaked} />],
              [t('admin.player.won'), <CoinAmount key="w" value={player.stats.totalWon} className="text-emerald-300" />],
              [t('admin.player.purchased_total'), <CoinAmount key="p" value={player.stats.totalPurchased} />],
              [t('admin.player.returned_total'), <CoinAmount key="r" value={player.stats.totalReturned} />],
            ].map(([label, value], index) => (
              <div key={index}>
                <p className="text-xs text-gray-500">{label}</p>
                <div className="font-semibold text-white">{value}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(['bonus', 'purchased', 'winnings', 'held'] as const).map((bucket) => (
          <div key={bucket} className={cx('rounded-2xl p-4 ring-1', bucket === 'held' && b.held ? 'bg-amber-400/5 ring-amber-400/20' : 'bg-black/20 ring-white/5')}>
            <p className="text-xs font-medium text-gray-400">{t(`bucket.${bucket}`)}</p>
            <CoinAmount value={b[bucket]} className="mt-1 text-xl text-white" />
          </div>
        ))}
      </div>
      <p className="-mt-3 text-xs text-gray-500">
        {t('admin.player.balance_summary', { spendable: coins(b.spendable), returnable: coins(b.returnable) })}
      </p>

      <div className="overflow-hidden rounded-2xl ring-1 ring-white/10">
        <div className="border-b border-white/10 p-3">
          <SegmentedControl
            label={t('admin.player.sections')}
            value={section}
            onChange={setSection}
            className="sm:w-[30rem]"
            options={[
              { value: 'movements', label: t('admin.player.movements') },
              { value: 'requests', label: `${t('admin.tab.requests')} (${player.requests.length})` },
              { value: 'games', label: `${t('admin.player.games')} (${player.recentHubs.length})` },
            ]}
          />
        </div>
        {section === 'movements' && <Movements playerId={player.id} version={version} />}
        {section === 'requests' && <Requests requests={player.requests} onChanged={refresh} />}
        {section === 'games' && <Games player={player} />}
      </div>

      <StatusDialog
        player={player}
        open={statusOpen}
        onClose={() => setStatusOpen(false)}
        onDone={() => {
          setStatusOpen(false);
          refresh();
        }}
      />
      {nav.isSuperAdmin && (
        <AdjustDialog
          player={player}
          open={adjustOpen}
          onClose={() => setAdjustOpen(false)}
          onDone={() => {
            setAdjustOpen(false);
            refresh();
          }}
        />
      )}
    </div>
  );
};

const PlayerDetailModal: React.FC<{ playerId: string | null; onClose: () => void }> = ({ playerId, onClose }) => {
  const { t } = useV2Text();
  return (
    <Modal open={!!playerId} onClose={onClose} title={t('admin.player.title')} size="xl">
      {playerId && <PlayerDetail key={playerId} playerId={playerId} />}
    </Modal>
  );
};

export default PlayerDetailModal;
