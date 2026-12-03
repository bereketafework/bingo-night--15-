import React, { useState } from 'react';
import type { User } from '../../../types';
import { ApiError, login } from '../../../services/api';
import CenteredLayout from '../../../components/CenteredLayout';
import { EyeIcon, EyeSlashIcon, WarningIcon } from '../../../components/icons';
import { Button, IconButton, TextField } from '../../../components/ui';
import { useV2Text } from '../i18n';

/** Staff sign-in for the admin console (same accounts as the v1 dashboard). */
const AdminLogin: React.FC<{ onLogin: (user: User) => void }> = ({ onLogin }) => {
  const { t } = useV2Text();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password) return;
    setLoading(true);
    setError(null);
    try {
      onLogin(await login(name.trim(), password));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? t('admin.login.invalid') : (err as Error).message);
      setLoading(false);
    }
  };

  return (
    <CenteredLayout title={t('admin.console_title')} subtitle={t('admin.login.subtitle')}>
      <form onSubmit={submit} className="space-y-4">
        <TextField
          label={t('admin.login.username')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          autoComplete="username"
          autoFocus
          required
        />
        <TextField
          label={t('admin.login.password')}
          type={showPassword ? 'text' : 'password'}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
          autoComplete="current-password"
          required
          trailing={
            <IconButton
              size="sm"
              variant="ghost"
              label={showPassword ? t('admin.login.hide_password') : t('admin.login.show_password')}
              icon={showPassword ? <EyeSlashIcon /> : <EyeIcon />}
              onClick={() => setShowPassword(!showPassword)}
            />
          }
        />
        {error && (
          <div role="alert" className="flex gap-2 rounded-xl bg-rose-500/10 p-3 text-sm text-rose-300 ring-1 ring-rose-500/20">
            <WarningIcon className="size-5 shrink-0" />
            {error}
          </div>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={loading} disabled={!name.trim() || !password}>
          {t('admin.login.submit')}
        </Button>
        <p className="text-center text-sm">
          <a href="/" className="text-gray-400 underline-offset-4 hover:text-white hover:underline">
            {t('admin.login.back_to_game')}
          </a>
        </p>
      </form>
    </CenteredLayout>
  );
};

export default AdminLogin;
