// A small notice under the header while the device is offline or the game server
// does not answer, and "You're back online" for a moment once it does again.
// Shown on every screen of both versions (Root renders it).
import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { retryNow, useConnectivity } from './connectivity';
import { statusText } from './statusText';
import { useSecondsUntil } from './StatusScreen';
import { Spinner, cx } from './ui';

const BACK_ONLINE_MS = 3000;

const ConnectionBanner: React.FC = () => {
  const { language } = useLanguage();
  const connectivity = useConnectivity();
  const problem = !connectivity.online ? 'offline' : connectivity.server === 'down' ? 'server' : null;
  const seconds = useSecondsUntil(problem === 'server' ? connectivity.nextCheckAt : null);

  // "Back online" for a few seconds after a problem clears.
  const [back, setBack] = useState(false);
  const previous = useRef(problem);
  useEffect(() => {
    const was = previous.current;
    previous.current = problem;
    if (problem) {
      setBack(false);
      return;
    }
    if (!was) return;
    setBack(true);
    const timer = window.setTimeout(() => setBack(false), BACK_ONLINE_MS);
    return () => window.clearTimeout(timer);
  }, [problem]);

  if (!problem && !back) return null;

  const detail =
    problem === 'server'
      ? connectivity.checking
        ? statusText(language, 'checking')
        : seconds !== null
          ? statusText(language, 'retry_in', { s: seconds })
          : null
      : null;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[4.5rem] z-[55] flex justify-center px-3">
      <div
        role="status"
        aria-live="polite"
        className={cx(
          'pointer-events-auto flex max-w-full animate-fade-in-up items-center gap-3 rounded-2xl py-2 pr-2 pl-3.5 text-sm shadow-2xl shadow-black/50 ring-1 backdrop-blur-md',
          problem === 'offline'
            ? 'bg-rose-950/90 text-rose-100 ring-rose-400/40'
            : problem === 'server'
              ? 'bg-amber-950/90 text-amber-100 ring-amber-400/40'
              : 'bg-emerald-950/90 pr-3.5 text-emerald-100 ring-emerald-400/40',
        )}
      >
        <span
          className={cx(
            'size-2.5 shrink-0 rounded-full',
            problem === 'offline' ? 'animate-pulse bg-rose-400' : problem === 'server' ? 'animate-pulse bg-amber-400' : 'bg-emerald-400',
          )}
          aria-hidden="true"
        />
        <span className="min-w-0">
          <span className="font-semibold">
            {problem === 'offline'
              ? statusText(language, 'banner_offline')
              : problem === 'server'
                ? statusText(language, 'banner_server')
                : statusText(language, 'banner_back')}
          </span>
          {detail && <span className="ml-1.5 text-xs whitespace-nowrap opacity-75">{detail}</span>}
        </span>
        {problem && (
          <button
            type="button"
            onClick={retryNow}
            disabled={connectivity.checking}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-semibold text-white ring-1 ring-white/15 transition hover:bg-white/15 disabled:opacity-60"
          >
            {connectivity.checking && <Spinner className="size-3.5" />}
            {statusText(language, 'try_again')}
          </button>
        )}
      </div>
    </div>
  );
};

export default ConnectionBanner;
