import React from 'react';
import { User } from '../types';
import { useLanguage } from '../contexts/LanguageContext';
import LanguageSwitcher from './LanguageSwitcher';
import { LogoutIcon } from './icons';
import { Badge, Button, cx } from './ui';

export const BrandMark: React.FC<{ className?: string }> = ({ className }) => (
  <div
    className={cx(
      'grid size-9 shrink-0 place-items-center rounded-full bg-linear-to-br from-amber-300 to-amber-500 font-display text-lg font-black text-gray-950 shadow-lg shadow-amber-500/30 ring-2 ring-amber-200/40',
      className,
    )}
    aria-hidden="true"
  >
    {/* A crescent moon: Night Games. */}
    <svg viewBox="0 0 24 24" fill="currentColor" className="size-[58%]">
      <path d="M9.528 1.718a.75.75 0 0 1 .162.819A8.97 8.97 0 0 0 9 6a9 9 0 0 0 9 9 8.97 8.97 0 0 0 3.463-.69.75.75 0 0 1 .981.98 10.503 10.503 0 0 1-9.694 6.46c-5.799 0-10.5-4.7-10.5-10.5 0-4.368 2.667-8.112 6.46-9.694a.75.75 0 0 1 .818.162Z" />
    </svg>
  </div>
);

const ROLE_TONES = { super_admin: 'violet', admin: 'blue', manager: 'amber' } as const;

/** Sticky header shared by every signed-in screen. */
const TopBar: React.FC<{
  user?: User;
  onLogout?: () => void;
  actions?: React.ReactNode;
  className?: string;
}> = ({ user, onLogout, actions, className }) => {
  const { t, t_str } = useLanguage();
  const roleLabel = user
    ? t_str(user.role === 'super_admin' ? 'role_super_admin' : user.role === 'admin' ? 'role_admin' : 'role_manager')
    : '';

  return (
    <header className={cx('sticky top-0 z-30 border-b border-white/5 bg-gray-950/80 backdrop-blur-lg', className)}>
      <div className="mx-auto flex h-16 max-w-[110rem] items-center gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark />
          <span className="hidden truncate font-display text-lg font-extrabold tracking-tight text-white sm:block">
            {t('app_title')}
          </span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {actions}
          <LanguageSwitcher />
          {user && (
            <div className="hidden items-center gap-2 rounded-lg bg-white/5 py-1 pr-1.5 pl-3 ring-1 ring-white/10 md:flex">
              <span className="max-w-36 truncate text-sm font-semibold text-gray-200">{user.name}</span>
              <Badge tone={ROLE_TONES[user.role]}>{roleLabel}</Badge>
            </div>
          )}
          {onLogout && (
            <Button size="sm" variant="ghost" icon={<LogoutIcon />} onClick={onLogout} aria-label={t_str('logout')}>
              <span className="hidden sm:inline">{t('logout')}</span>
            </Button>
          )}
        </div>
      </div>
    </header>
  );
};

export default TopBar;
