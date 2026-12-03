import React, { useCallback, useEffect, useState } from 'react';
import type { PublicEconomyConfig } from '../../shared/config';
import type { AuthResponse } from '../../shared/types';
import CenteredLayout, { OrDivider } from '../../../components/CenteredLayout';
import { EyeIcon, EyeSlashIcon, WarningIcon } from '../../../components/icons';
import { Button, IconButton, SegmentedControl, TextField } from '../../../components/ui';
import { CoinLoader } from '../components/CoinSpinner';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { Coin3D, CoinAmount, CoinIcon } from '../components/Coin';
import { MailIcon } from './icons';

type Mode = 'signin' | 'register' | 'reset';

const ErrorLine: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <div role="alert" className="flex gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/20">
      <WarningIcon className="size-5 shrink-0" />
      {message}
    </div>
  ) : null;

const PasswordField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  hint?: string;
  error?: string;
}> = ({ label, value, onChange, autoComplete, hint, error }) => {
  const [show, setShow] = useState(false);
  const { t } = useV2Text();
  return (
    <TextField
      label={label}
      type={show ? 'text' : 'password'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete={autoComplete}
      hint={hint}
      error={error}
      required
      trailing={
        <IconButton
          size="sm"
          variant="ghost"
          label={show ? t('player.auth.hide_password') : t('player.auth.show_password')}
          icon={show ? <EyeSlashIcon /> : <EyeIcon />}
          onClick={() => setShow(!show)}
        />
      }
    />
  );
};

/** Shown right after registration: the welcome bonus, with the 3D coin. */
const Welcome: React.FC<{ result: AuthResponse; bonus: number; email: string; onContinue: () => void }> = ({ result, bonus, email, onContinue }) => {
  const { t } = useV2Text();
  return (
    <div className="flex flex-col items-center text-center animate-pop-in">
      <Coin3D className="size-44" />
      <h2 className="mt-2 font-display text-2xl font-extrabold text-white">{t('player.welcome.title', { name: result.player.name })}</h2>
      {bonus > 0 &&
        (result.player.bonusPending ? (
          <p className="mt-2 text-gray-300">{t('player.welcome.bonus_pending', { amount: bonus })}</p>
        ) : (
          <p className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-gray-300">
            {t('player.welcome.bonus_received')} <CoinAmount value={bonus} className="text-lg text-amber-300" />
          </p>
        ))}
      {result.verificationSent && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-sky-400/10 p-3 text-left text-sm text-sky-200 ring-1 ring-sky-400/20">
          <MailIcon className="mt-0.5 size-5 shrink-0" />
          {t('player.welcome.check_email', { email })}
        </p>
      )}
      <p className="mt-4 text-sm text-gray-400">{t('player.welcome.bonus_note')}</p>
      <Button variant="primary" size="lg" className="mt-6 w-full" onClick={onContinue} data-autofocus>
        {t('player.welcome.start')}
      </Button>
    </div>
  );
};

const AuthScreen: React.FC<{ onSignedIn: () => void }> = ({ onSignedIn }) => {
  const { t, errorText } = useV2Text();
  const [mode, setMode] = useState<Mode>('signin');
  const [config, setConfig] = useState<PublicEconomyConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After a reset request: the masked address the link went to (null when the player typed the email).
  const [resetSent, setResetSent] = useState<{ sentTo: string | null } | null>(null);
  const [registered, setRegistered] = useState<AuthResponse | null>(null);

  const loadConfig = useCallback(() => {
    setConfigError(null);
    playerApi
      .publicConfig()
      .then(setConfig)
      .catch((err) => setConfigError(errorText(err)));
  }, [errorText]);

  useEffect(loadConfig, [loadConfig]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setResetSent(null);
  };

  const passwordError = mode === 'register' && password && password.length < 8 ? t('player.auth.password_short') : undefined;
  const confirmError = mode === 'register' && confirm && confirm !== password ? t('player.auth.password_mismatch') : undefined;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      if (mode === 'signin') {
        await playerApi.login(identifier.trim(), password);
        onSignedIn();
      } else if (mode === 'register') {
        if (password.length < 8 || password !== confirm) {
          setBusy(false);
          return;
        }
        const result = await playerApi.register({
          name: name.trim(),
          password,
          email: email.trim() || undefined,
          phone: phone.trim() || undefined,
        });
        setRegistered(result);
      } else {
        setResetSent(await playerApi.requestPasswordReset(identifier.trim()));
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (registered) {
    return (
      <CenteredLayout title={t('app.name')}>
        <Welcome result={registered} bonus={config?.signupBonus ?? 0} email={email.trim()} onContinue={onSignedIn} />
      </CenteredLayout>
    );
  }

  const bonus = config?.signupBonus ?? 0;
  const registrationClosed = config ? !config.registrationOpen : false;

  return (
    <CenteredLayout title={t('player.auth.title')} subtitle={t('player.auth.subtitle')}>
      {configError ? (
        <div className="space-y-4 text-center">
          <ErrorLine message={configError} />
          <Button onClick={loadConfig}>{t('common.retry')}</Button>
        </div>
      ) : !config ? (
        <CoinLoader className="py-10" />
      ) : (
        <>
          {mode !== 'reset' && (
            <SegmentedControl
              label={t('player.auth.mode')}
              value={mode}
              onChange={switchMode}
              options={[
                { value: 'signin', label: t('player.auth.sign_in') },
                { value: 'register', label: t('player.auth.register') },
              ]}
              className="mb-5"
            />
          )}

          {mode === 'register' && bonus > 0 && !registrationClosed && (
            <div className="mb-5 flex items-center gap-3 rounded-xl bg-amber-400/10 p-3 ring-1 ring-amber-400/25">
              <CoinIcon className="size-10" />
              <p className="text-sm text-amber-100">
                {config.signupBonusRequiresVerifiedEmail
                  ? t('player.auth.bonus_after_verify', { amount: bonus })
                  : t('player.auth.bonus_on_signup', { amount: bonus })}
              </p>
            </div>
          )}

          {mode === 'register' && registrationClosed ? (
            <ErrorLine message={t('error.REGISTRATION_CLOSED')} />
          ) : mode === 'reset' && resetSent ? (
            <div className="space-y-5 text-center" aria-live="polite">
              <MailIcon className="mx-auto size-10 text-sky-300" />
              <p className="text-gray-300">
                {resetSent.sentTo
                  ? t('player.reset.sent_to', { email: resetSent.sentTo })
                  : t('player.reset.sent_if_exists', { email: identifier.trim() })}
              </p>
              <Button className="w-full" onClick={() => switchMode('signin')}>
                {t('player.auth.back_to_sign_in')}
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4" noValidate>
              {mode === 'signin' && (
                <>
                  <TextField
                    label={t('player.auth.identifier')}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    required
                  />
                  <PasswordField label={t('player.auth.password')} value={password} onChange={setPassword} autoComplete="current-password" />
                </>
              )}

              {mode === 'register' && (
                <>
                  <TextField
                    label={t('player.auth.name')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="nickname"
                    hint={t('player.auth.name_hint')}
                    maxLength={24}
                    autoFocus
                    required
                  />
                  <PasswordField
                    label={t('player.auth.password')}
                    value={password}
                    onChange={setPassword}
                    autoComplete="new-password"
                    hint={t('player.auth.password_hint')}
                    error={passwordError}
                  />
                  <PasswordField
                    label={t('player.auth.confirm_password')}
                    value={confirm}
                    onChange={setConfirm}
                    autoComplete="new-password"
                    error={confirmError}
                  />
                  <TextField
                    label={
                      <>
                        {t('player.auth.email')} <span className="text-gray-500">({t('common.optional')})</span>
                      </>
                    }
                    type="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    hint={t('player.auth.email_hint')}
                  />
                  <TextField
                    label={
                      <>
                        {t('player.auth.phone')} <span className="text-gray-500">({t('common.optional')})</span>
                      </>
                    }
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    autoComplete="tel"
                    placeholder="+251911234567"
                  />
                </>
              )}

              {mode === 'reset' && (
                <>
                  <h2 className="font-display text-lg font-bold text-white">{t('player.reset.title')}</h2>
                  <p className="text-sm text-gray-400">{t('player.reset.intro')}</p>
                  <TextField
                    label={t('player.auth.identifier')}
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    required
                  />
                </>
              )}

              <ErrorLine message={error} />

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                loading={busy}
                disabled={
                  mode === 'signin'
                    ? !identifier.trim() || !password
                    : mode === 'register'
                      ? !name.trim() || password.length < 8 || password !== confirm
                      : !identifier.trim()
                }
              >
                {mode === 'signin' ? t('player.auth.sign_in') : mode === 'register' ? t('player.auth.create_account') : t('player.reset.send')}
              </Button>

              {mode === 'signin' && (
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="mx-auto block text-sm font-medium text-amber-300 hover:text-amber-200"
                >
                  {t('player.auth.forgot')}
                </button>
              )}
              {mode === 'reset' && (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="mx-auto block text-sm font-medium text-gray-400 hover:text-gray-200"
                >
                  {t('player.auth.back_to_sign_in')}
                </button>
              )}
            </form>
          )}

          <OrDivider />
          <a href="/admin" className="block text-center text-sm font-medium text-gray-400 hover:text-gray-200">
            {t('player.auth.staff_link')}
          </a>
        </>
      )}
    </CenteredLayout>
  );
};

export default AuthScreen;
