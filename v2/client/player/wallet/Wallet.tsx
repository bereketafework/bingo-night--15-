import React, { useCallback, useEffect, useState } from 'react';
import type { WalletBucket } from '../../../shared/config';
import type { CoinRequest, WalletMovement } from '../../../shared/types';
import { useToast } from '../../../../components/Toast';
import { AuditLogIcon, StakeIcon } from '../../../../components/icons';
import { Badge, Button, ConfirmDialog, EmptyState, Panel, PanelHeader, Spinner, cx } from '../../../../components/ui';
import { playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { Coin3D, CoinAmount } from '../../components/Coin';
import { ArrowDownIcon, ArrowUpIcon, LockIcon } from '../icons';
import { ErrorBox, RequestStatusBadge } from '../shared';
import { BuyCoinsDialog, ReturnCoinsDialog } from './CoinRequestDialogs';

const BUCKETS: (WalletBucket | 'held')[] = ['bonus', 'purchased', 'winnings', 'held'];
const BUCKET_TONES: Record<WalletBucket | 'held', string> = {
  bonus: 'text-violet-300',
  purchased: 'text-sky-300',
  winnings: 'text-emerald-300',
  held: 'text-amber-300',
};

const Wallet: React.FC = () => {
  const { t, errorText } = useV2Text();
  const { wallet, config } = useV2();
  const [dialog, setDialog] = useState<'buy' | 'return' | null>(null);
  const [requests, setRequests] = useState<CoinRequest[] | null>(null);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [movements, setMovements] = useState<WalletMovement[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [movementsError, setMovementsError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const returnsEnabled = config?.returnsEnabled !== false;

  const loadRequests = useCallback(() => {
    setRequestsError(null);
    playerApi
      .requests()
      .then(setRequests)
      .catch((err) => setRequestsError(errorText(err)));
  }, [errorText]);

  const loadMovements = useCallback(() => {
    setMovementsError(null);
    playerApi
      .movements()
      .then((page) => {
        setMovements(page.items);
        setCursor(page.nextCursor);
      })
      .catch((err) => setMovementsError(errorText(err)));
  }, [errorText]);

  // Every balance change (pushed by the server) refreshes requests and movements.
  useEffect(() => {
    loadRequests();
    loadMovements();
  }, [wallet, loadRequests, loadMovements]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await playerApi.movements(cursor);
      setMovements((current) => [...(current ?? []), ...page.items]);
      setCursor(page.nextCursor);
    } catch (err) {
      setMovementsError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  };

  if (!wallet || !config) {
    return (
      <div className="flex justify-center py-20 text-gray-400">
        <Spinner className="size-6" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Hero */}
      <Panel className="overflow-hidden">
        <div className="flex flex-col items-center gap-4 p-5 sm:flex-row sm:p-6">
          <Coin3D className="size-40 shrink-0 sm:size-44" interactive />
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <p className="text-sm font-medium text-gray-400">{t('player.wallet.balance')}</p>
            <CoinAmount value={wallet.spendable} className="mt-1 text-4xl text-white" iconClassName="size-8" />
            <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm text-gray-400 sm:justify-start">
              {returnsEnabled && (
                <span className="flex items-center gap-1.5">
                  {t('player.wallet.returnable')} <CoinAmount value={wallet.returnable} className="text-emerald-300" />
                </span>
              )}
              {wallet.held > 0 && (
                <span className="flex items-center gap-1.5">
                  <LockIcon className="size-4" />
                  {t('bucket.held')} <CoinAmount value={wallet.held} className="text-amber-300" />
                </span>
              )}
            </div>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <Button variant="primary" icon={<ArrowDownIcon />} onClick={() => setDialog('buy')}>
                {t('player.wallet.buy')}
              </Button>
              {returnsEnabled && (
                <Button icon={<ArrowUpIcon />} onClick={() => setDialog('return')}>
                  {t('player.wallet.return')}
                </Button>
              )}
            </div>
            <p className="mt-3 text-xs text-gray-500">{t('player.wallet.shared_games')}</p>
          </div>
        </div>
      </Panel>

      {/* Buckets */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {BUCKETS.map((bucket) => (
          <Panel key={bucket} className="p-4">
            <p className={cx('text-sm font-semibold', BUCKET_TONES[bucket])}>{t(`bucket.${bucket}`)}</p>
            <CoinAmount value={wallet[bucket]} className="mt-1 text-xl text-white" />
            <p className="mt-1 text-xs leading-snug text-gray-500">{t(`bucket.${bucket}_hint`)}</p>
          </Panel>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <RequestsPanel requests={requests} error={requestsError} onRetry={loadRequests} onChanged={loadRequests} />
        <Panel className="p-4 sm:p-5">
          <PanelHeader icon={<AuditLogIcon />} title={t('player.wallet.movements')} description={t('player.wallet.movements_hint')} />
          <div className="mt-4">
            {movementsError && !movements ? (
              <ErrorBox message={movementsError} onRetry={loadMovements} retryLabel={t('common.retry')} />
            ) : !movements ? (
              <div className="flex justify-center py-8 text-gray-500">
                <Spinner />
              </div>
            ) : movements.length === 0 ? (
              <EmptyState title={t('player.wallet.no_movements')} />
            ) : (
              <>
                <ul className="divide-y divide-white/5">
                  {movements.map((movement) => (
                    <MovementRow key={movement.txId} movement={movement} />
                  ))}
                </ul>
                {cursor && (
                  <Button size="sm" variant="ghost" className="mt-3 w-full" loading={loadingMore} onClick={loadMore}>
                    {t('common.load_more')}
                  </Button>
                )}
              </>
            )}
          </div>
        </Panel>
      </div>

      <BuyCoinsDialog open={dialog === 'buy'} onClose={() => setDialog(null)} config={config} onDone={loadRequests} />
      {returnsEnabled && (
        <ReturnCoinsDialog open={dialog === 'return'} onClose={() => setDialog(null)} config={config} wallet={wallet} onDone={loadRequests} />
      )}
    </div>
  );
};

const MovementRow: React.FC<{ movement: WalletMovement }> = ({ movement }) => {
  const { t, dateTime, signedCoins } = useV2Text();
  const buckets = Object.entries(movement.buckets).filter(([, value]) => value) as [WalletBucket | 'held', number][];
  return (
    <li className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-gray-100">
          {t(`tx.${movement.type}`)}
          {(movement.referenceType === 'hub' || movement.referenceType === 'dama' || movement.referenceType === 'karta') && (
            <span
              className={cx(
                'rounded-md px-1.5 py-px text-[10px] font-semibold tracking-wide uppercase',
                movement.referenceType === 'dama'
                  ? 'bg-teal-500/15 text-teal-200'
                  : movement.referenceType === 'karta'
                    ? 'bg-emerald-500/15 text-emerald-200'
                    : 'bg-amber-500/15 text-amber-200',
              )}
            >
              {t(`player.wallet.game_${movement.referenceType === 'hub' ? 'bingo' : movement.referenceType}`)}
            </span>
          )}
        </p>
        <p className="text-xs text-gray-500">{dateTime(movement.createdAt)}</p>
        {buckets.length > 1 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {buckets.map(([bucket, value]) => (
              <span key={bucket} className="rounded-md bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-gray-400">
                {t(`bucket.${bucket}`)} {signedCoins(value)}
              </span>
            ))}
          </div>
        )}
      </div>
      {movement.amount === 0 ? (
        <Badge>{t('player.wallet.moved_internal')}</Badge>
      ) : (
        <CoinAmount value={movement.amount} signed tone="auto" className="shrink-0 text-sm" />
      )}
    </li>
  );
};

const RequestsPanel: React.FC<{
  requests: CoinRequest[] | null;
  error: string | null;
  onRetry: () => void;
  onChanged: () => void;
}> = ({ requests, error, onRetry, onChanged }) => {
  const { t, dateTime, errorText } = useV2Text();
  const toast = useToast();
  const [cancelTarget, setCancelTarget] = useState<CoinRequest | null>(null);

  return (
    <Panel className="p-4 sm:p-5">
      <PanelHeader icon={<StakeIcon />} title={t('player.wallet.requests')} description={t('player.wallet.requests_hint')} />
      <div className="mt-4">
        {error && !requests ? (
          <ErrorBox message={error} onRetry={onRetry} retryLabel={t('common.retry')} />
        ) : !requests ? (
          <div className="flex justify-center py-8 text-gray-500">
            <Spinner />
          </div>
        ) : requests.length === 0 ? (
          <EmptyState title={t('player.wallet.no_requests')} />
        ) : (
          <ul className="space-y-2">
            {requests.map((request) => (
              <li key={request.id} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-gray-100">
                    {request.type === 'purchase' ? <ArrowDownIcon className="size-4 text-sky-300" /> : <ArrowUpIcon className="size-4 text-emerald-300" />}
                    {t(`request.${request.type}`)}
                    <CoinAmount value={request.amount} />
                  </span>
                  <RequestStatusBadge status={request.status} />
                </div>
                <p className="mt-1 text-xs text-gray-500">{dateTime(request.createdAt)}</p>
                {request.paymentReference && (
                  <p className="mt-1 text-xs text-gray-400">
                    {t('player.wallet.payment_reference')}: <span className="font-mono">{request.paymentReference}</span>
                  </p>
                )}
                {request.note && (
                  <p className="mt-1 text-xs break-words text-gray-400">
                    {t('player.wallet.your_remark')}: {request.note}
                  </p>
                )}
                {request.adminNote && (
                  <p className="mt-2 rounded-lg bg-black/20 px-2.5 py-1.5 text-xs text-gray-300">
                    {t('player.wallet.admin_note')}: {request.adminNote}
                  </p>
                )}
                {request.status === 'pending' && (
                  <Button size="sm" variant="ghost" className="mt-2 text-rose-200" onClick={() => setCancelTarget(request)}>
                    {t('player.wallet.cancel_request')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={cancelTarget !== null}
        title={t('player.wallet.cancel_request')}
        message={cancelTarget?.type === 'return' ? t('player.wallet.cancel_return_message') : t('player.wallet.cancel_purchase_message')}
        confirmLabel={t('player.wallet.cancel_request')}
        cancelLabel={t('common.back')}
        onCancel={() => setCancelTarget(null)}
        onConfirm={async () => {
          if (!cancelTarget) return;
          try {
            await playerApi.cancelRequest(cancelTarget.id);
            toast.success(t('player.wallet.request_cancelled'));
            onChanged();
          } catch (err) {
            toast.error(errorText(err));
          }
          setCancelTarget(null);
        }}
      />
    </Panel>
  );
};

export default Wallet;
