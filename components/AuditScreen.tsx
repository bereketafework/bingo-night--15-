import React, { useEffect, useState } from 'react';
import { GameAuditLog } from '../types';
import { getGameLogs } from '../services/api';
import { useLanguage } from '../contexts/LanguageContext';
import AuditTrailView from './AuditTrailView';
import { AuditLogIcon, BackArrowIcon } from './icons';
import { Button, EmptyState, Modal, Panel, Spinner } from './ui';

/** A manager's own game history (the server only returns their games). */
const AuditScreen: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { t, t_str } = useLanguage();
  const [logs, setLogs] = useState<GameAuditLog[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<GameAuditLog | null>(null);

  useEffect(() => {
    getGameLogs({ period: 'all' })
      .then(setLogs)
      .catch((err) => setError(err.message));
  }, []);

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white lg:text-4xl">{t('game_history')}</h1>
          <p className="mt-1 text-gray-400">{t('game_history_description')}</p>
        </div>
        <Button icon={<BackArrowIcon />} onClick={onBack}>
          {t('back_to_setup')}
        </Button>
      </div>

      <Panel className="overflow-hidden">
        {error ? (
          <EmptyState title={t('error_loading_history')} description={error} />
        ) : logs === null ? (
          <div className="flex justify-center py-16 text-gray-500">
            <Spinner className="size-6" />
          </div>
        ) : logs.length === 0 ? (
          <EmptyState icon={<AuditLogIcon />} title={t('no_game_history')} description={t('no_game_history_hint')} />
        ) : (
          <ul className="divide-y divide-white/5">
            {logs.map((log) => (
              <li key={log.gameId}>
                <button
                  type="button"
                  onClick={() => setSelected(log)}
                  className="grid w-full grid-cols-2 items-center gap-3 px-5 py-4 text-left transition-colors hover:bg-white/[0.03] md:grid-cols-[1.4fr_1fr_1fr_auto]"
                >
                  <div className="min-w-0">
                    <p className="text-xs text-gray-500">{new Date(log.startTime).toLocaleString()}</p>
                    <p className="truncate font-mono text-sm text-gray-300">{log.gameId}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-gray-500">{t('winner')}</p>
                    <p className="truncate font-semibold text-amber-300">{log.winner?.name ?? '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500">{t('cards_played')}</p>
                    <p className="font-semibold text-gray-200">{log.settings.numberOfPlayers}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-gray-500">{t('prize_won')}</p>
                    <p className="font-mono text-lg font-bold text-emerald-400">${log.settings.prize.toFixed(2)}</p>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t_str('audit_trail')} size="xl">
        <div className="p-4 pt-12 sm:p-6 sm:pt-12">{selected && <AuditTrailView auditLog={selected} />}</div>
      </Modal>
    </div>
  );
};

export default AuditScreen;
