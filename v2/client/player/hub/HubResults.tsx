import React, { useMemo } from 'react';
import type { HubDetail } from '../../../shared/types';
import { marksFromCalls } from '../../../../services/gameLogic';
import { BingoBall } from '../../../../components/NumberBoard';
import { PrizeIcon } from '../../../../components/icons';
import { Badge, Button, Panel, PanelHeader } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { Coin3D, CoinAmount } from '../../components/Coin';
import { InfoRow } from '../shared';
import { CardView, FairnessPanel, HubHeader } from './parts';

/** A finished game: who won, the payout breakdown, and the fairness proof. */
const HubResults: React.FC<{ hub: HubDetail }> = ({ hub }) => {
  const { t } = useV2Text();
  const { player, dismissHub } = useV2();
  const won = hub.me?.isWinner ?? false;
  const myMarks = useMemo(() => (hub.me ? marksFromCalls(hub.me.card, hub.called) : null), [hub.me, hub.called]);
  const winnerNames = hub.winners.map((w) => w.name).join(', ');

  const back = (
    <Button variant="primary" onClick={dismissHub}>
      {t('player.results.back')}
    </Button>
  );

  return (
    <div className="space-y-6">
      <HubHeader hub={hub} actions={back} />

      <Panel className={won ? 'p-6 ring-emerald-400/40' : 'p-6'}>
        <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
          {won ? (
            <Coin3D className="size-36 shrink-0" />
          ) : (
            hub.winningNumber && <BingoBall number={hub.winningNumber} className="size-24 shrink-0" />
          )}
          <div className="min-w-0" aria-live="polite">
            {won ? (
              <>
                <p className="font-display text-sm font-bold tracking-[0.25em] text-emerald-300 uppercase">BINGO!</p>
                <h2 className="mt-1 flex flex-wrap items-center justify-center gap-2 font-display text-3xl font-extrabold text-white sm:justify-start">
                  {t('player.results.you_won')} <CoinAmount value={hub.me?.payout ?? 0} className="text-emerald-300" />
                </h2>
                <p className="mt-1 text-gray-400">{t('player.results.added_to_winnings')}</p>
              </>
            ) : (
              <>
                <h2 className="font-display text-2xl font-extrabold text-white">{t('player.results.better_luck')}</h2>
                <p className="mt-1 text-gray-400">
                  {hub.winners.length === 1
                    ? t('player.results.winner_was', { name: winnerNames })
                    : t('player.results.winners_were', { names: winnerNames, count: hub.winners.length })}
                </p>
              </>
            )}
            {hub.winners.length > 1 && <p className="mt-2 text-sm text-amber-200">{t('player.results.split', { count: hub.winners.length })}</p>}
          </div>
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          <h2 className="font-display text-lg font-bold text-white">{t('player.results.winning_cards')}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {hub.winners.map((winner) => (
              <div key={winner.playerId} className="space-y-2">
                <CardView
                  name={winner.name}
                  card={winner.card}
                  marks={marksFromCalls(winner.card, hub.called)}
                  winningCells={winner.winningCells}
                  isWinner
                  tag={winner.playerId === player?.id ? <Badge tone="amber">{t('common.you')}</Badge> : undefined}
                />
                <p className="flex items-center justify-center gap-1.5 text-sm text-gray-300">
                  {t('player.results.paid')} <CoinAmount value={winner.payout} className="text-emerald-300" />
                </p>
              </div>
            ))}
            {!won && hub.me && myMarks && (
              <div className="space-y-2">
                <CardView name={player?.name ?? ''} card={hub.me.card} marks={myMarks} tag={<Badge tone="amber">{t('common.you')}</Badge>} />
              </div>
            )}
          </div>
        </div>

        <aside className="space-y-4">
          <Panel className="p-4 sm:p-5">
            <PanelHeader icon={<PrizeIcon />} title={t('player.results.breakdown')} />
            <dl className="mt-4 space-y-2.5">
              <InfoRow label={t('player.results.players')}>{hub.playerCount}</InfoRow>
              <InfoRow label={t('common.pot')}>
                <CoinAmount value={hub.pot} />
              </InfoRow>
              <InfoRow label={t('player.results.fee', { fee: hub.feePercent })}>
                <CoinAmount value={hub.fee} className="text-gray-300" />
              </InfoRow>
              <InfoRow label={t('player.hub.prize_each')}>
                <CoinAmount value={hub.prizeEach} className="text-emerald-300" />
              </InfoRow>
              <InfoRow label={t('player.results.numbers_called')}>{hub.called.length}</InfoRow>
              {hub.winningNumber && <InfoRow label={t('player.results.winning_number')}>{hub.winningNumber}</InfoRow>}
            </dl>
          </Panel>
          <FairnessPanel hub={hub} />
        </aside>
      </div>
    </div>
  );
};

export default HubResults;
