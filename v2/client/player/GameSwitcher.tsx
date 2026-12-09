// Picks which game the Play tab shows: Bingo, Dama or Karta.
import React from 'react';
import { cx } from '../../../components/ui';
import { useV2Text } from '../i18n';
import { MiniCap } from './dama/Cap';
import { KartaGlyph } from './karta/parts';

export type GameKind = 'bingo' | 'dama' | 'karta';

const BingoBall: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <defs>
      <radialGradient id="game-switch-ball" cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#fde68a" />
        <stop offset="1" stopColor="#d97706" />
      </radialGradient>
    </defs>
    <circle cx="12" cy="12" r="10" fill="url(#game-switch-ball)" />
    <circle cx="12" cy="12" r="5.6" fill="#fff" />
    <text x="12" y="14.6" textAnchor="middle" fontSize="7" fontWeight="800" fill="#111827" fontFamily="system-ui, sans-serif">
      B
    </text>
  </svg>
);

const GameSwitcher: React.FC<{
  value: GameKind;
  onChange: (game: GameKind) => void;
  /** Something waits in another game (a live hub, a Dama challenge or match, a Karta table or invitation). */
  alerts?: Partial<Record<GameKind, boolean>>;
  className?: string;
}> = ({ value, onChange, alerts, className }) => {
  const { t } = useV2Text();
  const games: { id: GameKind; icon: React.ReactNode; label: string; hint: string }[] = [
    { id: 'bingo', icon: <BingoBall className="size-5" />, label: t('game.bingo'), hint: t('game.bingo_hint') },
    { id: 'dama', icon: <MiniCap side="dark" king className="size-5" />, label: t('game.dama'), hint: t('game.dama_hint') },
    { id: 'karta', icon: <KartaGlyph className="size-5" />, label: t('game.karta'), hint: t('game.karta_hint') },
  ];
  return (
    <div role="radiogroup" aria-label={t('game.switcher')} className={cx('flex items-center gap-0.5 rounded-xl bg-black/40 p-1 ring-1 ring-white/10', className)}>
      {games.map((game) => {
        const active = value === game.id;
        return (
          <button
            key={game.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={`${game.label}: ${game.hint}`}
            onClick={() => onChange(game.id)}
            className={cx(
              'relative flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold transition-colors sm:px-2.5',
              active ? 'bg-white/10 text-white shadow-sm ring-1 ring-white/10' : 'text-gray-400 hover:bg-white/5 hover:text-gray-200',
            )}
          >
            {game.icon}
            <span className="hidden min-[440px]:inline">{game.label}</span>
            {alerts?.[game.id] && !active && (
              <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-rose-500 ring-2 ring-gray-950" aria-hidden="true" />
            )}
          </button>
        );
      })}
    </div>
  );
};

export default GameSwitcher;
