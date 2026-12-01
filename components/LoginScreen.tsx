import React, { useState } from 'react';
import { User } from '../types';
import { ApiError, login } from '../services/api';
import { useLanguage } from '../contexts/LanguageContext';
import CenteredLayout, { OrDivider } from './CenteredLayout';
import { EyeIcon, EyeSlashIcon, UsersIcon, WarningIcon } from './icons';
import { Button, IconButton, TextField } from './ui';

interface LoginScreenProps {
  onLogin: (user: User) => void;
  onJoinAsPlayer: () => void;
}

const LoginScreen: React.FC<LoginScreenProps> = ({ onLogin, onJoinAsPlayer }) => {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { t, t_str } = useLanguage();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password) return;
    setLoading(true);
    setError(null);
    try {
      onLogin(await login(name.trim(), password));
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? t_str('login_error_invalid_credentials') : (err as Error).message);
      setLoading(false);
    }
  };

  return (
    <CenteredLayout title={t('welcome_to_bingo_night')} subtitle={t('login_prompt')}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <TextField
          label={t('username')}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder={t_str('login_manager_username_placeholder')}
          autoComplete="username"
          autoFocus
          required
        />
        <TextField
          label={t('login_password_placeholder')}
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
              label={showPassword ? t_str('hide_password') : t_str('show_password')}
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
          {t('sign_in')}
        </Button>
      </form>
      <OrDivider />
      <Button variant="secondary" size="lg" className="w-full" icon={<UsersIcon />} onClick={onJoinAsPlayer}>
        {t('join_a_game')}
      </Button>
    </CenteredLayout>
  );
};

export default LoginScreen;
