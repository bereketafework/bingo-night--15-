import React from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { Language } from '../types';
import { cx } from './ui';

const OPTIONS: { value: Language; label: string; name: string }[] = [
  { value: 'en', label: 'EN', name: 'English' },
  { value: 'am', label: 'አማ', name: 'አማርኛ' },
];

const LanguageSwitcher: React.FC<{ className?: string }> = ({ className }) => {
  const { language, setLanguage } = useLanguage();

  return (
    <div role="radiogroup" aria-label="Language" className={cx('flex rounded-lg bg-black/30 p-0.5 ring-1 ring-white/10 ring-inset', className)}>
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={language === option.value}
          aria-label={option.name}
          title={option.name}
          onClick={() => setLanguage(option.value)}
          className={cx(
            'h-7 min-w-9 rounded-md px-2 text-[13px] font-semibold transition-colors',
            language === option.value ? 'bg-white/15 text-white' : 'text-gray-400 hover:text-gray-200',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
};

export default LanguageSwitcher;
