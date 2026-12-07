import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { AppConfigResponse } from './v2/shared/types';
import { CoinSplash } from './v2/client/components/CoinSpinner';
import ConnectionBanner from './components/ConnectionBanner';
import StatusScreen from './components/StatusScreen';
import { fetchWithTimeout, isServerDownStatus, reportServerFailure, reportServerOk } from './components/connectivity';

// Each version is its own bundle: v1 players never download v2 code and vice versa.
const V1App = lazy(() => import('./App'));
const V2App = lazy(() => import('./v2/client/V2App'));

// A host without this endpoint (an older or static deployment) runs version 1.
const FALLBACK: AppConfigResponse = { version: 'v1', source: 'fallback', serverDefault: 'v1', v2Supported: false };

const Splash: React.FC = () => <CoinSplash />;

/**
 * Picks the app version the server says is active. Two paths always open v2
 * screens: /admin (coin & hub admin console) and /auth/email (email links).
 * When the server cannot be reached (no internet, server down) it shows a status
 * page that keeps checking and opens the app as soon as the server answers.
 */
const Root: React.FC = () => {
  const [config, setConfig] = useState<AppConfigResponse | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const response = await fetchWithTimeout('/api/app-config', { cache: 'no-store' }, 10_000);
      if (isServerDownStatus(response.status)) throw new Error(`Server unavailable (${response.status})`);
      const value: AppConfigResponse = response.ok ? await response.json() : FALLBACK;
      reportServerOk();
      if (!mounted.current) return;
      setConfig(value);
      setUnreachable(false);
    } catch {
      reportServerFailure();
      if (mounted.current) setUnreachable(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  if (!config) return unreachable ? <StatusScreen kind="connection" onRetry={load} /> : <Splash />;

  const path = window.location.pathname;
  const v2Screen = path.startsWith('/admin') ? 'admin' : path.startsWith('/auth/email') ? 'email' : config.version === 'v2' ? 'player' : null;

  return (
    <>
      <Suspense fallback={<Splash />}>{v2Screen ? <V2App screen={v2Screen} appConfig={config} /> : <V1App />}</Suspense>
      <ConnectionBanner />
    </>
  );
};

export default Root;
