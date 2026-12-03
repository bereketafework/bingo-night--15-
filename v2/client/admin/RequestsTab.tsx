import React, { useState } from 'react';
import type { CoinRequest } from '../../shared/types';
import { adminApi } from '../api';
import { Badge, Button, Modal, Panel, PanelHeader, SegmentedControl } from '../../../components/ui';
import { StakeIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { CoinAmount } from '../components/Coin';
import { useV2Text } from '../i18n';
import {
  Callout,
  ListState,
  LoadMore,
  RequestStatusBadge,
  type RequestFilter,
  TableWrap,
  Td,
  TextAreaField,
  Th,
  THead,
  useAdminNav,
  usePaged,
} from './kit';

type Decision = { request: CoinRequest; action: 'approve' | 'reject' };

/** Approve / reject dialog; rejections need a note the player will see. */
export const ReviewDialog: React.FC<{
  decision: Decision | null;
  onClose: () => void;
  onDone: (request: CoinRequest) => void;
}> = ({ decision, onClose, onDone }) => {
  const { t, coins, errorText } = useV2Text();
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setNote('');
    setError(null);
    onClose();
  };

  if (!decision) return null;
  const { request, action } = decision;
  const approve = action === 'approve';
  const noteMissing = !approve && note.trim().length === 0;
  const effect = approve
    ? request.type === 'purchase'
      ? t('admin.review.effect_purchase', { amount: coins(request.amount), player: request.playerName })
      : t('admin.review.effect_return', { amount: coins(request.amount), player: request.playerName })
    : request.type === 'purchase'
      ? t('admin.review.effect_reject_purchase', { player: request.playerName })
      : t('admin.review.effect_reject_return', { amount: coins(request.amount), player: request.playerName });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const updated = approve ? await adminApi.approve(request.id, note.trim() || undefined) : await adminApi.reject(request.id, note.trim());
      toast.success(t(approve ? 'admin.review.approved' : 'admin.review.rejected', { amount: coins(request.amount), player: request.playerName }));
      setNote('');
      onDone(updated);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const title = t(approve ? 'admin.review.approve_title' : 'admin.review.reject_title');
  return (
    <Modal open onClose={close} title={title} size="sm" dismissible={!busy}>
      <div className="space-y-4 p-6">
        <h2 className="font-display text-lg font-bold text-white">{title}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={request.type === 'purchase' ? 'green' : 'blue'}>{t(`request.${request.type}`)}</Badge>
          <CoinAmount value={request.amount} className="text-lg text-white" />
          <span className="text-gray-400">· {request.playerName}</span>
        </div>
        {request.paymentReference && (
          <p className="text-sm text-gray-400">
            {t('admin.requests.payment_ref')}: <span className="font-mono text-gray-200">{request.paymentReference}</span>
          </p>
        )}
        {request.note && (
          <div className="rounded-xl bg-white/[0.04] p-3 ring-1 ring-white/10">
            <p className="text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('admin.review.player_remark')}</p>
            <p className="mt-1 text-sm break-words whitespace-pre-wrap text-gray-100">{request.note}</p>
          </div>
        )}
        <Callout tone={approve ? 'amber' : 'red'}>{effect}</Callout>
        <TextAreaField
          label={approve ? `${t('admin.review.note')} (${t('common.optional')})` : t('admin.review.reason_required')}
          value={note}
          onChange={setNote}
          maxLength={500}
          hint={t('admin.review.note_hint')}
          data-autofocus
        />
        {error && (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={close} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={approve ? 'success' : 'danger'} loading={busy} disabled={noteMissing} onClick={submit}>
            {t(approve ? 'admin.review.approve' : 'admin.review.reject')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/** One request as a row with review buttons (shared by the queue and the player detail). */
export const RequestActions: React.FC<{ request: CoinRequest; onReview: (decision: Decision) => void }> = ({ request, onReview }) => {
  const { t } = useV2Text();
  const nav = useAdminNav();
  if (request.status !== 'pending') return null;
  const blocked = request.requiresSuperAdmin && !nav.isSuperAdmin;
  const tip = blocked ? t('error.SUPER_ADMIN_REQUIRED') : undefined;
  return (
    <div className="flex justify-end gap-1.5" title={tip}>
      <Button size="sm" variant="success" disabled={blocked} onClick={() => onReview({ request, action: 'approve' })}>
        {t('admin.review.approve')}
      </Button>
      <Button size="sm" variant="secondary" className="text-rose-200" disabled={blocked} onClick={() => onReview({ request, action: 'reject' })}>
        {t('admin.review.reject')}
      </Button>
    </div>
  );
};

const RequestsTab: React.FC<{ filter: RequestFilter; onFilterChange: (filter: RequestFilter) => void }> = ({ filter, onFilterChange }) => {
  const { t, ago, dateTime } = useV2Text();
  const nav = useAdminNav();
  const [decision, setDecision] = useState<Decision | null>(null);
  const list = usePaged(
    (cursor) => adminApi.requests({ status: filter.status, type: filter.type, cursor }),
    [filter.status, filter.type],
  );

  const handleDone = (updated: CoinRequest) => {
    setDecision(null);
    list.setItems((items) =>
      filter.status === 'pending' ? items.filter((r) => r.id !== updated.id) : items.map((r) => (r.id === updated.id ? updated : r)),
    );
  };

  return (
    <Panel className="overflow-hidden">
      <div className="space-y-4 p-5 sm:p-6">
        <PanelHeader icon={<StakeIcon />} title={t('admin.requests.title')} description={t('admin.requests.description')} />
        <div className="flex flex-col gap-3 lg:flex-row">
          <SegmentedControl
            label={t('common.status')}
            value={filter.status}
            onChange={(status) => onFilterChange({ ...filter, status })}
            className="lg:w-[34rem]"
            options={[
              { value: 'pending', label: t('request.status.pending') },
              { value: 'approved', label: t('request.status.approved') },
              { value: 'rejected', label: t('request.status.rejected') },
              { value: 'cancelled', label: t('request.status.cancelled') },
              { value: 'all', label: t('common.all') },
            ]}
          />
          <SegmentedControl
            label={t('common.type')}
            value={filter.type}
            onChange={(type) => onFilterChange({ ...filter, type })}
            className="lg:w-80"
            options={[
              { value: 'all', label: t('common.all') },
              { value: 'purchase', label: t('admin.requests.purchases') },
              { value: 'return', label: t('admin.requests.returns') },
            ]}
          />
        </div>
      </div>

      <ListState
        loading={list.loading}
        error={list.error}
        empty={list.items.length === 0}
        emptyTitle={t(filter.status === 'pending' ? 'admin.requests.empty_pending' : 'admin.requests.empty')}
        onRetry={list.reload}
      >
        <TableWrap minWidth="62rem" className="border-t border-white/5">
          <THead>
            <Th>{t('common.player')}</Th>
            <Th>{t('common.type')}</Th>
            <Th align="right">{t('common.amount')}</Th>
            <Th>{t('admin.requests.payment_ref')}</Th>
            <Th>{t('admin.requests.player_note')}</Th>
            <Th>{t('common.status')}</Th>
            <Th>{t('admin.requests.created')}</Th>
            <Th>
              <span className="sr-only">{t('admin.actions')}</span>
            </Th>
          </THead>
          <tbody className="divide-y divide-white/5">
            {list.items.map((request) => (
              <tr key={request.id} className="hover:bg-white/[0.02]">
                <Td>
                  <button type="button" className="font-medium text-sky-300 hover:underline" onClick={() => nav.openPlayer(request.playerId)}>
                    {request.playerName}
                  </button>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    <Badge tone={request.type === 'purchase' ? 'green' : 'blue'}>{t(`request.${request.type}`)}</Badge>
                    {request.requiresSuperAdmin && <Badge tone="violet">{t('admin.requests.super_admin_required')}</Badge>}
                  </div>
                </Td>
                <Td align="right">
                  <CoinAmount value={request.amount} className="text-white" />
                </Td>
                <Td className="max-w-40">
                  <span className="block truncate font-mono text-xs text-gray-300" title={request.paymentReference ?? ''}>
                    {request.paymentReference ?? '—'}
                  </span>
                </Td>
                <Td className="max-w-56">
                  <span className="line-clamp-2 text-xs text-gray-400" title={request.note ?? ''}>
                    {request.note ?? '—'}
                  </span>
                </Td>
                <Td>
                  <div className="space-y-1">
                    <RequestStatusBadge status={request.status} />
                    {request.reviewedByName && (
                      <p className="text-[11px] text-gray-500" title={request.adminNote ?? ''}>
                        {t('admin.requests.by', { name: request.reviewedByName })}
                      </p>
                    )}
                  </div>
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
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>

      <ReviewDialog decision={decision} onClose={() => setDecision(null)} onDone={handleDone} />
    </Panel>
  );
};

export default RequestsTab;
