// Invitations to Karta tables, with Join / Decline. Shown in the Karta lobby and in
// the invitations sheet, so it stays small (no table code).
import React from 'react';
import type { KartaTableSummary } from '../../../shared/karta/table';
import { Button } from '../../../../components/ui';
import { kartaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { useAction } from '../shared';
import { KartaGlyph, RulesSummary, StakeTag } from './parts';

const KartaInvites: React.FC<{ onJoined?: () => void }> = ({ onJoined }) => {
  const { t, ago } = useV2Text();
  const { karta, wallet, setKartaTable } = useV2();
  const { run, busy } = useAction();
  if (karta.invites.length === 0) return null;

  const join = (table: KartaTableSummary) =>
    run(`join:${table.id}`, async () => {
      setKartaTable(await kartaApi.join(table.id));
      onJoined?.();
    });
  const decline = (table: KartaTableSummary) => run(`decline:${table.id}`, () => kartaApi.decline(table.id));

  return (
    <ul className="space-y-2">
      {karta.invites.map((table) => {
        const short = table.stake > 0 && (wallet?.spendable ?? 0) < table.stake;
        return (
          <li key={table.id} className="rounded-xl bg-emerald-400/[0.06] p-3 ring-1 ring-emerald-400/25">
            <div className="flex items-start gap-3">
              <KartaGlyph className="mt-0.5 size-8 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-white">
                  {t('karta.invites.from', { name: table.owner.name, mode: t(`karta.mode.${table.mode}`) })}
                  <StakeTag stake={table.stake} />
                </p>
                <p className="text-xs text-gray-400">
                  {t('karta.open.seats', { taken: table.players.length, total: table.seats })} · {ago(table.createdAt)}
                </p>
                <RulesSummary rules={table.rules} turnSeconds={table.turnSeconds} className="mt-2" />
                {short && <p className="mt-2 text-xs text-rose-300">{t('player.lobby.need_coins', { amount: table.stake })}</p>}
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => decline(table)} loading={busy === `decline:${table.id}`} disabled={busy !== null}>
                {t('karta.invites.decline')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => join(table)} loading={busy === `join:${table.id}`} disabled={busy !== null || short}>
                {t('karta.invites.join')}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export default KartaInvites;
