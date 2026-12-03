import React, { useState } from 'react';
import type { AdminHubRow } from '../../shared/types';
import { adminApi } from '../api';
import { Badge, Button, Modal, Panel, PanelHeader, SegmentedControl, TextField } from '../../../components/ui';
import { GamepadIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { CoinAmount } from '../components/Coin';
import { useV2Text } from '../i18n';
import { Callout, HubStatusBadge, ListState, LoadMore, Mono, TableWrap, Td, Th, THead, useAdminNav, usePaged } from './kit';

type HubFilter = 'live' | 'waiting' | 'running' | 'finished' | 'cancelled' | 'all';

/** Cancels a waiting or running hub; every stake goes back to the bucket it came from. */
export const CancelHubDialog: React.FC<{
  hub: { id: string; name: string; playerCount: number; stake: number } | null;
  onClose: () => void;
  onDone: () => void;
}> = ({ hub, onClose, onDone }) => {
  const { t, coins, errorText } = useV2Text();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!hub) return null;

  const submit = async () => {
    setBusy(true);
    try {
      await adminApi.cancelHub(hub.id, reason.trim() || 'cancelled_by_admin');
      toast.success(t('admin.hubs.cancelled_toast', { name: hub.name }));
      setReason('');
      onDone();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const title = t('admin.hubs.cancel_title', { name: hub.name });
  return (
    <Modal open onClose={busy ? () => {} : onClose} title={title} size="sm" showClose={false}>
      <div className="space-y-4 p-6">
        <h2 className="font-display text-lg font-bold text-white">{title}</h2>
        <Callout tone="red">
          {t('admin.hubs.cancel_effect', { players: hub.playerCount, total: coins(hub.playerCount * hub.stake) })}
        </Callout>
        <TextField
          label={`${t('common.reason')} (${t('common.optional')})`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          hint={t('admin.hubs.cancel_reason_hint')}
          data-autofocus
        />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={submit}>
            {t('admin.hubs.cancel_confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export const cancelReasonText = (t: (key: string) => string, reason: string | null) => {
  if (!reason) return null;
  const key = `cancel_reason.${reason}`;
  const text = t(key);
  return text === key ? reason : text;
};

const HubsTab: React.FC = () => {
  const { t, ago, dateTime } = useV2Text();
  const nav = useAdminNav();
  const [filter, setFilter] = useState<HubFilter>('live');
  const [cancelling, setCancelling] = useState<AdminHubRow | null>(null);
  const list = usePaged((cursor) => adminApi.hubs({ status: filter, cursor }), [filter]);

  return (
    <Panel className="overflow-hidden">
      <div className="space-y-4 p-5 sm:p-6">
        <PanelHeader icon={<GamepadIcon />} title={t('admin.hubs.title')} description={t('admin.hubs.description')} />
        <SegmentedControl
          label={t('common.status')}
          value={filter}
          onChange={setFilter}
          className="lg:w-[42rem]"
          options={[
            { value: 'live', label: t('admin.hubs.live') },
            { value: 'waiting', label: t('hub.status.waiting') },
            { value: 'running', label: t('hub.status.running') },
            { value: 'finished', label: t('hub.status.finished') },
            { value: 'cancelled', label: t('hub.status.cancelled') },
            { value: 'all', label: t('common.all') },
          ]}
        />
      </div>

      <ListState loading={list.loading} error={list.error} empty={list.items.length === 0} emptyTitle={t('admin.hubs.empty')} onRetry={list.reload}>
        <TableWrap minWidth="72rem" className="border-t border-white/5">
          <THead>
            <Th>{t('admin.hubs.hub')}</Th>
            <Th>{t('admin.hubs.owner')}</Th>
            <Th align="right">{t('common.stake')}</Th>
            <Th align="right">{t('common.players')}</Th>
            <Th>{t('common.status')}</Th>
            <Th align="right">{t('common.pot')}</Th>
            <Th align="right">{t('common.fee')}</Th>
            <Th>{t('admin.hubs.winners')}</Th>
            <Th>{t('common.date')}</Th>
            <Th>
              <span className="sr-only">{t('admin.actions')}</span>
            </Th>
          </THead>
          <tbody className="divide-y divide-white/5">
            {list.items.map((hub) => (
              <tr key={hub.id} className="hover:bg-white/[0.02]">
                <Td className="max-w-56">
                  <button type="button" onClick={() => nav.openHub(hub.id)} className="block truncate text-left font-medium text-white hover:underline">
                    {hub.name}
                  </button>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <Mono>{hub.code}</Mono>
                    {hub.visibility === 'private' && <Badge>{t('hub.visibility.private')}</Badge>}
                  </div>
                </Td>
                <Td>
                  <button type="button" onClick={() => nav.openPlayer(hub.ownerId)} className="text-sky-300 hover:underline">
                    {hub.ownerName}
                  </button>
                </Td>
                <Td align="right">
                  <CoinAmount value={hub.stake} className="text-gray-200" />
                </Td>
                <Td align="right" className="font-mono tabular-nums text-gray-300">
                  {hub.playerCount}/{hub.maxPlayers}
                </Td>
                <Td>
                  <HubStatusBadge status={hub.status} />
                  {hub.cancelReason && <p className="mt-1 max-w-40 truncate text-[11px] text-gray-500">{cancelReasonText(t, hub.cancelReason)}</p>}
                </Td>
                <Td align="right">
                  <CoinAmount value={hub.pot} className="text-gray-200" />
                </Td>
                <Td align="right">
                  {hub.status === 'finished' ? <CoinAmount value={hub.fee} className="text-emerald-300" /> : <span className="text-gray-600">{hub.feePercent}%</span>}
                </Td>
                <Td className="max-w-52 text-xs">
                  {hub.winners.length === 0 ? (
                    <span className="text-gray-600">—</span>
                  ) : (
                    <ul className="space-y-0.5">
                      {hub.winners.map((w) => (
                        <li key={w.playerId} className="flex items-center gap-1.5">
                          <button type="button" onClick={() => nav.openPlayer(w.playerId)} className="truncate text-amber-300 hover:underline">
                            {w.name}
                          </button>
                          <CoinAmount value={w.payout} className="text-emerald-300" />
                        </li>
                      ))}
                    </ul>
                  )}
                </Td>
                <Td className="whitespace-nowrap text-xs text-gray-400">
                  <span title={dateTime(hub.finishedAt ?? hub.createdAt)}>{ago(hub.finishedAt ?? hub.createdAt)}</span>
                </Td>
                <Td align="right">
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => nav.openHub(hub.id)}>
                      {t('common.details')}
                    </Button>
                    {(hub.status === 'waiting' || hub.status === 'running') && (
                      <Button size="sm" variant="secondary" className="text-rose-200" onClick={() => setCancelling(hub)}>
                        {t('admin.hubs.cancel')}
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>

      <CancelHubDialog
        hub={cancelling}
        onClose={() => setCancelling(null)}
        onDone={() => {
          setCancelling(null);
          list.reload();
        }}
      />
    </Panel>
  );
};

export default HubsTab;
