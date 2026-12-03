// Super Admin: integrity check, vault issuance and the global ledger explorer.
import React, { useState } from 'react';
import type { IntegrityReport } from '../../shared/types';
import { adminApi } from '../api';
import { Button, ConfirmDialog, Panel, PanelHeader, TextField } from '../../../components/ui';
import { CheckCircleIcon, PrizeIcon, StackIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { CoinAmount } from '../components/Coin';
import { useV2Text } from '../i18n';
import LedgerTxList from './LedgerTxList';
import { IntegrityResult } from './OverviewTab';
import { Callout, ListState, LoadMore, SelectField, TextAreaField, TX_TYPES, usePaged, useResource } from './kit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LedgerFilter {
  type: string;
  from: string;
  to: string;
  playerId: string;
  hubId: string;
}

const EMPTY_FILTER: LedgerFilter = { type: 'all', from: '', to: '', playerId: '', hubId: '' };

/** `to` is inclusive in the form: send the start of the next day. */
const nextDay = (date: string) => {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
};

const IntegrityPanel: React.FC = () => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [checking, setChecking] = useState(false);

  const run = async () => {
    setChecking(true);
    try {
      const result = await adminApi.verifyLedger();
      setReport(result);
      if (result.ok) toast.success(t('admin.integrity.ok'));
      else toast.error(t('admin.integrity.problems', { count: result.problems.length }));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        icon={<CheckCircleIcon />}
        title={t('admin.integrity.title')}
        description={t('admin.integrity.description_long')}
        actions={
          <Button variant="primary" size="sm" loading={checking} onClick={run}>
            {t('admin.integrity.run')}
          </Button>
        }
      />
      <div className="mt-4">{report ? <IntegrityResult report={report} /> : <p className="text-sm text-gray-500">{t('admin.integrity.run_hint')}</p>}</div>
    </Panel>
  );
};

const VaultPanel: React.FC = () => {
  const { t, coins, errorText } = useV2Text();
  const toast = useToast();
  const supply = useResource(() => adminApi.supply(), []);
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);

  const amount = Number(amountText);
  const amountValid = Number.isSafeInteger(amount) && amount > 0 && amount <= 1_000_000_000;
  const valid = amountValid && reason.trim().length >= 5;

  const mint = async () => {
    try {
      const { txId } = await adminApi.mintToVault(amount, reason.trim());
      toast.success(t('admin.vault.minted', { amount: coins(amount), tx: txId }));
      setAmountText('');
      setReason('');
      setConfirming(false);
      supply.reload(true);
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader icon={<PrizeIcon />} title={t('admin.vault.title')} description={t('admin.vault.description')} />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-black/20 p-3 ring-1 ring-white/5">
          <p className="text-xs text-gray-500">{t('admin.account.vault')}</p>
          {supply.data ? <CoinAmount value={supply.data.vault} className="text-lg text-white" /> : <span className="text-gray-600">—</span>}
        </div>
        <div className="rounded-xl bg-black/20 p-3 ring-1 ring-white/5">
          <p className="text-xs text-gray-500">{t('admin.supply.issued')}</p>
          {supply.data ? <CoinAmount value={supply.data.issued} className="text-lg text-white" /> : <span className="text-gray-600">—</span>}
        </div>
      </div>
      <form
        className="mt-4 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) setConfirming(true);
        }}
      >
        <TextField
          label={t('admin.vault.amount')}
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
          error={amountText && !amountValid ? t('admin.adjust.amount_invalid') : undefined}
        />
        <TextAreaField
          label={t('common.reason')}
          value={reason}
          onChange={setReason}
          rows={2}
          maxLength={500}
          error={reason.length > 0 && reason.trim().length < 5 ? t('admin.reason_min') : undefined}
        />
        <Button type="submit" variant="secondary" disabled={!valid}>
          {t('admin.vault.issue')}
        </Button>
      </form>
      <ConfirmDialog
        open={confirming}
        title={t('admin.vault.confirm_title')}
        message={
          <div className="space-y-2">
            <p>{t('admin.vault.confirm_message', { amount: coins(amountValid ? amount : 0) })}</p>
            <p className="text-gray-400">
              {t('common.reason')}: {reason.trim()}
            </p>
          </div>
        }
        confirmLabel={t('admin.vault.issue')}
        cancelLabel={t('common.cancel')}
        tone="primary"
        onCancel={() => setConfirming(false)}
        onConfirm={mint}
      />
    </Panel>
  );
};

const Explorer: React.FC = () => {
  const { t } = useV2Text();
  const [draft, setDraft] = useState<LedgerFilter>(EMPTY_FILTER);
  const [filter, setFilter] = useState<LedgerFilter>(EMPTY_FILTER);
  const playerInvalid = draft.playerId.trim() !== '' && !UUID.test(draft.playerId.trim());
  const hubInvalid = draft.hubId.trim() !== '' && !UUID.test(draft.hubId.trim());

  const list = usePaged(
    (cursor) =>
      adminApi.ledger({
        type: filter.type === 'all' ? undefined : filter.type,
        from: filter.from ? new Date(`${filter.from}T00:00:00`).toISOString() : undefined,
        to: filter.to ? nextDay(filter.to) : undefined,
        playerId: filter.playerId.trim() || undefined,
        hubId: filter.hubId.trim() || undefined,
        cursor,
      }),
    [filter],
  );

  const set = (key: keyof LedgerFilter) => (value: string) => setDraft((d) => ({ ...d, [key]: value }));
  const filtered = JSON.stringify(filter) !== JSON.stringify(EMPTY_FILTER);

  return (
    <Panel className="overflow-hidden">
      <div className="space-y-4 p-5 sm:p-6">
        <PanelHeader icon={<StackIcon />} title={t('admin.ledger.title')} description={t('admin.ledger.description')} />
        <form
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6 xl:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (!playerInvalid && !hubInvalid) setFilter({ ...draft });
          }}
        >
          <SelectField
            label={t('admin.ledger.type_filter')}
            value={draft.type}
            onChange={set('type')}
            options={[{ value: 'all', label: t('common.all') }, ...TX_TYPES.map((value) => ({ value, label: t(`tx.${value}`) }))]}
          />
          <TextField label={t('admin.ledger.from')} type="date" value={draft.from} onChange={(e) => set('from')(e.target.value)} />
          <TextField label={t('admin.ledger.to')} type="date" value={draft.to} onChange={(e) => set('to')(e.target.value)} />
          <TextField
            label={t('admin.ledger.player_id')}
            value={draft.playerId}
            onChange={(e) => set('playerId')(e.target.value)}
            placeholder="00000000-0000-…"
            error={playerInvalid ? t('admin.ledger.invalid_id') : undefined}
            inputClassName="font-mono text-xs"
          />
          <TextField
            label={t('admin.ledger.hub_id')}
            value={draft.hubId}
            onChange={(e) => set('hubId')(e.target.value)}
            placeholder="00000000-0000-…"
            error={hubInvalid ? t('admin.ledger.invalid_id') : undefined}
            inputClassName="font-mono text-xs"
          />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" className="flex-1" disabled={playerInvalid || hubInvalid}>
              {t('admin.ledger.apply')}
            </Button>
            {filtered && (
              <Button
                onClick={() => {
                  setDraft(EMPTY_FILTER);
                  setFilter(EMPTY_FILTER);
                }}
              >
                {t('admin.ledger.clear')}
              </Button>
            )}
          </div>
        </form>
        <Callout tone="blue">{t('admin.ledger.append_only')}</Callout>
      </div>
      <ListState loading={list.loading} error={list.error} empty={list.items.length === 0} emptyTitle={t('admin.ledger.empty')} onRetry={list.reload}>
        <LedgerTxList items={list.items} highlightOwnerId={filter.playerId.trim() || undefined} className="border-t border-white/5" />
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
    </Panel>
  );
};

const LedgerTab: React.FC = () => (
  <div className="space-y-6">
    <div className="grid gap-6 xl:grid-cols-2">
      <IntegrityPanel />
      <VaultPanel />
    </div>
    <Explorer />
  </div>
);

export default LedgerTab;
