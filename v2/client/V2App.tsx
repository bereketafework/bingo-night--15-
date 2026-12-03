import React, { Suspense, lazy } from 'react';
import type { AppConfigResponse } from '../shared/types';
import { SpinnerContext } from '../../components/ui';
import { CoinSpinner, CoinSplash } from './components/CoinSpinner';

const PlayerApp = lazy(() => import('./player/PlayerApp'));
const EmailLinkScreen = lazy(() => import('./player/EmailLinkScreen'));
const AdminApp = lazy(() => import('./admin/AdminApp'));

export type V2Screen = 'player' | 'admin' | 'email';

/**
 * Version 2 entry: the player app, the admin console (/admin) or an email link (/auth/email).
 * Every loading indicator in v2 is the spinning Bingo Night coin.
 */
const V2App: React.FC<{ screen: V2Screen; appConfig: AppConfigResponse }> = ({ screen, appConfig }) => (
  <SpinnerContext.Provider value={CoinSpinner}>
    <Suspense fallback={<CoinSplash />}>
      {screen === 'admin' ? <AdminApp appConfig={appConfig} /> : screen === 'email' ? <EmailLinkScreen /> : <PlayerApp />}
    </Suspense>
  </SpinnerContext.Provider>
);

export default V2App;
