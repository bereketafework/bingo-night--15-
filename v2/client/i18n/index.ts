// Version 2 translations. Strings are split per area (common, player, admin);
// a missing Amharic string falls back to English, a missing key shows the key.
import { useCallback, useMemo } from 'react';
import { useLanguage } from '../../../contexts/LanguageContext';
import type { Language } from '../../../types';
import { V2ApiError } from '../api';
import { common } from './common';
import { player } from './player';
import { admin } from './admin';
import { dama } from './dama';
import { karta } from './karta';

export type Dictionary = Record<string, string>;
export interface DictionaryPair {
  en: Dictionary;
  am: Dictionary;
}

const merged: Record<Language, Dictionary> = {
  en: { ...common.en, ...player.en, ...admin.en, ...dama.en, ...karta.en },
  am: { ...common.am, ...player.am, ...admin.am, ...dama.am, ...karta.am },
};

const interpolate = (text: string, vars?: Record<string, string | number>) =>
  vars ? text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match)) : text;

export function translate(language: Language, key: string, vars?: Record<string, string | number>): string {
  const text = merged[language][key] ?? merged.en[key] ?? key;
  return interpolate(text, vars);
}

export const hasKey = (key: string) => key in merged.en;

/** Translator + formatters bound to the current language. */
export function useV2Text() {
  const { language } = useLanguage();
  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(language, key, vars), [language]);

  return useMemo(() => {
    const locale = language === 'am' ? 'am-ET' : 'en-US';
    const numberFormat = new Intl.NumberFormat(locale);
    const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    return {
      t,
      language,
      /** 1234 -> "1,234". */
      coins: (value: number) => numberFormat.format(value),
      /** +250 / -100, for movements. */
      signedCoins: (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${numberFormat.format(Math.abs(value))}`,
      dateTime: (iso: string | null | undefined) => (iso ? dateTime.format(new Date(iso)) : '—'),
      /** "3 minutes ago" / "in 5 minutes". */
      ago: (iso: string | null | undefined) => {
        if (!iso) return '—';
        const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
        const abs = Math.abs(seconds);
        if (abs < 60) return relative.format(seconds, 'second');
        if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute');
        if (abs < 86400) return relative.format(Math.round(seconds / 3600), 'hour');
        return relative.format(Math.round(seconds / 86400), 'day');
      },
      /** Server errors: a translated message for known codes, else the server's English text. */
      errorText: (err: unknown) => {
        if (err instanceof V2ApiError && err.code && hasKey(`error.${err.code}`)) {
          return translate(language, `error.${err.code}`, (err.details && typeof err.details === 'object' ? err.details : undefined) as any);
        }
        return err instanceof Error ? err.message : String(err);
      },
    };
  }, [language, t]);
}

export type V2Text = ReturnType<typeof useV2Text>;
