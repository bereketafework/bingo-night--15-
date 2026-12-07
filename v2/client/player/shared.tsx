// Small building blocks shared by the player screens.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PATTERN_TEXT } from '../../../constants';
import { useLanguage } from '../../../contexts/LanguageContext';
import { WinningPattern } from '../../../types';
import type { CoinRequestStatus, HubStatus } from '../../shared/types';
import { useToast } from '../../../components/Toast';
import { Badge, cx } from '../../../components/ui';
import { useV2Text } from '../i18n';

/** Translated name of a winning pattern (falls back to the raw value). */
export function usePatternName() {
  const { t_str } = useLanguage();
  return useCallback(
    (pattern: string) => {
      const text = PATTERN_TEXT[pattern as WinningPattern];
      return text ? t_str(text.name) : pattern;
    },
    [t_str],
  );
}

export const isPattern = (pattern: string): pattern is WinningPattern =>
  (Object.values(WinningPattern) as string[]).includes(pattern);

/**
 * Runs async actions with a busy flag per key and shows failures as toasts.
 * Returns the action's result, or undefined when it failed.
 */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const { errorText } = useV2Text();
  const mounted = useRef(true);
  useEffect(() => {
    // Set again on mount: StrictMode runs effects twice (mount, cleanup, mount).
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, onError?: (err: unknown) => boolean | void): Promise<T | undefined> => {
      setBusy(key);
      try {
        return await fn();
      } catch (err) {
        if (!onError?.(err)) toast.error(errorText(err));
        return undefined;
      } finally {
        if (mounted.current) setBusy(null);
      }
    },
    [toast, errorText],
  );
  return { run, busy };
}

/** "4:05" style duration from milliseconds. */
export const formatClock = (ms: number) => {
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const HUB_TONES: Record<HubStatus, 'green' | 'amber' | 'gray' | 'red'> = {
  waiting: 'green',
  running: 'amber',
  finished: 'gray',
  cancelled: 'red',
};

export const HubStatusBadge: React.FC<{ status: HubStatus }> = ({ status }) => {
  const { t } = useV2Text();
  return <Badge tone={HUB_TONES[status]}>{t(`hub.status.${status}`)}</Badge>;
};

const REQUEST_TONES: Record<CoinRequestStatus, 'amber' | 'green' | 'red' | 'gray'> = {
  pending: 'amber',
  approved: 'green',
  rejected: 'red',
  cancelled: 'gray',
};

export const RequestStatusBadge: React.FC<{ status: CoinRequestStatus }> = ({ status }) => {
  const { t } = useV2Text();
  return <Badge tone={REQUEST_TONES[status]}>{t(`request.status.${status}`)}</Badge>;
};

/** Green/grey presence dot. */
export const OnlineDot: React.FC<{ online: boolean; className?: string }> = ({ online, className }) => {
  const { t } = useV2Text();
  return (
    <span
      className={cx('inline-block size-2 shrink-0 rounded-full', online ? 'bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/60' : 'bg-gray-600', className)}
      role="img"
      aria-label={online ? t('common.online') : t('common.offline')}
    />
  );
};

/** Label + value row for detail lists. */
export const InfoRow: React.FC<{ label: React.ReactNode; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
  <div className={cx('flex items-center justify-between gap-3 text-sm', className)}>
    <dt className="flex min-w-0 items-center gap-1.5 text-gray-400 [&_svg]:size-4">{label}</dt>
    <dd className="min-w-0 text-right font-semibold text-gray-100">{children}</dd>
  </div>
);

/** Inline error box with a retry button. */
export const ErrorBox: React.FC<{ message: string; onRetry?: () => void; retryLabel?: string }> = ({ message, onRetry, retryLabel }) => (
  <div role="alert" className="flex flex-col items-center gap-3 rounded-xl bg-rose-500/10 p-4 text-center text-sm text-rose-200 ring-1 ring-rose-500/20">
    <p>{message}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} className="rounded-lg bg-white/10 px-3 py-1.5 font-semibold text-white hover:bg-white/15">
        {retryLabel}
      </button>
    )}
  </div>
);

/** Copies text and briefly shows a check mark. */
export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      window.setTimeout(() => setCopied((current) => (current === text ? null : current)), 1500);
    } catch {
      // Clipboard blocked: nothing else to do.
    }
  }, []);
  return { copy, copied };
}
