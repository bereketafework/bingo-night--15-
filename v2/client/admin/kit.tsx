// Small building blocks shared by the admin console tabs.
import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { User } from '../../../types';
import type { CoinRequestStatus, HubStatus, LedgerTxType, Paged } from '../../shared/types';
import { Badge, Button, EmptyState, Panel, cx } from '../../../components/ui';
import { CheckIcon, CopyIcon, RefreshIcon, WarningIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { useV2Text } from '../i18n';
import { CoinLoader } from '../components/CoinSpinner';

// --- Console navigation (open a player / hub / filtered list from anywhere) ---

export type AdminTab = 'overview' | 'requests' | 'players' | 'hubs' | 'ledger' | 'settings' | 'audit' | 'version';

export interface RequestFilter {
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'all';
  type: 'all' | 'purchase' | 'return';
}

export interface AdminNav {
  user: User;
  isSuperAdmin: boolean;
  openPlayer: (playerId: string) => void;
  openHub: (hubId: string) => void;
  openRequests: (filter: Partial<RequestFilter>) => void;
  goTo: (tab: AdminTab) => void;
}

export const AdminNavContext = createContext<AdminNav | null>(null);

export const useAdminNav = (): AdminNav => {
  const nav = useContext(AdminNavContext);
  if (!nav) throw new Error('useAdminNav must be used inside the admin console');
  return nav;
};

// --- Data loading ---

/** Cursor-paged list: first page on mount / when deps change, then "load more". */
export function usePaged<T>(fetchPage: (cursor: string | null) => Promise<Paged<T>>, deps: React.DependencyList) {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const generation = useRef(0);
  const toast = useToast();
  const { errorText } = useV2Text();

  const reload = useCallback(async () => {
    const gen = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchRef.current(null);
      if (gen !== generation.current) return;
      setItems(page.items);
      setCursor(page.nextCursor);
    } catch (err) {
      if (gen === generation.current) setError(err);
    } finally {
      if (gen === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const loadMore = useCallback(async () => {
    if (!cursor) return;
    const gen = generation.current;
    setLoadingMore(true);
    try {
      const page = await fetchRef.current(cursor);
      if (gen !== generation.current) return;
      setItems((previous) => [...previous, ...page.items]);
      setCursor(page.nextCursor);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, toast, errorText]);

  return { items, setItems, hasMore: cursor !== null, loading, loadingMore, error, reload, loadMore };
}

/** Loads one resource; `reload` refetches (silently when `quiet`). */
export function useResource<T>(fetcher: () => Promise<T>, deps: React.DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const generation = useRef(0);

  const reload = useCallback(async (quiet = false) => {
    const gen = ++generation.current;
    if (!quiet) setLoading(true);
    try {
      const value = await fetchRef.current();
      if (gen !== generation.current) return;
      setData(value);
      setError(null);
    } catch (err) {
      if (gen === generation.current) setError(err);
    } finally {
      if (gen === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, setData, loading, error, reload };
}

/** Calls `fn` every `ms` while the tab is visible. */
export function useVisibleInterval(fn: () => void, ms: number) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') fnRef.current();
    }, ms);
    return () => window.clearInterval(timer);
  }, [ms]);
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

// --- States ---

export const LoadingBlock: React.FC<{ className?: string }> = ({ className }) => {
  const { t } = useV2Text();
  return (
    <CoinLoader className={cx('py-12', className)} label={t('common.loading')} />
  );
};

export const ErrorBlock: React.FC<{ error: unknown; onRetry?: () => void; className?: string }> = ({ error, onRetry, className }) => {
  const { t, errorText } = useV2Text();
  return (
    <div role="alert" className={cx('flex flex-col items-center gap-3 px-4 py-10 text-center', className)}>
      <WarningIcon className="size-8 text-rose-400" />
      <p className="max-w-md text-sm text-rose-200">{errorText(error)}</p>
      {onRetry && (
        <Button size="sm" icon={<RefreshIcon />} onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
};

/** Loading / error / empty wrapper for lists. */
export const ListState: React.FC<{
  loading: boolean;
  error: unknown;
  empty: boolean;
  emptyTitle?: React.ReactNode;
  emptyDescription?: React.ReactNode;
  onRetry?: () => void;
  children: React.ReactNode;
}> = ({ loading, error, empty, emptyTitle, emptyDescription, onRetry, children }) => {
  const { t } = useV2Text();
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorBlock error={error} onRetry={onRetry} />;
  if (empty) return <EmptyState title={emptyTitle ?? t('common.none')} description={emptyDescription} />;
  return <>{children}</>;
};

export const LoadMore: React.FC<{ hasMore: boolean; loading: boolean; onClick: () => void }> = ({ hasMore, loading, onClick }) => {
  const { t } = useV2Text();
  if (!hasMore) return null;
  return (
    <div className="flex justify-center border-t border-white/5 p-4">
      <Button size="sm" loading={loading} onClick={onClick}>
        {t('common.load_more')}
      </Button>
    </div>
  );
};

// --- Tables ---

export const TableWrap: React.FC<{ children: React.ReactNode; minWidth?: string; className?: string }> = ({
  children,
  minWidth = '48rem',
  className,
}) => (
  <div className={cx('overflow-x-auto', className)}>
    <table className="w-full text-left text-sm" style={{ minWidth }}>
      {children}
    </table>
  </div>
);

export const THead: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <thead className="bg-white/[0.02] text-xs text-gray-400">
    <tr>{children}</tr>
  </thead>
);

export const Th: React.FC<{ children?: React.ReactNode; align?: 'left' | 'right'; className?: string }> = ({ children, align, className }) => (
  <th scope="col" className={cx('px-4 py-3 font-medium whitespace-nowrap', align === 'right' && 'text-right', className)}>
    {children}
  </th>
);

export const Td: React.FC<{ children?: React.ReactNode; align?: 'left' | 'right'; className?: string; colSpan?: number }> = ({
  children,
  align,
  className,
  colSpan,
}) => (
  <td colSpan={colSpan} className={cx('px-4 py-3 align-middle', align === 'right' && 'text-right', className)}>
    {children}
  </td>
);

// --- Cards ---

export const MetricCard: React.FC<{
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: 'amber' | 'green' | 'red' | 'blue' | 'violet' | 'gray';
  onClick?: () => void;
  className?: string;
}> = ({ label, value, sub, icon, tone = 'amber', onClick, className }) => {
  const tones = {
    amber: 'bg-amber-400/10 text-amber-300 ring-amber-400/20',
    green: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/20',
    red: 'bg-rose-400/10 text-rose-300 ring-rose-400/20',
    blue: 'bg-sky-400/10 text-sky-300 ring-sky-400/20',
    violet: 'bg-violet-400/10 text-violet-300 ring-violet-400/20',
    gray: 'bg-white/5 text-gray-300 ring-white/10',
  };
  const body = (
    <>
      {icon && <div className={cx('grid size-10 shrink-0 place-items-center rounded-xl ring-1 [&_svg]:size-5', tones[tone])}>{icon}</div>}
      <div className="min-w-0 flex-1 text-left">
        <p className="truncate text-xs font-medium text-gray-400">{label}</p>
        <div className="mt-0.5 truncate font-display text-xl font-bold text-white 3xl:text-2xl">{value}</div>
        {sub && <div className="mt-1 text-xs text-gray-500">{sub}</div>}
      </div>
    </>
  );
  const classes = cx('flex items-start gap-3 rounded-2xl bg-gray-900/70 p-4 ring-1 ring-white/10', className);
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(classes, 'transition hover:bg-gray-900 hover:ring-amber-400/40')}>
      {body}
    </button>
  ) : (
    <div className={classes}>{body}</div>
  );
};

export const SectionTitle: React.FC<{ children: React.ReactNode; action?: React.ReactNode }> = ({ children, action }) => (
  <div className="mb-3 flex items-center justify-between gap-2">
    <h2 className="text-xs font-semibold tracking-[0.18em] text-gray-400 uppercase">{children}</h2>
    {action}
  </div>
);

export { Panel };

// --- Form fields ---

export const TextAreaField: React.FC<
  Omit<React.ComponentProps<'textarea'>, 'onChange' | 'value'> & {
    label: React.ReactNode;
    value: string;
    onChange: (value: string) => void;
    hint?: React.ReactNode;
    error?: React.ReactNode;
  }
> = ({ label, value, onChange, hint, error, className, rows = 3, ...rest }) => {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-300">
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-msg` : undefined}
        className={cx(
          'block w-full resize-y rounded-xl bg-black/30 px-3.5 py-2.5 text-gray-100 ring-1 ring-inset placeholder:text-gray-500 focus:ring-2 focus:ring-amber-400 focus:outline-none',
          error ? 'ring-rose-500/70' : 'ring-white/10',
        )}
        {...rest}
      />
      {error ? (
        <p id={`${id}-msg`} className="mt-1.5 text-sm text-rose-400">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-msg`} className="mt-1.5 text-xs text-gray-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
};

export const SelectField: React.FC<{
  label: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}> = ({ label, value, onChange, options, className }) => {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-300">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="block h-11 w-full rounded-xl bg-black/30 px-3 text-gray-100 ring-1 ring-white/10 ring-inset focus:ring-2 focus:ring-amber-400 focus:outline-none [&>option]:bg-gray-900"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
};

export const ToggleField: React.FC<{
  label: React.ReactNode;
  hint?: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  tone?: 'amber' | 'red';
}> = ({ label, hint, checked, onChange, disabled, tone = 'amber' }) => {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-gray-200">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-xs text-gray-500">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative mt-0.5 h-6 w-11 shrink-0 rounded-full ring-1 ring-inset transition-colors disabled:opacity-50',
          checked ? (tone === 'red' ? 'bg-rose-500 ring-rose-400' : 'bg-amber-400 ring-amber-300') : 'bg-white/10 ring-white/15',
        )}
      >
        <span
          className={cx(
            'absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-5',
          )}
        />
      </button>
    </div>
  );
};

// --- Badges ---

export const RequestStatusBadge: React.FC<{ status: CoinRequestStatus }> = ({ status }) => {
  const { t } = useV2Text();
  const tone = status === 'pending' ? 'amber' : status === 'approved' ? 'green' : status === 'rejected' ? 'red' : 'gray';
  return <Badge tone={tone}>{t(`request.status.${status}`)}</Badge>;
};

export const HubStatusBadge: React.FC<{ status: HubStatus }> = ({ status }) => {
  const { t } = useV2Text();
  const tone = status === 'waiting' ? 'blue' : status === 'running' ? 'amber' : status === 'finished' ? 'green' : 'gray';
  return <Badge tone={tone}>{t(`hub.status.${status}`)}</Badge>;
};

export const PlayerStatusBadge: React.FC<{ status: 'active' | 'suspended' }> = ({ status }) => {
  const { t } = useV2Text();
  return <Badge tone={status === 'active' ? 'green' : 'red'}>{t(`admin.player_status.${status}`)}</Badge>;
};

export const TX_TYPES: LedgerTxType[] = [
  'signup_bonus',
  'purchase',
  'return_hold',
  'return_release',
  'return_settle',
  'stake',
  'refund',
  'payout',
  'adjustment',
  'vault_mint',
];

const TX_TONES: Record<LedgerTxType, 'gray' | 'amber' | 'green' | 'red' | 'blue' | 'violet'> = {
  signup_bonus: 'violet',
  purchase: 'green',
  return_hold: 'amber',
  return_release: 'gray',
  return_settle: 'blue',
  stake: 'gray',
  refund: 'gray',
  payout: 'green',
  adjustment: 'red',
  vault_mint: 'violet',
};

export const TxTypeBadge: React.FC<{ type: LedgerTxType }> = ({ type }) => {
  const { t } = useV2Text();
  return <Badge tone={TX_TONES[type] ?? 'gray'}>{t(`tx.${type}`)}</Badge>;
};

export const OnlineDot: React.FC<{ online: boolean }> = ({ online }) => {
  const { t } = useV2Text();
  return (
    <span
      className={cx('inline-block size-2 shrink-0 rounded-full', online ? 'bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400' : 'bg-gray-600')}
      title={online ? t('common.online') : t('common.offline')}
      aria-label={online ? t('common.online') : t('common.offline')}
      role="img"
    />
  );
};

// --- Misc ---

export const CopyButton: React.FC<{ value: string; label?: string; className?: string }> = ({ value, label, className }) => {
  const { t } = useV2Text();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: nothing else to do.
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className={cx('inline-flex items-center rounded-md p-1 text-gray-500 transition-colors hover:bg-white/5 hover:text-gray-200', className)}
      aria-label={copied ? t('common.copied') : (label ?? t('common.copy'))}
      title={copied ? t('common.copied') : (label ?? t('common.copy'))}
    >
      {copied ? <CheckIcon className="size-4 text-emerald-400" /> : <CopyIcon className="size-4" />}
    </button>
  );
};

export const shortId = (id: string | null | undefined) => (id ? id.slice(0, 8) : '—');

export const Mono: React.FC<{ children: React.ReactNode; className?: string; title?: string }> = ({ children, className, title }) => (
  <span title={title} className={cx('font-mono text-xs text-gray-400', className)}>
    {children}
  </span>
);

/** Two-column label/value list. */
export const KeyValues: React.FC<{ items: [React.ReactNode, React.ReactNode][]; className?: string }> = ({ items, className }) => (
  <dl className={cx('grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]', className)}>
    {items.map(([key, value], index) => (
      <React.Fragment key={index}>
        <dt className="text-gray-500">{key}</dt>
        <dd className="min-w-0 break-words text-gray-200">{value}</dd>
      </React.Fragment>
    ))}
  </dl>
);

export const Callout: React.FC<{ tone?: 'amber' | 'red' | 'blue'; icon?: React.ReactNode; children: React.ReactNode; className?: string }> = ({
  tone = 'amber',
  icon,
  children,
  className,
}) => {
  const tones = {
    amber: 'bg-amber-400/10 text-amber-100 ring-amber-400/25',
    red: 'bg-rose-500/10 text-rose-200 ring-rose-500/25',
    blue: 'bg-sky-400/10 text-sky-100 ring-sky-400/25',
  };
  return (
    <div className={cx('flex gap-3 rounded-xl p-3.5 text-sm ring-1', tones[tone], className)}>
      {icon ?? <WarningIcon className="mt-0.5 size-5 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};
