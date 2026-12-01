import React from 'react';
import { GameAuditLog, Player, WinningPattern } from '../types';
import { PATTERN_TEXT } from '../constants';
import { areCardsIdentical, getBingoLetter } from '../services/gameLogic';
import { useLanguage } from '../contexts/LanguageContext';
import BingoCard from './BingoCard';
import { cx } from './ui';

const AuditTrailView: React.FC<{ auditLog: GameAuditLog }> = ({ auditLog }) => {
  const { t } = useLanguage();
  const winner = auditLog.winner;
  const patternKey = PATTERN_TEXT[auditLog.settings.pattern as WinningPattern];

  const facts: [React.ReactNode, React.ReactNode][] = [
    [t('game_id'), <span className="font-mono">{auditLog.gameId}</span>],
    [t('start_time'), new Date(auditLog.startTime).toLocaleString()],
    [t('manager'), auditLog.managerName],
    [t('pattern'), patternKey ? t(patternKey.name) : auditLog.settings.pattern],
    [t('cards_played'), auditLog.settings.numberOfPlayers],
    [t('stake_per_card'), `$${auditLog.settings.stake.toFixed(2)}`],
    [t('possible_prize'), `$${auditLog.settings.prize.toFixed(2)}`],
    [t('winner'), winner?.name ?? '—'],
  ];

  return (
    <div className="max-h-[70vh] space-y-6 overflow-y-auto rounded-xl bg-black/30 p-4 ring-1 ring-white/10 sm:p-5">
      <div>
        <h3 className="font-display text-lg font-bold text-amber-300">{t('audit_trail')}</h3>
        <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {facts.map(([label, value], i) => (
            <div key={i} className="min-w-0">
              <dt className="text-xs text-gray-500">{label}</dt>
              <dd className="truncate text-gray-200">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div>
        <h4 className="mb-2 text-sm font-semibold text-gray-300">
          {t('called_sequence')} <span className="text-gray-500">({auditLog.calledNumbersSequence.length})</span>
        </h4>
        <ol className="flex flex-wrap gap-1.5">
          {auditLog.calledNumbersSequence.map((num, index) => (
            <li
              key={`${num}-${index}`}
              title={`#${index + 1}`}
              className={cx(
                'flex h-8 min-w-11 items-center justify-center rounded-full px-2 font-mono text-xs font-bold',
                winner?.winningNumber === num ? 'bg-emerald-500 text-white ring-2 ring-white/70' : 'bg-white/[0.06] text-gray-300',
              )}
            >
              <span className="mr-0.5 font-display text-[10px] opacity-60">{getBingoLetter(num)}</span>
              {num}
            </li>
          ))}
        </ol>
      </div>

      <div>
        <h4 className="mb-3 text-sm font-semibold text-gray-300">{t('player_cards')}</h4>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {auditLog.players.map((audited, index) => {
            const isWinner = !!winner && areCardsIdentical(winner.winningCard, audited.card);
            const player: Player = {
              id: `audit-${index}`,
              name: audited.name,
              card: audited.card,
              markedCells: audited.finalMarkedCells,
              winningCells: isWinner ? winner!.winningCells : [],
              isHuman: false,
              isWinner,
              isVisible: true,
            };
            return <BingoCard key={player.id} player={player} />;
          })}
        </div>
      </div>
    </div>
  );
};

export default AuditTrailView;
