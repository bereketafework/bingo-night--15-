// Full-page screens for when the app cannot be used: no internet, the game server
// not answering, a part of the app that failed to load, or a crash. Connection
// screens keep checking by themselves and call `onRetry` once the server answers.
import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import LanguageSwitcher from './LanguageSwitcher';
import { BrandMark } from './TopBar';
import { Button, Spinner, cx } from './ui';
import { retryNow, useConnectivity } from './connectivity';
import { statusText, type StatusTextKey } from './statusText';

export type StatusKind = 'connection' | 'update' | 'crash';

/** Whole seconds until `at` (epoch ms), ticking once a second; null without a time. */
export function useSecondsUntil(at: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [at]);
  return at === null ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

// --- Illustrations (inline, so they show even when nothing else can load) ---

const Halo: React.FC<{ tone: 'rose' | 'amber' | 'sky'; children: React.ReactNode }> = ({ tone, children }) => (
  <div className="relative mx-auto grid size-36 place-items-center" aria-hidden="true">
    <span
      className={cx(
        'absolute inset-0 animate-ping rounded-full opacity-20 [animation-duration:2.6s]',
        tone === 'rose' ? 'bg-rose-400' : tone === 'amber' ? 'bg-amber-400' : 'bg-sky-400',
      )}
    />
    <span
      className={cx(
        'absolute inset-3 rounded-full ring-1',
        tone === 'rose' ? 'bg-rose-400/10 ring-rose-400/30' : tone === 'amber' ? 'bg-amber-400/10 ring-amber-400/30' : 'bg-sky-400/10 ring-sky-400/30',
      )}
    />
    <div className="relative">{children}</div>
  </div>
);

const OfflineArt: React.FC = () => (
  <Halo tone="rose">
    <svg viewBox="0 0 64 64" className="size-16 text-rose-300" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round">
      <path d="M8 26a34 34 0 0 1 48 0" opacity="0.35" />
      <path d="M16 35a22 22 0 0 1 32 0" opacity="0.6" />
      <path d="M24.5 44a10 10 0 0 1 15 0" />
      <circle cx="32" cy="52" r="2.5" fill="currentColor" stroke="none" />
      <path d="M12 10 52 56" className="text-rose-400" stroke="currentColor" />
    </svg>
  </Halo>
);

/** A server rack fast asleep under the moon: the game server is down. */
const ServerArt: React.FC = () => (
  <Halo tone="amber">
    <svg viewBox="0 0 72 72" className="size-[4.5rem]" fill="none">
      <rect x="8" y="30" width="42" height="15" rx="4" className="fill-gray-800 stroke-gray-500" strokeWidth="2.5" />
      <rect x="8" y="49" width="42" height="15" rx="4" className="fill-gray-800 stroke-gray-500" strokeWidth="2.5" />
      <circle cx="17" cy="37.5" r="2.2" className="fill-rose-400" />
      <circle cx="17" cy="56.5" r="2.2" className="fill-rose-400/50" />
      <path d="M25 37.5h17M25 56.5h17" className="stroke-gray-600" strokeWidth="2.5" strokeLinecap="round" />
      {/* The crescent from the app logo. */}
      <path
        transform="translate(45 3) scale(1.05)"
        className="fill-amber-300"
        d="M9.528 1.718a.75.75 0 0 1 .162.819A8.97 8.97 0 0 0 9 6a9 9 0 0 0 9 9 8.97 8.97 0 0 0 3.463-.69.75.75 0 0 1 .981.98 10.503 10.503 0 0 1-9.694 6.46c-5.799 0-10.5-4.7-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 0 1 .818.162Z"
      />
      <text x="36" y="22" className="fill-amber-200/80 font-display text-[10px] font-black">z</text>
      <text x="29" y="13" className="fill-amber-200/50 font-display text-[7px] font-black">z</text>
    </svg>
  </Halo>
);

const UpdateArt: React.FC = () => (
  <Halo tone="sky">
    <svg viewBox="0 0 64 64" className="size-16 text-sky-300" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M50 22A20 20 0 0 0 14 24" />
      <path d="M14 12v12h12" />
      <path d="M14 42a20 20 0 0 0 36-2" />
      <path d="M50 52V40H38" />
    </svg>
  </Halo>
);

const CrashArt: React.FC = () => (
  <Halo tone="rose">
    <svg viewBox="0 0 64 64" className="size-16 text-rose-300" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M28.2 10.6a4.4 4.4 0 0 1 7.6 0l21 36.6a4.4 4.4 0 0 1-3.8 6.6H11a4.4 4.4 0 0 1-3.8-6.6Z" />
      <path d="M32 26v11" />
      <circle cx="32" cy="45" r="1.5" fill="currentColor" />
    </svg>
  </Halo>
);

const ShieldTick: React.FC = () => (
  <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.3 7.5 9.5 4.4-1.2 7.5-4.9 7.5-9.5V6Z" />
    <path d="m8.8 12.2 2.2 2.2 4.3-4.6" />
  </svg>
);

// --- Screen ---

const StatusScreen: React.FC<{
  kind: StatusKind;
  /** Connection screens: called once the server answers again (and by "Try again"). Others: "Try again". */
  onRetry?: () => void;
  error?: unknown;
}> = ({ kind, onRetry, error }) => {
  const { language } = useLanguage();
  const tx = (key: StatusTextKey, vars?: Record<string, string | number>) => statusText(language, key, vars);
  const connectivity = useConnectivity();
  const seconds = useSecondsUntil(kind === 'connection' ? connectivity.nextCheckAt : null);
  const offline = !connectivity.online;

  // Back online and the server answers: let the caller load again.
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  const reachable = connectivity.online && connectivity.server === 'up' && !connectivity.checking;
  const wasReachable = useRef(reachable);
  useEffect(() => {
    if (kind === 'connection' && reachable && !wasReachable.current) retryRef.current?.();
    wasReachable.current = reachable;
  }, [kind, reachable]);

  const variant = kind === 'connection' ? (offline ? 'offline' : 'server') : kind;
  const title = { offline: tx('offline_title'), server: tx('server_title'), update: tx('update_title'), crash: tx('crash_title') }[variant];
  const body = { offline: tx('offline_body'), server: tx('server_body'), update: tx('update_body'), crash: tx('crash_body') }[variant];
  const tips =
    variant === 'offline'
      ? [tx('offline_tip_1'), tx('offline_tip_2'), tx('offline_tip_3')]
      : variant === 'server'
        ? [tx('server_tip_1'), tx('server_tip_2')]
        : [];
  const art = { offline: <OfflineArt />, server: <ServerArt />, update: <UpdateArt />, crash: <CrashArt /> }[variant];

  const statusLine =
    kind !== 'connection'
      ? null
      : offline
        ? tx('waiting_network')
        : connectivity.checking
          ? tx('checking')
          : seconds !== null
            ? tx('retry_in', { s: seconds })
            : null;

  const tryAgain = () => {
    retryNow();
    onRetry?.();
  };
  const message = error instanceof Error ? error.message : error ? String(error) : '';

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark />
          <span className="truncate font-display text-lg font-extrabold tracking-tight text-white">{tx('app_name')}</span>
        </div>
        <LanguageSwitcher />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pt-4 pb-16">
        <div className="w-full max-w-md animate-fade-in-up text-center" role={kind === 'crash' ? 'alert' : undefined}>
          {art}
          <h1 className="mt-6 font-display text-2xl font-extrabold text-balance text-white sm:text-3xl">{title}</h1>
          <p className="mx-auto mt-2 max-w-sm text-pretty text-gray-400">{body}</p>

          {tips.length > 0 && (
            <ul className="mx-auto mt-5 max-w-sm space-y-2 rounded-2xl bg-white/[0.03] p-4 text-left text-sm text-gray-300 ring-1 ring-white/10">
              {tips.map((tip) => (
                <li key={tip} className="flex gap-2.5">
                  <span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
                  {tip}
                </li>
              ))}
            </ul>
          )}

          <p className="mt-4 inline-flex items-center gap-2 text-sm text-emerald-300/90">
            <ShieldTick /> {tx('safe')}
          </p>

          <div className="mt-7 flex flex-col items-center gap-3">
            {kind === 'connection' ? (
              <Button variant="primary" size="lg" className="min-w-48" onClick={tryAgain} loading={connectivity.checking}>
                {tx('try_again')}
              </Button>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button variant="primary" size="lg" className="min-w-40" onClick={() => window.location.reload()}>
                  {tx('reload')}
                </Button>
                <Button size="lg" onClick={() => window.location.assign('/')}>
                  {tx('go_home')}
                </Button>
              </div>
            )}
            {statusLine && (
              <p role="status" aria-live="polite" className="flex items-center gap-2 text-xs text-gray-500">
                {(connectivity.checking || offline) && <Spinner className="size-3.5" />}
                {statusLine}
              </p>
            )}
          </div>

          {kind === 'crash' && message && (
            <details className="mx-auto mt-8 max-w-sm text-left text-xs text-gray-500">
              <summary className="cursor-pointer select-none text-center hover:text-gray-300">{tx('details')}</summary>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-black/40 p-3 whitespace-pre-wrap text-gray-400 ring-1 ring-white/10">{message}</pre>
            </details>
          )}
        </div>
      </main>
    </div>
  );
};

export default StatusScreen;
