import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { AppConfigResponse } from './v2/shared/types';
import { CoinSplash } from './v2/client/components/CoinSpinner';

// Each version is its own bundle: v1 players never download v2 code and vice versa.
const V1App = lazy(() => import('./App'));
const V2App = lazy(() => import('./v2/client/V2App'));

const FALLBACK: AppConfigResponse = { version: 'v1', source: 'fallback', serverDefault: 'v1', v2Supported: false };

const Splash: React.FC = () => <CoinSplash />;

/**
 * Picks the app version the server says is active. Two paths always open v2
 * screens: /admin (coin & hub admin console) and /auth/email (email links).
 */
const Root: React.FC = () => {
  const [config, setConfig] = useState<AppConfigResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/app-config')
      .then((response) => (response.ok ? response.json() : FALLBACK))
      .catch(() => FALLBACK) // v1 shows its own "server unreachable" screen
      .then((value: AppConfigResponse) => !cancelled && setConfig(value));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!config) return <Splash />;

  const path = window.location.pathname;
  const v2Screen = path.startsWith('/admin') ? 'admin' : path.startsWith('/auth/email') ? 'email' : config.version === 'v2' ? 'player' : null;

  return (
    <Suspense fallback={<Splash />}>{v2Screen ? <V2App screen={v2Screen} appConfig={config} /> : <V1App />}</Suspense>
  );
};

export default Root;
