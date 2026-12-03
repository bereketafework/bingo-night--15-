import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { FilterPeriod, GameAuditLog, User, UserRole, WinningPattern } from '../types';
import { PATTERN_TEXT, WINNING_PATTERNS } from '../constants';
import {
  clearGameLogs,
  createUser,
  deleteUser,
  getEnabledWinningPatterns,
  getGameLogs,
  getSetting,
  getUsers,
  resetUserPassword,
  setSetting,
} from '../services/api';
import { useLanguage } from '../contexts/LanguageContext';
import { useToast } from './Toast';
import TopBar from './TopBar';
import RevenueChart from './RevenueChart';
import AuditTrailView from './AuditTrailView';
import WinningPatternVisualizer from './WinningPatternVisualizer';
import {
  AuditLogIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  DownloadIcon,
  GamepadIcon,
  KeyIcon,
  PrizeIcon,
  StakeIcon,
  TrashIcon,
  UserPlusIcon,
  UsersIcon,
  WarningIcon,
} from './icons';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  FieldLabel,
  IconButton,
  Modal,
  Panel,
  PanelHeader,
  SegmentedControl,
  Spinner,
  StatCard,
  TextField,
  cx,
} from './ui';

// Version switch + link to the v2 coin & hub console (Super Admin only, loaded on demand).
const VersionSwitchPanel = lazy(() => import('../v2/client/admin/VersionSwitchPanel'));

type Tab = 'overview' | 'users' | 'settings';
type ManageableRole = 'manager' | 'admin';

const money = (v: number) => `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const logStakes = (log: GameAuditLog) => log.settings.stake * log.settings.numberOfPlayers;

const manageableRoles = (role: UserRole): ManageableRole[] =>
  role === 'super_admin' ? ['manager', 'admin'] : role === 'admin' ? ['manager'] : [];

const ROLE_TONES = { super_admin: 'violet', admin: 'blue', manager: 'amber' } as const;

const useRoleLabel = () => {
  const { t_str } = useLanguage();
  return (role: UserRole) => t_str(role === 'super_admin' ? 'role_super_admin' : role === 'admin' ? 'role_admin' : 'role_manager');
};

// --- CSV export ---

/** Quotes a CSV cell; text starting with a formula character is prefixed so spreadsheets don't execute it. */
const csvCell = (value: string | number) => {
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function downloadCsv(logs: GameAuditLog[], t_str: (key: any) => string) {
  const header = ['date', 'game_id', 'manager', 'pattern', 'cards_played', 'stake_per_card', 'total_stakes', 'prizes_paid', 'house_profit', 'winner', 'called_sequence'].map(
    (key) => t_str(key),
  );
  const rows = logs.map((log) => [
    new Date(log.startTime).toISOString(),
    log.gameId,
    log.managerName,
    log.settings.pattern,
    log.settings.numberOfPlayers,
    log.settings.stake.toFixed(2),
    logStakes(log).toFixed(2),
    log.settings.prize.toFixed(2),
    (logStakes(log) - log.settings.prize).toFixed(2),
    log.winner?.name ?? '',
    log.calledNumbersSequence.length,
  ]);
  // BOM so Excel reads UTF-8 (Amharic names) correctly.
  const csv = '﻿' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `bingo-reports-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Overview ---

const Overview: React.FC<{ managers: User[] }> = ({ managers }) => {
  const { t, t_str } = useLanguage();
  const [period, setPeriod] = useState<FilterPeriod>('30d');
  const [managerId, setManagerId] = useState('all');
  const [logs, setLogs] = useState<GameAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<GameAuditLog | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getGameLogs({ period, managerId })
      .then((result) => {
        if (cancelled) return;
        setLogs(result);
        setError(null);
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [period, managerId]);

  const stats = useMemo(() => {
    const stakes = logs.reduce((sum, log) => sum + logStakes(log), 0);
    const prizes = logs.reduce((sum, log) => sum + log.settings.prize, 0);
    return { games: logs.length, stakes, prizes, profit: stakes - prizes };
  }, [logs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label={t_str('period')}
          value={period}
          onChange={setPeriod}
          className="w-full sm:w-auto"
          options={[
            { value: '7d', label: t('period_7d') },
            { value: '30d', label: t('period_30d') },
            { value: 'all', label: t('period_all') },
          ]}
        />
        <select
          value={managerId}
          onChange={(e) => setManagerId(e.target.value)}
          aria-label={t_str('manager')}
          className="h-11 rounded-xl bg-black/30 px-3 text-sm font-medium text-gray-200 ring-1 ring-white/10 ring-inset focus:ring-2 focus:ring-amber-400 focus:outline-none"
        >
          <option value="all">{t_str('all_managers')}</option>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <Button className="sm:ml-auto" icon={<DownloadIcon />} disabled={logs.length === 0} onClick={() => downloadCsv(logs, t_str)}>
          {t('export_csv')}
        </Button>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/20">
          <WarningIcon className="size-5 shrink-0" /> {error}
        </div>
      )}

      <div className={cx('grid gap-4 sm:grid-cols-2 xl:grid-cols-4 transition-opacity', loading && 'opacity-60')}>
        <StatCard icon={<GamepadIcon />} label={t('games_played')} value={stats.games.toLocaleString()} />
        <StatCard icon={<StakeIcon />} label={t('total_stakes')} value={money(stats.stakes)} tone="blue" />
        <StatCard icon={<PrizeIcon />} label={t('prizes_paid')} value={money(stats.prizes)} tone="amber" />
        <StatCard icon={<ChartBarIcon />} label={t('net_profit')} value={money(stats.profit)} tone={stats.profit >= 0 ? 'green' : 'red'} />
      </div>

      <Panel className="p-5 sm:p-6">
        <PanelHeader title={t('revenue_over_time')} description={t('revenue_over_time_description')} className="mb-4" />
        <RevenueChart logs={logs} period={period} loading={loading} />
      </Panel>

      <Panel className="overflow-hidden">
        <div className="p-5 sm:p-6">
          <PanelHeader icon={<AuditLogIcon />} title={t('game_reports')} description={t('game_reports_description')} />
        </div>
        {loading && logs.length === 0 ? (
          <div className="flex justify-center pb-10 text-gray-500">
            <Spinner className="size-6" />
          </div>
        ) : logs.length === 0 ? (
          <EmptyState title={t('no_reports')} className="pt-0" />
        ) : (
          <div className="max-h-[32rem] overflow-auto border-t border-white/5">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-gray-900 text-xs text-gray-400">
                <tr>
                  <th className="px-5 py-3 font-medium">{t('date')}</th>
                  <th className="px-5 py-3 font-medium">{t('manager')}</th>
                  <th className="px-5 py-3 text-right font-medium">{t('cards_played')}</th>
                  <th className="px-5 py-3 text-right font-medium">{t('total_stakes')}</th>
                  <th className="px-5 py-3 text-right font-medium">{t('prizes_paid')}</th>
                  <th className="px-5 py-3 text-right font-medium">{t('house_profit')}</th>
                  <th className="px-5 py-3 font-medium">{t('winner')}</th>
                  <th className="px-5 py-3">
                    <span className="sr-only">{t('actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {logs.map((log) => {
                  const stakes = logStakes(log);
                  const profit = stakes - log.settings.prize;
                  return (
                    <tr key={log.gameId} className="cursor-pointer transition-colors hover:bg-white/[0.03]" onClick={() => setSelected(log)}>
                      <td className="px-5 py-3 whitespace-nowrap text-gray-300">{new Date(log.startTime).toLocaleString()}</td>
                      <td className="px-5 py-3 font-medium text-white">{log.managerName}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-gray-300">{log.settings.numberOfPlayers}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-gray-200">{money(stakes)}</td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-gray-200">{money(log.settings.prize)}</td>
                      <td className={cx('px-5 py-3 text-right font-mono font-semibold tabular-nums', profit >= 0 ? 'text-emerald-400' : 'text-rose-400')}>
                        {money(profit)}
                      </td>
                      <td className="max-w-40 truncate px-5 py-3 text-amber-300">{log.winner?.name ?? '—'}</td>
                      <td className="px-5 py-3 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(log);
                          }}
                        >
                          {t('view')}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t_str('audit_trail')} size="xl">
        <div className="p-4 pt-12 sm:p-6 sm:pt-12">{selected && <AuditTrailView auditLog={selected} />}</div>
      </Modal>
    </div>
  );
};

// --- Users ---

const UsersTab: React.FC<{ actor: User; users: User[] | null; reload: () => Promise<void> }> = ({ actor, users, reload }) => {
  const { t, t_str } = useLanguage();
  const toast = useToast();
  const roleLabel = useRoleLabel();
  const creatable = manageableRoles(actor.role);

  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<ManageableRole>('manager');
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<User | null>(null);
  const [toReset, setToReset] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState('');

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await createUser(name.trim(), password, role);
      toast.success(t_str('user_created', { name: name.trim(), role: roleLabel(role) }));
      setName('');
      setPassword('');
      await reload();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const canManage = (u: User) => u.id !== actor.id && (creatable as UserRole[]).includes(u.role);
  const sorted = useMemo(() => {
    const order: Record<UserRole, number> = { super_admin: 0, admin: 1, manager: 2 };
    return [...(users ?? [])].sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name));
  }, [users]);

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <Panel className="self-start p-5 sm:p-6">
        <PanelHeader icon={<UserPlusIcon />} title={t('create_user')} />
        <form onSubmit={handleCreate} className="mt-5 space-y-4">
          <TextField
            label={t('username')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="manager3"
            autoComplete="off"
            hint={t('username_rules')}
            required
          />
          <TextField
            label={t('login_password_placeholder')}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            hint={t('password_rules')}
            required
          />
          {creatable.length > 1 && (
            <div>
              <FieldLabel>{t('role')}</FieldLabel>
              <SegmentedControl label={t_str('role')} value={role} onChange={setRole} options={creatable.map((r) => ({ value: r, label: roleLabel(r) }))} />
            </div>
          )}
          <Button type="submit" variant="primary" className="w-full" loading={creating} disabled={!name.trim() || password.length < 6}>
            {t('create_user')}
          </Button>
        </form>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="p-5 sm:p-6">
          <PanelHeader icon={<UsersIcon />} title={t('users')} description={t('users_description')} />
        </div>
        {users === null ? (
          <div className="flex justify-center pb-10 text-gray-500">
            <Spinner className="size-6" />
          </div>
        ) : sorted.length === 0 ? (
          <EmptyState title={t('no_users')} className="pt-0" />
        ) : (
          <ul className="divide-y divide-white/5 border-t border-white/5">
            {sorted.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="grid size-9 shrink-0 place-items-center rounded-full bg-white/5 font-semibold text-gray-300 uppercase">{u.name[0]}</div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white">
                      {u.name} {u.id === actor.id && <span className="text-sm text-gray-500">({t('you')})</span>}
                    </p>
                    <Badge tone={ROLE_TONES[u.role]}>{roleLabel(u.role)}</Badge>
                  </div>
                </div>
                {canManage(u) && (
                  <div className="flex shrink-0 gap-1">
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t_str('reset_password_for', { name: u.name })}
                      icon={<KeyIcon />}
                      onClick={() => {
                        setNewPassword('');
                        setToReset(u);
                      }}
                    />
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t_str('delete_user_named', { name: u.name })}
                      icon={<TrashIcon />}
                      className="hover:text-rose-300"
                      onClick={() => setToDelete(u)}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <ConfirmDialog
        open={!!toDelete}
        title={t_str('delete_user_title')}
        message={t('delete_user_message', { name: <b className="text-white">{toDelete?.name}</b> })}
        confirmLabel={t_str('delete')}
        cancelLabel={t_str('cancel')}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          try {
            const { message } = await deleteUser(toDelete!.id);
            toast.success(message);
            setToDelete(null);
            await reload();
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      />

      <ConfirmDialog
        open={!!toReset}
        tone="primary"
        title={t_str('reset_password_title')}
        message={t('reset_password_message', { name: <b className="text-white">{toReset?.name}</b> })}
        confirmLabel={t_str('save_password')}
        cancelLabel={t_str('cancel')}
        onCancel={() => setToReset(null)}
        onConfirm={async () => {
          if (newPassword.length < 6) {
            toast.error(t_str('password_rules'));
            return;
          }
          try {
            const { message } = await resetUserPassword(toReset!.id, newPassword);
            toast.success(message);
            setToReset(null);
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      >
        <TextField
          className="mt-4"
          label={t('new_password')}
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          autoComplete="new-password"
          hint={t('password_rules')}
        />
      </ConfirmDialog>
    </div>
  );
};

// --- Settings ---

const SettingsTab: React.FC<{ isSuperAdmin: boolean }> = ({ isSuperAdmin }) => {
  const { t, t_str } = useLanguage();
  const toast = useToast();
  const [percentage, setPercentage] = useState('70');
  const [savingPrize, setSavingPrize] = useState(false);
  const [patterns, setPatterns] = useState<Set<WinningPattern> | null>(null);
  const [savingPatterns, setSavingPatterns] = useState(false);
  const [clearTarget, setClearTarget] = useState<'old' | 'all' | null>(null);

  useEffect(() => {
    getSetting('winner_prize_percentage')
      .then((value) => value !== null && setPercentage(String(Math.round(parseFloat(value) * 1000) / 10)))
      .catch(() => {});
    if (isSuperAdmin) getEnabledWinningPatterns().then((list) => setPatterns(new Set(list)));
  }, [isSuperAdmin]);

  const percentValue = Number(percentage);
  const percentValid = percentage !== '' && Number.isFinite(percentValue) && percentValue >= 0 && percentValue <= 100;

  const savePrize = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!percentValid) return;
    setSavingPrize(true);
    try {
      await setSetting('winner_prize_percentage', String(percentValue / 100));
      toast.success(t_str('settings_saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingPrize(false);
    }
  };

  const savePatterns = async () => {
    if (!patterns || patterns.size === 0) return;
    setSavingPatterns(true);
    try {
      await setSetting('enabled_winning_patterns', JSON.stringify(WINNING_PATTERNS.filter((p) => patterns.has(p))));
      toast.success(t_str('patterns_saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingPatterns(false);
    }
  };

  const togglePattern = (pattern: WinningPattern) =>
    setPatterns((prev) => {
      const next = new Set(prev);
      if (next.has(pattern)) next.delete(pattern);
      else next.add(pattern);
      return next;
    });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel className="self-start p-5 sm:p-6">
        <PanelHeader icon={<PrizeIcon />} title={t('prize_settings')} description={t('prize_settings_description')} />
        <form onSubmit={savePrize} className="mt-5 space-y-4">
          <TextField
            label={t('winner_prize_percentage')}
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="0.1"
            value={percentage}
            onChange={(e) => setPercentage(e.target.value)}
            trailing={<span className="pr-2 text-gray-400">%</span>}
            error={percentValid ? undefined : t('percentage_range_error')}
            hint={percentValid ? t('prize_example', { prize: (100 * percentValue) / 100, stake: 100 }) : undefined}
          />
          <Button type="submit" variant="primary" loading={savingPrize} disabled={!percentValid}>
            {t('save_settings')}
          </Button>
        </form>
      </Panel>

      {isSuperAdmin && (
        <Panel className="self-start p-5 sm:p-6">
          <PanelHeader icon={<GamepadIcon />} title={t('enabled_winning_patterns')} description={t('enabled_winning_patterns_description')} />
          {patterns === null ? (
            <div className="flex justify-center py-8 text-gray-500">
              <Spinner className="size-6" />
            </div>
          ) : (
            <>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {WINNING_PATTERNS.map((p) => (
                  <label
                    key={p}
                    className={cx(
                      'flex cursor-pointer items-center gap-3 rounded-xl p-3 ring-1 transition',
                      patterns.has(p) ? 'bg-amber-400/10 ring-amber-400/40' : 'bg-white/[0.03] ring-white/10 hover:bg-white/[0.06]',
                    )}
                  >
                    <input type="checkbox" checked={patterns.has(p)} onChange={() => togglePattern(p)} className="size-4 accent-amber-400" />
                    <WinningPatternVisualizer pattern={p} size="tiny" />
                    <span className="font-medium text-white">{t(PATTERN_TEXT[p].name)}</span>
                  </label>
                ))}
              </div>
              {patterns.size === 0 && <p className="mt-3 text-sm text-rose-300">{t('patterns_required')}</p>}
              <Button variant="primary" className="mt-5" loading={savingPatterns} disabled={patterns.size === 0} onClick={savePatterns}>
                {t('save_patterns')}
              </Button>
            </>
          )}
        </Panel>
      )}

      {isSuperAdmin && (
        <Suspense fallback={<Panel className="flex justify-center p-8 text-gray-500 lg:col-span-2"><Spinner className="size-6" /></Panel>}>
          <VersionSwitchPanel className="lg:col-span-2" showConsoleLink />
        </Suspense>
      )}

      {isSuperAdmin && (
        <Panel className="p-5 ring-rose-500/30 sm:p-6 lg:col-span-2">
          <PanelHeader icon={<WarningIcon />} title={<span className="text-rose-300">{t('danger_zone')}</span>} description={t('danger_zone_description')} />
          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <Button variant="secondary" className="text-rose-200" icon={<TrashIcon />} onClick={() => setClearTarget('old')}>
              {t('clear_logs_older_90')}
            </Button>
            <Button variant="danger" icon={<TrashIcon />} onClick={() => setClearTarget('all')}>
              {t('clear_all_logs')}
            </Button>
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={clearTarget !== null}
        title={t_str(clearTarget === 'all' ? 'clear_all_logs' : 'clear_logs_older_90')}
        message={t(clearTarget === 'all' ? 'clear_all_logs_message' : 'clear_old_logs_message')}
        confirmLabel={t_str('delete')}
        cancelLabel={t_str('cancel')}
        onCancel={() => setClearTarget(null)}
        onConfirm={async () => {
          try {
            const { message } = await clearGameLogs(clearTarget === 'old' ? 90 : undefined);
            toast.success(message);
            setClearTarget(null);
          } catch (err) {
            toast.error((err as Error).message);
          }
        }}
      />
    </div>
  );
};

// --- Shell ---

const Dashboard: React.FC<{ user: User; onLogout: () => void }> = ({ user, onLogout }) => {
  const { t } = useLanguage();
  const toast = useToast();
  const isSuperAdmin = user.role === 'super_admin';
  const [tab, setTab] = useState<Tab>('overview');
  const [users, setUsers] = useState<User[] | null>(null);

  const reloadUsers = useCallback(async () => {
    try {
      setUsers(await getUsers());
    } catch (err) {
      setUsers([]);
      toast.error((err as Error).message);
    }
  }, [toast]);

  useEffect(() => {
    reloadUsers();
  }, [reloadUsers]);

  const managers = useMemo(() => (users ?? []).filter((u) => u.role === 'manager'), [users]);

  const tabs: { id: Tab; label: React.ReactNode; icon: React.ReactNode }[] = [
    { id: 'overview', label: t('tab_overview'), icon: <ChartBarIcon /> },
    { id: 'users', label: t('users'), icon: <UsersIcon /> },
    { id: 'settings', label: t('settings'), icon: <Cog6ToothIcon /> },
  ];

  return (
    <div className="min-h-dvh">
      <TopBar user={user} onLogout={onLogout} />
      <main className="mx-auto max-w-[110rem] space-y-6 px-4 py-6 sm:px-6 lg:py-8 animate-fade-in">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white lg:text-4xl">
            {isSuperAdmin ? t('super_admin_dashboard') : t('admin_dashboard')}
          </h1>
          <p className="mt-1 text-gray-400">{isSuperAdmin ? t('super_admin_dashboard_description') : t('admin_dashboard_description')}</p>
        </div>

        <nav role="tablist" aria-label="Dashboard" className="flex gap-1 overflow-x-auto border-b border-white/10">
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
              {item.label}
            </button>
          ))}
        </nav>

        <div role="tabpanel">
          {tab === 'overview' && <Overview managers={managers} />}
          {tab === 'users' && <UsersTab actor={user} users={users} reload={reloadUsers} />}
          {tab === 'settings' && <SettingsTab isSuperAdmin={isSuperAdmin} />}
        </div>
      </main>
    </div>
  );
};

export default Dashboard;
