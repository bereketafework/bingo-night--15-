import React from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import LanguageSwitcher from './LanguageSwitcher';
import { BrandMark } from './TopBar';

/** Full-height centred card used by the sign-in and join screens. */
const CenteredLayout: React.FC<{ title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  subtitle,
  children,
}) => {
  const { t } = useLanguage();
  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center px-4 py-16">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(rgb(255_255_255/0.07)_1px,transparent_1px)] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_45%,#000_40%,transparent_100%)] [background-size:20px_20px]"
      />
      <div className="absolute top-4 right-4">
        <LanguageSwitcher />
      </div>
      <div className="w-full max-w-md animate-fade-in-up">
        <div className="mb-6 flex flex-col items-center text-center">
          <BrandMark className="size-14 text-2xl" />
          <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">{title}</h1>
          {subtitle && <p className="mt-2 text-gray-400">{subtitle}</p>}
        </div>
        <div className="rounded-2xl bg-gray-900/80 p-6 shadow-2xl shadow-black/40 ring-1 ring-white/10 backdrop-blur sm:p-8">{children}</div>
      </div>
      <footer className="absolute bottom-4 text-center text-sm text-gray-600">{t('developed_by')}</footer>
    </div>
  );
};

export const OrDivider: React.FC = () => {
  const { t } = useLanguage();
  return (
    <div className="my-5 flex items-center gap-3 text-xs font-medium tracking-wider text-gray-500 uppercase">
      <div className="h-px flex-1 bg-white/10" />
      {t('or')}
      <div className="h-px flex-1 bg-white/10" />
    </div>
  );
};

export default CenteredLayout;
