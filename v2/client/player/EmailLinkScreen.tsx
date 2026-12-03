import React, { useEffect, useRef, useState } from 'react';
import CenteredLayout from '../../../components/CenteredLayout';
import { CheckCircleIcon, WarningIcon } from '../../../components/icons';
import { Button, Spinner } from '../../../components/ui';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { CoinIcon } from '../components/Coin';

type State =
  | { phase: 'working' }
  | { phase: 'done'; purpose: 'verify' | 'login'; name: string }
  | { phase: 'failed'; message: string };

/** Opens a magic link from an email: confirms the address (and signs in) or signs in. */
const EmailLinkScreen: React.FC = () => {
  const { t, errorText } = useV2Text();
  const [state, setState] = useState<State>({ phase: 'working' });
  // The link works once: StrictMode runs effects twice in development, so guard it.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(window.location.search).get('token') ?? '';
    // Drop the token from the address bar and history; it is single-use anyway.
    window.history.replaceState(null, '', '/auth/email');
    if (!token) {
      setState({ phase: 'failed', message: t('player.email_link.missing') });
      return;
    }
    playerApi
      .consumeEmailToken(token)
      .then((result) => setState({ phase: 'done', purpose: result.purpose, name: result.player.name }))
      .catch((err) => setState({ phase: 'failed', message: errorText(err) }));
  }, [t, errorText]);

  const goHome = () => window.location.replace('/');

  return (
    <CenteredLayout title={t('app.name')}>
      {state.phase === 'working' && (
        <div className="flex flex-col items-center gap-3 py-8 text-gray-400" aria-live="polite">
          <Spinner className="size-7" />
          <p>{t('player.email_link.working')}</p>
        </div>
      )}
      {state.phase === 'done' && (
        <div className="flex flex-col items-center gap-3 text-center animate-pop-in" aria-live="polite">
          <CheckCircleIcon className="size-12 text-emerald-400" />
          <h2 className="font-display text-xl font-bold text-white">
            {state.purpose === 'verify' ? t('player.email_link.verified_title') : t('player.email_link.signed_in_title')}
          </h2>
          <p className="text-gray-400">
            {state.purpose === 'verify'
              ? t('player.email_link.verified_body', { name: state.name })
              : t('player.email_link.signed_in_body', { name: state.name })}
          </p>
          <Button variant="primary" size="lg" className="mt-3 w-full" icon={<CoinIcon />} onClick={goHome} data-autofocus>
            {t('player.email_link.continue')}
          </Button>
        </div>
      )}
      {state.phase === 'failed' && (
        <div className="flex flex-col items-center gap-3 text-center" role="alert">
          <WarningIcon className="size-12 text-rose-400" />
          <h2 className="font-display text-xl font-bold text-white">{t('player.email_link.failed_title')}</h2>
          <p className="text-rose-200">{state.message}</p>
          <Button className="mt-3 w-full" onClick={goHome}>
            {t('player.email_link.go_home')}
          </Button>
        </div>
      )}
    </CenteredLayout>
  );
};

export default EmailLinkScreen;
