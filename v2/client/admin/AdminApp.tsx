// Coin & hub admin console (/admin): requests, players, hubs, ledger, economy
// settings, audit log and the app version switch. Staff accounts only.
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from '../../../types';
import type { AppConfigResponse } from '../../shared/types';
import { logout, restoreSession } from '../../../services/api';
import { onStaffUnauthorized, adminApi, V2ApiError } from '../api';
import TopBar from '../../../components/TopBar';
import { useToast } from '../../../components/Toast';
import { Button, cx } from '../../../components/ui';
import { CoinSplash } from '../components/CoinSpinner';
import {
  AdminIcon,
  AuditLogIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  GamepadIcon,
  RefreshIcon,
  StackIcon,
  StakeIcon,
  UsersIcon,
  WarningIcon,
} from '../../../components/icons';
import { useV2Text } from '../i18n';
import { AdminNavContext, type AdminNav, type AdminTab, Callout, LoadingBlock, type RequestFilter } from './kit';
import AdminLogin from './AdminLogin';
import OverviewTab from './OverviewTab';
import RequestsTab from './RequestsTab';
import PlayersTab from './PlayersTab';
import HubsTab from './HubsTab';
import PlayerDetailModal from './PlayerDetailModal';
import HubDetailModal from './HubDetailModal';

// Super Admin tabs are loaded on demand.
const LedgerTab = lazy(() => import('./LedgerTab'));
const SettingsTab = lazy(() => import('./SettingsTab'));
const AuditTab = lazy(() => import('./AuditTab'));
const VersionSwitchPanel = lazy(() => import('./VersionSwitchPanel'));
const GameSwitchesPanel = lazy(() => import('./GameSwitchesPanel'));

const TABS: { id: AdminTab; label: string; icon: React.ReactNode; superAdmin?: boolean }[] = [
  { id: 'overview', label: 'admin.tab.overview', icon: <ChartBarIcon /> },
  { id: 'requests', label: 'admin.tab.requests', icon: <StakeIcon /> },
  { id: 'players', label: 'admin.tab.players', icon: <UsersIcon /> },
  { id: 'hubs', label: 'admin.tab.hubs', icon: <GamepadIcon /> },
  { id: 'ledger', label: 'admin.tab.ledger', icon: <StackIcon />, superAdmin: true },
  { id: 'settings', label: 'admin.tab.settings', icon: <Cog6ToothIcon />, superAdmin: true },
  { id: 'audit', label: 'admin.tab.audit', icon: <AuditLogIcon />, superAdmin: true },
  { id: 'version', label: 'admin.tab.version', icon: <AdminIcon />, superAdmin: true },
];

const Console: React.FC<{ user: User; appConfig: AppConfigResponse; onLogout: () => void }> = ({ user, appConfig, onLogout }) => {
  const { t } = useV2Text();
  const isSuperAdmin = user.role === 'super_admin';
  const [tab, setTab] = useState<AdminTab>('overview');
  const [requestFilter, setRequestFilter] = useState<RequestFilter>({ status: 'pending', type: 'all' });
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [hubId, setHubId] = useState<string | null>(null);
  const [serviceIssue, setServiceIssue] = useState<'NO_DATABASE' | 'NOT_READY' | null>(null);

  // Detect a missing database / starting server once, so every tab can explain it.
  const probe = useCallback(() => {
    adminApi
      .supply()
      .then(() => setServiceIssue(null))
      .catch((err) => {
        if (err instanceof V2ApiError && (err.code === 'NO_DATABASE' || err.code === 'NOT_READY')) setServiceIssue(err.code);
      });
  }, []);
  useEffect(probe, [probe]);

  const nav = useMemo<AdminNav>(
    () => ({
      user,
      isSuperAdmin,
      openPlayer: (id) => setPlayerId(id),
      openHub: (id) => setHubId(id),
      openRequests: (filter) => {
        setRequestFilter((current) => ({ ...current, ...filter }));
        setTab('requests');
      },
      goTo: setTab,
    }),
    [user, isSuperAdmin],
  );

  const tabs = TABS.filter((item) => !item.superAdmin || isSuperAdmin);

  return (
    <AdminNavContext.Provider value={nav}>
      <div className="min-h-dvh">
        <TopBar
          user={user}
          onLogout={onLogout}
          actions={
            <a href="/" className="hidden rounded-lg px-3 py-1.5 text-sm font-semibold text-gray-300 hover:bg-white/5 hover:text-white sm:inline">
              {t('admin.open_game')}
            </a>
          }
        />
        <main className="mx-auto max-w-[110rem] space-y-6 px-4 py-6 sm:px-6 lg:py-8 animate-fade-in">
          <div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-white lg:text-4xl">{t('admin.console_title')}</h1>
            <p className="mt-1 text-gray-400">{t(isSuperAdmin ? 'admin.console_subtitle_super' : 'admin.console_subtitle')}</p>
          </div>

          {appConfig.version !== 'v2' && (
            <Callout tone="blue">
              <p className="font-semibold">{t('admin.banner.v1_active')}</p>
              <p className="mt-0.5 text-sky-200/80">{t(isSuperAdmin ? 'admin.banner.v1_active_super' : 'admin.banner.v1_active_admin')}</p>
            </Callout>
          )}
          {serviceIssue && (
            <Callout tone="red">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p>{t(`error.${serviceIssue}`)}</p>
                <Button size="sm" icon={<RefreshIcon />} onClick={probe}>
                  {t('common.retry')}
                </Button>
              </div>
            </Callout>
          )}

          <nav role="tablist" aria-label={t('admin.console_title')} className="flex gap-1 overflow-x-auto border-b border-white/10">
            {tabs.map((item) => (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={cx(
                  '-mb-px flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold whitespace-nowrap transition-colors [&_svg]:size-4',
                  tab === item.id ? 'border-amber-400 text-white' : 'border-transparent text-gray-400 hover:text-gray-200',
                )}
              >
                {item.icon}
                {t(item.label)}
              </button>
            ))}
          </nav>

          <div role="tabpanel">
            <Suspense fallback={<LoadingBlock />}>
              {tab === 'overview' && <OverviewTab />}
              {tab === 'requests' && <RequestsTab filter={requestFilter} onFilterChange={setRequestFilter} />}
              {tab === 'players' && <PlayersTab />}
              {tab === 'hubs' && <HubsTab />}
              {tab === 'ledger' && isSuperAdmin && <LedgerTab />}
              {tab === 'settings' && isSuperAdmin && <SettingsTab />}
              {tab === 'audit' && isSuperAdmin && <AuditTab />}
              {tab === 'version' && isSuperAdmin && (
                <div className="space-y-6">
                  <VersionSwitchPanel />
                  <GameSwitchesPanel />
                </div>
              )}
            </Suspense>
          </div>
        </main>

        <PlayerDetailModal playerId={playerId} onClose={() => setPlayerId(null)} />
        <HubDetailModal hubId={hubId} onClose={() => setHubId(null)} />
      </div>
    </AdminNavContext.Provider>
  );
};

const ManagerDenied: React.FC<{ user: User; onLogout: () => void }> = ({ user, onLogout }) => {
  const { t } = useV2Text();
  return (
    <div className="min-h-dvh">
      <TopBar user={user} onLogout={onLogout} />
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-20 text-center">
        <WarningIcon className="size-10 text-amber-400" />
        <h1 className="font-display text-2xl font-bold text-white">{t('admin.denied.title')}</h1>
        <p className="text-gray-400">{t('admin.denied.description')}</p>
        <div className="flex gap-2">
          <a href="/" className="inline-flex h-10 items-center rounded-lg bg-white/5 px-4 text-sm font-semibold text-gray-100 ring-1 ring-white/10 hover:bg-white/10">
            {t('admin.open_game')}
          </a>
          <Button variant="primary" onClick={onLogout}>
            {t('admin.sign_out')}
          </Button>
        </div>
      </div>
    </div>
  );
};

const AdminApp: React.FC<{ appConfig: AppConfigResponse }> = ({ appConfig }) => {
  const { t } = useV2Text();
  const toast = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    document.title = `${t('admin.console_title')} · ${t('app.name')}`;
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .then((restored) => !cancelled && setUser(restored))
      .finally(() => !cancelled && setBooting(false));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    onStaffUnauthorized(() => {
      setUser(null);
      toast.info(t('admin.session_expired'));
    });
    return () => onStaffUnauthorized(null);
  }, [toast, t]);

  const handleLogout = () => {
    logout();
    setUser(null);
  };

  if (booting) {
    return (
      <CoinSplash />
    );
  }
  if (!user) return <AdminLogin onLogin={setUser} />;
  if (user.role !== 'admin' && user.role !== 'super_admin') return <ManagerDenied user={user} onLogout={handleLogout} />;
  return <Console user={user} appConfig={appConfig} onLogout={handleLogout} />;
};

export default AdminApp;
