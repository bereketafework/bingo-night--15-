import React, { useEffect, useRef } from 'react';
import { GameSettings, Player } from '../types';
import { PATTERN_TEXT } from '../constants';
import { useLanguage } from '../contexts/LanguageContext';
import { BingoBall, NumberBoard, RecentCalls } from './NumberBoard';
import WinningPatternVisualizer from './WinningPatternVisualizer';
import { BrandMark } from './TopBar';
import { CollapseIcon } from './icons';
import { Button } from './ui';

/** Full-screen view for a venue TV/projector: big current ball plus the whole board. */
const DisplayBoard: React.FC<{
  open: boolean;
  onClose: () => void;
  gameId: string | null;
  settings: GameSettings;
  calledNumbers: number[];
  currentNumber: number | null;
  winner: Player | null;
}> = ({ open, onClose, gameId, settings, calledNumbers, currentNumber, winner }) => {
  const { t } = useLanguage();
  const rootRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    rootRef.current?.requestFullscreen?.().catch(() => {
      // Fullscreen can be refused (iframes, some mobile browsers): the overlay still fills the window.
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [open]);

  if (!open) return null;

  return (
    <div ref={rootRef} className="fixed inset-0 z-40 flex flex-col gap-[2vh] overflow-hidden bg-gray-950 p-[2.5vh] animate-fade-in">
      <div className="flex items-center gap-4">
        <BrandMark className="size-[6vh] text-[3vh]" />
        <span className="font-display text-[3.5vh] font-extrabold text-white">{t('app_title')}</span>
        <div className="ml-auto flex items-center gap-[2vw] text-[2.4vh] text-gray-300">
          <span className="flex items-center gap-2">
            <WinningPatternVisualizer pattern={settings.pattern} size="small" />
            {t(PATTERN_TEXT[settings.pattern].name)}
          </span>
          <span>
            {t('possible_prize')}: <b className="font-mono text-emerald-400">${settings.prize.toFixed(2)}</b>
          </span>
          {gameId && (
            <span>
              {t('game_id')}: <b className="font-mono tracking-widest text-amber-300">{gameId}</b>
            </span>
          )}
          <Button variant="ghost" icon={<CollapseIcon />} onClick={onClose}>
            {t('exit_display')}
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,5fr)] items-center gap-[3vw]">
        <div className="flex h-full min-h-0 flex-col items-center justify-center gap-[3vh]">
          {winner ? (
            <div className="text-center animate-pop-in">
              <p className="bg-linear-to-r from-amber-200 via-amber-400 to-orange-500 bg-clip-text font-display text-[14vh] leading-none font-black tracking-wider text-transparent">
                BINGO!
              </p>
              <p className="mt-[2vh] text-[5vh] font-bold text-white">{winner.name}</p>
            </div>
          ) : (
            <>
              <BingoBall number={currentNumber} className="w-[min(100%,52vh)]" />
              <p className="text-[2.6vh] text-gray-400">{t('numbers_called', { count: calledNumbers.length })}</p>
            </>
          )}
          <RecentCalls called={calledNumbers} count={6} className="justify-center [&_li]:h-[5.5vh] [&_li]:min-w-[8vh] [&_li]:text-[2.6vh]" />
        </div>
        <NumberBoard called={calledNumbers} current={currentNumber} />
      </div>
    </div>
  );
};

export default DisplayBoard;
