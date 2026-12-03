import React, { useEffect, useState } from 'react';
import { useToast } from '../../../components/Toast';
import { CheckCircleIcon, KeyIcon, LogoutIcon, UserCircleIcon } from '../../../components/icons';
import LanguageSwitcher from '../../../components/LanguageSwitcher';
import { Badge, Button, Panel, PanelHeader, TextField } from '../../../components/ui';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { useV2 } from '../realtime';
import { MailIcon } from './icons';
import { InfoRow, useAction } from './shared';

/** Account details, contact info (with email confirmation) and password. */
const Profile: React.FC<{ onLogout: () => void }> = ({ onLogout }) => {
  const { t, dateTime } = useV2Text();
  const { player, setPlayer, config } = useV2();
  const toast = useToast();
  const { run, busy } = useAction();

  const [email, setEmail] = useState(player?.email ?? '');
  const [phone, setPhone] = useState(player?.phone ?? '');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');

  // Keep the form in sync when the profile is pushed (e.g. email confirmed on another device).
  useEffect(() => {
    setEmail(player?.email ?? '');
    setPhone(player?.phone ?? '');
  }, [player?.email, player?.phone]);

  if (!player) return null;

  const contactChanged = email.trim() !== (player.email ?? '') || phone.trim() !== (player.phone ?? '');
  const nextError = next && next.length < 8 ? t('player.auth.password_short') : undefined;
  const confirmError = confirm && confirm !== next ? t('player.auth.password_mismatch') : undefined;

  const saveContact = (e: React.FormEvent) => {
    e.preventDefault();
    run('contact', async () => {
      const changes: { email?: string | null; phone?: string | null } = {};
      if (email.trim() !== (player.email ?? '')) changes.email = email.trim() || null;
      if (phone.trim() !== (player.phone ?? '')) changes.phone = phone.trim() || null;
      const result = await playerApi.updateContact(changes);
      setPlayer(result.player);
      toast.success(result.verificationSent ? t('player.profile.verification_sent', { email: result.player.email ?? '' }) : t('player.profile.saved'));
    });
  };

  const resend = () =>
    run('resend', async () => {
      await playerApi.resendVerification();
      toast.success(t('player.profile.verification_sent', { email: player.email ?? '' }));
    });

  const changePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (next.length < 8 || next !== confirm) return;
    run('password', async () => {
      await playerApi.changePassword(current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      toast.success(t('player.profile.password_changed'));
    });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{t('player.profile.title')}</h1>

      <Panel className="p-5 sm:p-6">
        <PanelHeader icon={<UserCircleIcon />} title={player.name} description={t('player.profile.member_since', { date: dateTime(player.createdAt) })} />
        <dl className="mt-5 space-y-3">
          <InfoRow label={t('common.status')}>
            <Badge tone={player.status === 'active' ? 'green' : 'red'}>{t(`player.profile.status_${player.status}`)}</Badge>
          </InfoRow>
          <InfoRow label={t('player.profile.language')}>
            <LanguageSwitcher className="ml-auto w-fit" />
          </InfoRow>
        </dl>
        {player.bonusPending && config && config.signupBonus > 0 && (
          <p className="mt-4 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100 ring-1 ring-amber-400/25">
            {t('player.profile.bonus_pending', { amount: config.signupBonus })}
          </p>
        )}
      </Panel>

      <Panel className="p-5 sm:p-6">
        <PanelHeader icon={<MailIcon />} title={t('player.profile.contact')} description={t('player.profile.contact_hint')} />
        <form onSubmit={saveContact} className="mt-5 space-y-4">
          <TextField
            label={t('player.auth.email')}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            hint={t('player.auth.email_hint')}
            trailing={
              player.email && email.trim() === player.email ? (
                player.emailVerified ? (
                  <span className="mr-2" role="img" aria-label={t('player.profile.verified')} title={t('player.profile.verified')}>
                    <CheckCircleIcon className="size-5 text-emerald-400" />
                  </span>
                ) : (
                  <span className="mr-2 text-xs font-semibold text-amber-300">{t('player.profile.unverified')}</span>
                )
              ) : undefined
            }
            inputClassName="pr-28"
          />
          {player.email && !player.emailVerified && email.trim() === player.email && (
            <div className="flex flex-col gap-2 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100 ring-1 ring-amber-400/25 sm:flex-row sm:items-center sm:justify-between">
              <span>{t('player.profile.confirm_prompt', { email: player.email })}</span>
              <Button size="sm" onClick={resend} loading={busy === 'resend'} disabled={busy !== null}>
                {t('player.profile.resend')}
              </Button>
            </div>
          )}
          <TextField
            label={t('player.auth.phone')}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+251911234567"
            hint={t('player.profile.phone_hint')}
          />
          <Button type="submit" variant="primary" loading={busy === 'contact'} disabled={!contactChanged || busy !== null}>
            {t('common.save')}
          </Button>
        </form>
      </Panel>

      <Panel className="p-5 sm:p-6">
        <PanelHeader icon={<KeyIcon />} title={t('player.profile.password')} description={t('player.profile.password_hint')} />
        <form onSubmit={changePassword} className="mt-5 space-y-4">
          <TextField
            label={t('player.profile.current_password')}
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
          <TextField
            label={t('player.profile.new_password')}
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={nextError}
            hint={t('player.auth.password_hint')}
            required
          />
          <TextField
            label={t('player.auth.confirm_password')}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={confirmError}
            required
          />
          <Button
            type="submit"
            variant="primary"
            loading={busy === 'password'}
            disabled={!current || next.length < 8 || next !== confirm || busy !== null}
          >
            {t('player.profile.change_password')}
          </Button>
        </form>
      </Panel>

      <Button variant="danger" icon={<LogoutIcon />} onClick={onLogout} className="w-full sm:w-auto">
        {t('player.shell.logout')}
      </Button>
    </div>
  );
};

export default Profile;
