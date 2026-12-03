import React, { useCallback, useEffect, useState } from 'react';
import { useToast } from '../../../components/Toast';
import { clearPlayerToken, loadPlayerToken, onPlayerUnauthorized, playerApi } from '../api';
import { useV2Text } from '../i18n';
import { type SessionEndReason, V2RealtimeProvider } from '../realtime';
import AuthScreen from './AuthScreen';
import PlayerShell from './PlayerShell';

/** Version 2 player app: sign in / register, then the live lobby, hubs and wallet. */
const PlayerApp: React.FC = () => {
  const [token, setToken] = useState<string | null>(loadPlayerToken);
  const toast = useToast();
  const { t } = useV2Text();

  useEffect(() => {
    onPlayerUnauthorized(() => {
      setToken(null);
      toast.info(t('player.session.revoked'));
    });
    return () => onPlayerUnauthorized(null);
  }, [toast, t]);

  const handleSessionEnded = useCallback(
    (reason: SessionEndReason) => {
      if (reason === 'version_switched') {
        // The server switched back to v1: reload so the right version loads. The session stays valid.
        window.location.reload();
        return;
      }
      clearPlayerToken();
      setToken(null);
      if (reason === 'suspended') toast.error(t('player.session.suspended'));
      else toast.info(t(`player.session.${reason}`));
    },
    [toast, t],
  );

  const logout = useCallback(async () => {
    await playerApi.logout().catch(() => {});
    setToken(null);
  }, []);

  if (!token) return <AuthScreen onSignedIn={() => setToken(loadPlayerToken())} />;

  return (
    <V2RealtimeProvider key={token} token={token} onSessionEnded={handleSessionEnded}>
      <PlayerShell onLogout={logout} />
    </V2RealtimeProvider>
  );
};

export default PlayerApp;
