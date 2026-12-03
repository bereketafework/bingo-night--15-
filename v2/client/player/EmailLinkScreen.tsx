import React, { useEffect, useRef, useState } from 'react';
import type { EmailLinkPurpose } from '../../shared/types';
import CenteredLayout from '../../../components/CenteredLayout';
import { CheckCircleIcon, EyeIcon, EyeSlashIcon, WarningIcon } from '../../../components/icons';
import { Button, IconButton, Spinner, TextField } from '../../../components/ui';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { CoinIcon } from '../components/Coin';
import { LockIcon } from './icons';

type State =
  | { phase: 'working' }
  | { phase: 'new_password'; token: string; name: string }
  | { phase: 'done'; purpose: EmailLinkPurpose; name: string }
  | { phase: 'failed'; message: string };

/** The form a password reset link opens: choose the new password, then the player is signed in. */
const NewPasswordForm: React.FC<{ token: string; name: string; onDone: (name: string) => void; onFailed: (message: string) => void }> = ({
  token,
  name,
  onDone,
  onFailed,
}) => {
  const { t, errorText } = useV2Text();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tooShort = password.length > 0 && password.length < 8;
  const mismatch = confirm.length > 0 && confirm !== password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || password.length < 8 || password !== confirm) return;
    setBusy(true);
    setError(null);
    try {
      const result = await playerApi.consumeEmailToken(token, password);
      if ('player' in result) onDone(result.player.name);
    } catch (err: any) {
      // An expired or used link cannot be retried; a weak password can.
      if (err?.code === 'LINK_EXPIRED' || err?.code === 'INVALID_LINK' || err?.code === 'ACCOUNT_SUSPENDED') onFailed(errorText(err));
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (
    <IconButton
      size="sm"
      variant="ghost"
      label={show ? t('player.auth.hide_password') : t('player.auth.show_password')}
      icon={show ? <EyeSlashIcon /> : <EyeIcon />}
      onClick={() => setShow(!show)}
    />
  );

  return (
    <form onSubmit={submit} className="space-y-4 animate-pop-in" noValidate>
      <div className="flex flex-col items-center gap-2 text-center">
        <LockIcon className="size-10 text-amber-300" />
        <h2 className="font-display text-xl font-bold text-white">{t('player.reset.new_title')}</h2>
        <p className="text-sm text-gray-400">{t('player.reset.new_body', { name })}</p>
      </div>
      {/* Lets password managers store the new password under the right account. */}
      <input type="text" name="username" autoComplete="username" value={name} readOnly hidden />
      <TextField
        label={t('player.reset.new_password')}
        type={show ? 'text' : 'password'}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
        hint={t('player.auth.password_hint')}
        error={tooShort ? t('player.auth.password_short') : undefined}
        trailing={toggle}
        autoFocus
        required
      />
      <TextField
        label={t('player.auth.confirm_password')}
        type={show ? 'text' : 'password'}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        autoComplete="new-password"
        error={mismatch ? t('player.auth.password_mismatch') : undefined}
        required
      />
      {error && (
        <div role="alert" className="flex gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/20">
          <WarningIcon className="size-5 shrink-0" />
          {error}
        </div>
      )}
      <p className="text-xs text-gray-500">{t('player.reset.signs_out_note')}</p>
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={password.length < 8 || password !== confirm}>
        {t('player.reset.save')}
      </Button>
    </form>
  );
};

/** Opens a link from an email: confirms the address, signs in, or resets the password. */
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
      .then((result) =>
        setState(
          'player' in result
            ? { phase: 'done', purpose: result.purpose, name: result.player.name }
            : { phase: 'new_password', token, name: result.name },
        ),
      )
      .catch((err) => setState({ phase: 'failed', message: errorText(err) }));
  }, [t, errorText]);

  const goHome = () => window.location.replace('/');

  const doneText = (purpose: EmailLinkPurpose, name: string) =>
    purpose === 'verify'
      ? { title: t('player.email_link.verified_title'), body: t('player.email_link.verified_body', { name }) }
      : purpose === 'reset'
        ? { title: t('player.reset.done_title'), body: t('player.reset.done_body', { name }) }
        : { title: t('player.email_link.signed_in_title'), body: t('player.email_link.signed_in_body', { name }) };

  return (
    <CenteredLayout title={t('app.name')}>
      {state.phase === 'working' && (
        <div className="flex flex-col items-center gap-3 py-8 text-gray-400" aria-live="polite">
          <Spinner className="size-7" />
          <p>{t('player.email_link.working')}</p>
        </div>
      )}
      {state.phase === 'new_password' && (
        <NewPasswordForm
          token={state.token}
          name={state.name}
          onDone={(name) => setState({ phase: 'done', purpose: 'reset', name })}
          onFailed={(message) => setState({ phase: 'failed', message })}
        />
      )}
      {state.phase === 'done' && (
        <div className="flex flex-col items-center gap-3 text-center animate-pop-in" aria-live="polite">
          <CheckCircleIcon className="size-12 text-emerald-400" />
          <h2 className="font-display text-xl font-bold text-white">{doneText(state.purpose, state.name).title}</h2>
          <p className="text-gray-400">{doneText(state.purpose, state.name).body}</p>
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
