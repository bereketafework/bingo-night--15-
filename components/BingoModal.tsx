import React, { useEffect, useState } from 'react';
import { GameAuditLog, Language, Player } from '../types';
import { getBingoLetter, speakText, cancelSpeech } from '../services/gameLogic';
import { useLanguage } from '../contexts/LanguageContext';
import BingoCard from './BingoCard';
import AuditTrailView from './AuditTrailView';
import { AuditLogIcon } from './icons';
import { Button, Modal } from './ui';

interface BingoModalProps {
  winner: Player;
  auditLog: GameAuditLog;
  prize: number;
  language: Language;
  isSelfWinner: boolean;
  primaryAction?: { label: string; onClick: () => void };
  secondaryAction?: { label: string; onClick: () => void };
  footerNote?: React.ReactNode;
  /** When set, the modal can be dismissed (Escape / backdrop / close button). */
  onClose?: () => void;
}

const BingoModal: React.FC<BingoModalProps> = ({
  winner,
  auditLog,
  prize,
  language,
  isSelfWinner,
  primaryAction,
  secondaryAction,
  footerNote,
  onClose,
}) => {
  const [showAudit, setShowAudit] = useState(false);
  const { t, t_str } = useLanguage();
  const prizeText = prize.toFixed(2);
  const winningNumber = auditLog.winner?.winningNumber;

  useEffect(() => {
    let message = isSelfWinner ? t_str('congratulations_you_won_speech') : t_str('player_got_bingo_speech', { name: winner.name });
    if (isSelfWinner && prize > 0) message += ` ${t_str('you_won_prize_speech', { prize: prizeText })}`;
    void speakText(message, language);
    return () => cancelSpeech();
  }, [winner.name, isSelfWinner, prize, prizeText, language, t_str]);

  return (
    <Modal open onClose={onClose ?? (() => {})} dismissible={!!onClose} title="BINGO!" size={showAudit ? 'xl' : 'lg'}>
      <div className="p-6 text-center sm:p-8">
        <p className="bg-linear-to-r from-amber-200 via-amber-400 to-orange-500 bg-clip-text font-display text-6xl font-black tracking-wider text-transparent sm:text-8xl animate-pop-in">
          BINGO!
        </p>
        <p className="mt-3 text-xl text-white sm:text-2xl">
          {isSelfWinner ? t('congratulations_you_won') : t('player_got_bingo', { name: <span className="font-bold text-amber-300">{winner.name}</span> })}
        </p>
        {prize > 0 && (
          <p className={isSelfWinner ? 'mt-2 text-3xl font-bold text-emerald-400 sm:text-4xl' : 'mt-1 text-gray-400'}>
            {isSelfWinner ? t('you_won_prize', { prize: prizeText }) : t('prize_amount', { prize: prizeText })}
          </p>
        )}

        <div className="mx-auto mt-6 w-full max-w-xs">
          <BingoCard player={{ ...winner, isHuman: false, disconnected: false }} />
        </div>
        {winningNumber && (
          <p className="mt-3 text-sm text-gray-400">
            {t('winning_number')}: <b className="font-mono text-gray-200">{getBingoLetter(winningNumber)} {winningNumber}</b> ·{' '}
            {t('numbers_called', { count: auditLog.calledNumbersSequence.length })}
          </p>
        )}

        {showAudit && (
          <div className="mt-6 text-left">
            <AuditTrailView auditLog={auditLog} />
          </div>
        )}

        {footerNote && <div className="mt-6 text-sm text-gray-400">{footerNote}</div>}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Button size="lg" className="flex-1" icon={<AuditLogIcon />} onClick={() => setShowAudit((v) => !v)}>
            {showAudit ? t('hide_audit_trail') : t('show_audit_trail')}
          </Button>
          {secondaryAction && (
            <Button size="lg" className="flex-1" onClick={secondaryAction.onClick}>
              {secondaryAction.label}
            </Button>
          )}
          {primaryAction && (
            <Button size="lg" variant="primary" className="flex-1" onClick={primaryAction.onClick} data-autofocus>
              {primaryAction.label}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default BingoModal;
