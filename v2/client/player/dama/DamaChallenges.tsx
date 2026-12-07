// Dama challenges sent to me, with Accept / Decline. Shown in the Dama lobby and
// in the invitations sheet, so it stays small (no board code).
import React from 'react';
import type { DamaMatchSummary } from '../../../shared/dama/match';
import { Button } from '../../../../components/ui';
import { damaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { useAction } from '../shared';
import { MiniCap } from './Cap';
import { RulesSummary, StakeTag, sideName } from './parts';

/** The side I get when I join a match. */
export const sideForJoiner = (match: DamaMatchSummary) => (match.light ? 'dark' : 'light');

const DamaChallenges: React.FC<{ onAccepted?: () => void }> = ({ onAccepted }) => {
  const { t, ago } = useV2Text();
  const { dama, wallet, setDamaMatch } = useV2();
  const { run, busy } = useAction();
  if (dama.challenges.length === 0) return null;

  const accept = (match: DamaMatchSummary) =>
    run(`accept:${match.id}`, async () => {
      setDamaMatch(await damaApi.join(match.id));
      onAccepted?.();
    });
  const decline = (match: DamaMatchSummary) => run(`decline:${match.id}`, () => damaApi.decline(match.id));

  return (
    <ul className="space-y-2">
      {dama.challenges.map((match) => {
        const mySide = sideForJoiner(match);
        const short = match.stake > 0 && (wallet?.spendable ?? 0) < match.stake;
        return (
          <li key={match.id} className="rounded-xl bg-amber-400/[0.06] p-3 ring-1 ring-amber-400/25">
            <div className="flex items-start gap-3">
              <MiniCap side={mySide} className="mt-0.5 size-8" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-white">
                  {t('dama.challenges.from', { name: match.owner.name })}
                  <StakeTag stake={match.stake} />
                </p>
                <p className="text-xs text-gray-400">
                  {t('dama.open.you_play', { side: sideName(t, mySide) })} · {ago(match.createdAt)}
                </p>
                <RulesSummary rules={match.rules} timeControl={match.timeControl} options={match.options} className="mt-2" />
                {short && <p className="mt-2 text-xs text-rose-300">{t('player.lobby.need_coins', { amount: match.stake })}</p>}
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => decline(match)} loading={busy === `decline:${match.id}`} disabled={busy !== null}>
                {t('dama.challenges.decline')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => accept(match)} loading={busy === `accept:${match.id}`} disabled={busy !== null || short}>
                {t('dama.challenges.accept')}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export default DamaChallenges;
