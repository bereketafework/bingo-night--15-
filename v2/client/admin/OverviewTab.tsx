import React, { useState } from 'react';
import type { IntegrityReport } from '../../shared/types';
import { adminApi } from '../api';
import { Badge, Button, Panel, PanelHeader } from '../../../components/ui';
import {
  CheckCircleIcon,
  GamepadIcon,
  PrizeIcon,
  RefreshIcon,
  StakeIcon,
  TrendingUpIcon,
  UserCircleIcon,
  UsersIcon,
  WarningIcon,
} from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { CoinAmount, CoinIcon } from '../components/Coin';
import { useV2Text } from '../i18n';
import { ErrorBlock, LoadingBlock, MetricCard, SectionTitle, useAdminNav, useResource, useVisibleInterval } from './kit';

export const IntegrityResult: React.FC<{ report: IntegrityReport }> = ({ report }) => {
  const { t, dateTime, coins } = useV2Text();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {report.ok ? (
          <Badge tone="green">
            <CheckCircleIcon className="size-3.5" /> {t('admin.integrity.ok')}
          </Badge>
        ) : (
          <Badge tone="red">
            <WarningIcon className="size-3.5" /> {t('admin.integrity.problems', { count: report.problems.length })}
          </Badge>
        )}
        <span className="text-xs text-gray-500">{dateTime(report.checkedAt)}</span>
      </div>
      <p className="text-sm text-gray-400">
        {t('admin.integrity.counts', {
          transactions: coins(report.transactions),
          entries: coins(report.entries),
          accounts: coins(report.accounts),
          ms: coins(report.durationMs),
        })}
      </p>
      {report.problems.length > 0 && (
        <ul className="max-h-64 space-y-1 overflow-auto rounded-xl bg-rose-500/5 p-3 text-sm text-rose-200 ring-1 ring-rose-500/20">
          {report.problems.map((problem, index) => (
            <li key={index} className="font-mono text-xs">
              {problem}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const OverviewTab: React.FC = () => {
  const { t, coins, errorText } = useV2Text();
  const nav = useAdminNav();
  const toast = useToast();
  const { data, loading, error, reload } = useResource(() => adminApi.overview(), []);
  const [checking, setChecking] = useState(false);

  useVisibleInterval(() => reload(true), 15_000);

  const runCheck = async () => {
    setChecking(true);
    try {
      const report = await adminApi.verifyLedger();
      if (report.ok) toast.success(t('admin.integrity.ok'));
      else toast.error(t('admin.integrity.problems', { count: report.problems.length }));
      await reload(true);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setChecking(false);
    }
  };

  if (loading && !data) return <LoadingBlock />;
  if (error && !data) return <ErrorBlock error={error} onRetry={() => reload()} />;
  if (!data) return null;
  const { supply, players, hubs, requests, fees, lastIntegrityCheck } = data;

  return (
    <div className="space-y-8">
      <section>
        <SectionTitle
          action={
            <Button size="sm" variant="ghost" icon={<RefreshIcon />} onClick={() => reload(true)}>
              {t('admin.refresh')}
            </Button>
          }
        >
          {t('admin.overview.supply')}
        </SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 3xl:grid-cols-6">
          <MetricCard
            icon={<CoinIcon className="size-6" />}
            label={t('admin.supply.issued')}
            value={<CoinAmount value={supply.issued} />}
            sub={t('admin.supply.issued_hint')}
          />
          <MetricCard
            icon={<UsersIcon />}
            tone="blue"
            label={t('admin.supply.circulating')}
            value={<CoinAmount value={supply.circulating.total} />}
            sub={`${t('bucket.bonus')} ${coins(supply.circulating.bonus)} · ${t('bucket.purchased')} ${coins(supply.circulating.purchased)} · ${t('bucket.winnings')} ${coins(supply.circulating.winnings)}`}
          />
          <MetricCard
            icon={<StakeIcon />}
            tone="amber"
            label={t('bucket.held')}
            value={<CoinAmount value={supply.held} />}
            sub={t('admin.supply.held_hint')}
          />
          <MetricCard
            icon={<GamepadIcon />}
            tone="violet"
            label={t('admin.account.escrow')}
            value={<CoinAmount value={supply.escrow} />}
            sub={t('admin.supply.escrow_hint')}
          />
          <MetricCard
            icon={<PrizeIcon />}
            tone="green"
            label={t('admin.account.vault')}
            value={<CoinAmount value={supply.vault} />}
            sub={t('admin.supply.vault_hint')}
          />
          <MetricCard
            icon={supply.balanced ? <CheckCircleIcon /> : <WarningIcon />}
            tone={supply.balanced ? 'green' : 'red'}
            label={t('admin.supply.books')}
            value={supply.balanced ? t('admin.supply.balanced') : t('admin.supply.unbalanced')}
            sub={t('admin.supply.books_hint')}
          />
        </div>
      </section>

      <section>
        <SectionTitle>{t('admin.overview.requests')}</SectionTitle>
        <div className="grid gap-3 sm:grid-cols-2">
          <MetricCard
            icon={<CoinIcon className="size-6" />}
            tone={requests.pendingPurchases ? 'amber' : 'gray'}
            label={t('admin.overview.pending_purchases')}
            value={t('admin.overview.pending_value', { count: requests.pendingPurchases, amount: coins(requests.pendingPurchaseAmount) })}
            sub={t('admin.overview.review_hint')}
            onClick={() => nav.openRequests({ status: 'pending', type: 'purchase' })}
          />
          <MetricCard
            icon={<TrendingUpIcon />}
            tone={requests.pendingReturns ? 'amber' : 'gray'}
            label={t('admin.overview.pending_returns')}
            value={t('admin.overview.pending_value', { count: requests.pendingReturns, amount: coins(requests.pendingReturnAmount) })}
            sub={t('admin.overview.review_hint')}
            onClick={() => nav.openRequests({ status: 'pending', type: 'return' })}
          />
        </div>
      </section>

      <div className="grid gap-8 xl:grid-cols-3">
        <section>
          <SectionTitle>{t('admin.overview.players')}</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <MetricCard label={t('common.total')} value={coins(players.total)} icon={<UserCircleIcon />} tone="blue" onClick={() => nav.goTo('players')} />
            <MetricCard label={t('common.online')} value={coins(players.online)} tone="green" />
            <MetricCard label={t('admin.overview.active')} value={coins(players.active)} tone="gray" />
            <MetricCard label={t('admin.overview.suspended')} value={coins(players.suspended)} tone={players.suspended ? 'red' : 'gray'} />
            <MetricCard label={t('admin.overview.verified')} value={coins(players.verified)} tone="gray" />
            <MetricCard label={t('admin.overview.new_today')} value={coins(players.newToday)} tone="gray" />
          </div>
        </section>

        <section>
          <SectionTitle>{t('admin.overview.hubs')}</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <MetricCard label={t('hub.status.waiting')} value={coins(hubs.waiting)} tone="blue" icon={<GamepadIcon />} onClick={() => nav.goTo('hubs')} />
            <MetricCard label={t('hub.status.running')} value={coins(hubs.running)} tone="amber" />
            <MetricCard label={t('admin.overview.finished_today')} value={coins(hubs.finishedToday)} tone="green" />
            <MetricCard label={t('admin.overview.cancelled_today')} value={coins(hubs.cancelledToday)} tone="gray" />
          </div>
        </section>

        <section>
          <SectionTitle>{t('admin.overview.fees')}</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <MetricCard label={t('admin.overview.today')} value={<CoinAmount value={fees.today} />} tone="green" icon={<PrizeIcon />} />
            <MetricCard label={t('admin.overview.last_7_days')} value={<CoinAmount value={fees.last7Days} />} tone="gray" />
            <MetricCard label={t('admin.overview.all_time')} value={<CoinAmount value={fees.allTime} />} tone="gray" className="col-span-2" />
          </div>
        </section>
      </div>

      <Panel className="p-5 sm:p-6">
        <PanelHeader
          icon={lastIntegrityCheck && !lastIntegrityCheck.ok ? <WarningIcon /> : <CheckCircleIcon />}
          title={t('admin.integrity.title')}
          description={t('admin.integrity.description')}
          actions={
            nav.isSuperAdmin && (
              <Button variant="primary" size="sm" loading={checking} onClick={runCheck}>
                {t('admin.integrity.run')}
              </Button>
            )
          }
        />
        <div className="mt-4">
          {lastIntegrityCheck ? <IntegrityResult report={lastIntegrityCheck} /> : <p className="text-sm text-gray-500">{t('admin.integrity.never')}</p>}
        </div>
      </Panel>
    </div>
  );
};

export default OverviewTab;
