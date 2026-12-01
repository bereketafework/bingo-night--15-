import React, { useCallback, useEffect, useState } from 'react';
import LoginScreen from './components/LoginScreen';
import ManagerView from './components/ManagerView';
import PlayerClient from './components/PlayerClient';
import Dashboard from './components/Dashboard';
import { BrandMark } from './components/TopBar';
import { useToast } from './components/Toast';
import { Button, Spinner } from './components/ui';
import { WarningIcon } from './components/icons';
import { User } from './types';
import { loadSession, logout, onUnauthorized, pingServer, restoreSession } from './services/api';
import { useLanguage } from './contexts/LanguageContext';

const hasJoinLink = () => new URLSearchParams(window.location.search).has('game');

const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [serverError, setServerError] = useState<string | null>(null);
  // A join link always opens the player screen; otherwise a saved session means a staff member.
  const [appMode, setAppMode] = useState<'manager' | 'player'>(() => (!hasJoinLink() && loadSession() ? 'manager' : 'player'));
  const { t, t_str } = useLanguage();
  const toast = useToast();

  const boot = useCallback(async () => {
    setBooting(true);
    setServerError(null);
    try {
      await pingServer();
    } catch (err) {
      setServerError((err as Error).message);
      setBooting(false);
      return;
    }
    if (!hasJoinLink()) {
      const user = await restoreSession();
      if (user) setCurrentUser(user);
    }
    setBooting(false);
  }, []);

  useEffect(() => {
    boot();
  }, [boot]);

  useEffect(() => {
    onUnauthorized(() => {
      setCurrentUser(null);
      setAppMode('manager');
      toast.info(t_str('session_expired'));
    });
    return () => onUnauthorized(null);
  }, [toast, t_str]);

  const handleLogout = () => {
    logout();
    setCurrentUser(null);
    setAppMode('manager');
  };

  const switchToManager = async () => {
    setAppMode('manager');
    const user = await restoreSession();
    if (user) setCurrentUser(user);
  };

  if (booting) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 text-gray-400">
        <BrandMark className="size-14 animate-pulse text-2xl" />
        <div className="flex items-center gap-2 text-sm">
          <Spinner /> {t('app_loading')}
        </div>
      </div>
    );
  }

  if (serverError) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-4">
        <div className="max-w-md rounded-2xl bg-gray-900/80 p-8 text-center ring-1 ring-rose-500/30">
          <WarningIcon className="mx-auto size-10 text-rose-400" />
          <h1 className="mt-3 font-display text-2xl font-bold text-white">{t('app_error')}</h1>
          <p className="mt-2 text-rose-300">{serverError}</p>
          <p className="mt-3 text-sm text-gray-400">{t('app_error_description')}</p>
          <Button variant="primary" className="mt-6" onClick={boot}>
            {t('try_again')}
          </Button>
        </div>
      </div>
    );
  }

  if (currentUser) {
    if (currentUser.role === 'manager') return <ManagerView manager={currentUser} onLogout={handleLogout} />;
    return <Dashboard user={currentUser} onLogout={handleLogout} />;
  }

  return appMode === 'manager' ? (
    <LoginScreen onLogin={setCurrentUser} onJoinAsPlayer={() => setAppMode('player')} />
  ) : (
    <PlayerClient onSwitchToManager={switchToManager} />
  );
};

export default App;
