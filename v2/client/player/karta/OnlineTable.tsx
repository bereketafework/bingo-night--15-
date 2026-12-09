// An online Karta table: the waiting room until it fills up (or the host starts
// it), then the live game with turn timers, and at the end the result with what
// everyone won and the choice to play again. The server decides everything.
import React, { useMemo, useState } from 'react';
import type { KartaAction } from '../../../shared/karta/rules';
import type { KartaTableView } from '../../../shared/karta/table';
import { BackArrowIcon, CheckIcon, CopyIcon } from '../../../../components/icons';
import { Badge, Button, ConfirmDialog, IconButton, Panel, cx } from '../../../../components/ui';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { isConnectionError, kartaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useCountdown, useV2 } from '../../realtime';
import { OnlineDot, formatClock, useAction, useCopy } from '../shared';
import { FlagIcon } from '../dama/parts';
import { BackFan } from './cards';
import KartaTable, { type SeatInfo } from './KartaTable';
import { CoinOutcome, KartaGlyph, ModeBadge, RulesSheet, RulesSummary, StakeLine, prizeFor } from './parts';

const OnlineTable: React.FC<{ table: KartaTableView }> = ({ table }) => {
  if (table.status === 'waiting') return <WaitingRoom table={table} />;
  // Closed before it started, or called off by the organisers mid-game: stakes were refunded.
  if (table.status === 'cancelled') return <ClosedTable table={table} />;
  return <OnlineGame key={table.id} table={table} />;
};

// --- Waiting for players ---

const WaitingRoom: React.FC<{ table: KartaTableView }> = ({ table }) => {
  const { t } = useV2Text();
  const { player, online, clockOffset, setKartaTable } = useV2();
  const { run, busy } = useAction();
  const { copy, copied } = useCopy();
  const [rulesOpen, setRulesOpen] = useState(false);
  const left = useCountdown(table.expiresAt, clockOffset, 1000);
  const owner = table.owner.id === player?.id;
  const taken = table.players.length;
  const free = Math.max(0, table.seats - taken);

  // Leaving (or, for the host, closing) an open table goes straight back to the lobby.
  const leave = () =>
    run('leave', async () => {
      await kartaApi.leave(table.id);
      setKartaTable(null);
    });
  const start = () => run('start', async () => setKartaTable(await kartaApi.start(table.id)));
  const invite = (id: string) => run(`invite:${id}`, async () => setKartaTable(await kartaApi.invite(table.id, id)));

  const seatedIds = new Set(table.players.map((p) => p.playerId));
  const invitedIds = new Set(table.invited.map((p) => p.id));
  const candidates = useMemo(
    () =>
      online
        .filter((p) => p.id !== player?.id && !seatedIds.has(p.id))
        .sort((a, b) => Number(a.karta !== 'idle') - Number(b.karta !== 'idle') || a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [online, player?.id, table.players],
  );

  return (
    <div className="mx-auto grid max-w-4xl gap-5 animate-fade-in-up lg:grid-cols-[minmax(0,1fr)_18rem]">
      <Panel className="overflow-hidden">
        <div className="relative bg-[radial-gradient(ellipse_at_top,rgba(22,101,52,0.55),transparent_70%)] px-6 pt-7 pb-5 text-center">
          <div className="mx-auto flex w-fit items-end gap-1 text-[16px]" aria-hidden="true">
            <BackFan count={5} className="animate-dama-think" />
          </div>
          <h1 className="mt-3 font-display text-2xl font-extrabold text-white">{t('karta.wait.title')}</h1>
          <p className="mt-1 text-sm text-gray-400">{t('karta.wait.seats', { taken, total: table.seats })}</p>
          <div className="mt-3 flex justify-center">
            <RulesSummary rules={table.rules} turnSeconds={table.turnSeconds} className="justify-center" />
          </div>
          {table.stake > 0 && <StakeLine stake={table.stake} players={table.seats} feeBps={table.feeBps} className="mt-2 justify-center" />}
        </div>

        <div className="space-y-5 px-5 pb-6 sm:px-6">
          <div className="rounded-2xl bg-black/30 p-4 text-center ring-1 ring-white/10">
            <p className="text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('karta.wait.code')}</p>
            <div className="mt-2 flex items-center justify-center gap-3">
              <span className="font-mono text-3xl font-bold tracking-[0.3em] text-amber-200 sm:text-4xl">{table.code}</span>
              <IconButton
                size="sm"
                variant="secondary"
                label={copied === table.code ? t('karta.wait.copied') : t('karta.wait.copy')}
                icon={copied === table.code ? <CheckIcon /> : <CopyIcon />}
                onClick={() => copy(table.code)}
              />
            </div>
            <p className="mt-1.5 text-xs text-gray-500">{t('karta.wait.share')}</p>
          </div>

          <ul className="grid gap-2 sm:grid-cols-2">
            {table.players.map((p) => (
              <li key={p.playerId} className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-white/10">
                <OnlineDot online={p.online} />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
                  {p.name}
                  {p.playerId === player?.id && <span className="ml-1 text-xs font-medium text-amber-300">({t('karta.you')})</span>}
                </span>
                {p.playerId === table.owner.id && <Badge tone="amber">{t('karta.wait.host')}</Badge>}
              </li>
            ))}
            {table.invited.slice(0, free).map((p) => (
              <li key={p.id} className="flex items-center gap-2.5 rounded-xl border border-dashed border-sky-400/30 px-3 py-2.5">
                <span className="size-2 shrink-0 animate-pulse rounded-full bg-sky-400" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm text-gray-300">{p.name}</span>
                <Badge tone="blue">{t('karta.wait.invited')}</Badge>
              </li>
            ))}
            {Array.from({ length: Math.max(0, free - table.invited.length) }, (_, i) => (
              <li key={`open-${i}`} className="flex items-center gap-2.5 rounded-xl border border-dashed border-white/10 px-3 py-2.5 text-sm text-gray-500">
                <span className="size-2 shrink-0 rounded-full bg-white/10" aria-hidden="true" />
                {t('karta.wait.open_seat')}
              </li>
            ))}
          </ul>

          <p className="text-center text-xs text-gray-500">
            {t('karta.wait.auto')}
            {table.expiresAt && <> · {t('karta.wait.closes', { when: formatClock(left) })}</>}
          </p>

          <div className="flex flex-col gap-2 sm:flex-row">
            {owner && (
              <Button className="flex-1" variant="primary" onClick={start} loading={busy === 'start'} disabled={busy !== null || taken < 2} title={t('karta.wait.start_hint', { count: taken })}>
                {t('karta.wait.start')}
              </Button>
            )}
            <Button className="flex-1" variant="danger" onClick={leave} loading={busy === 'leave'} disabled={busy !== null}>
              {owner ? t('karta.wait.close') : t('karta.wait.leave')}
            </Button>
          </div>
          <button type="button" onClick={() => setRulesOpen(true)} className="mx-auto block text-xs font-semibold text-gray-400 underline-offset-2 hover:text-white hover:underline">
            {t('karta.rules.button')}
          </button>
        </div>
      </Panel>

      {owner && (
        <Panel className="h-fit p-4">
          <h2 className="font-display text-base font-bold text-white">{t('karta.wait.invite_title')}</h2>
          {candidates.length === 0 ? (
            <p className="mt-3 rounded-lg bg-white/[0.03] px-3 py-4 text-center text-sm text-gray-500">{t('karta.wait.nobody')}</p>
          ) : (
            <ul className="mt-3 max-h-[22rem] space-y-1 overflow-y-auto pr-1">
              {candidates.map((p) => (
                <li key={p.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.04]">
                  <OnlineDot online />
                  <span className="min-w-0 flex-1 truncate text-sm text-gray-100">{p.name}</span>
                  {invitedIds.has(p.id) ? (
                    <Badge tone="blue">{t('karta.wait.invited')}</Badge>
                  ) : p.karta !== 'idle' ? (
                    <Badge tone={p.karta === 'playing' ? 'amber' : 'gray'}>{t(p.karta === 'playing' ? 'karta.online.playing' : 'karta.online.waiting')}</Badge>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => invite(p.id)} loading={busy === `invite:${p.id}`} disabled={busy !== null || free === 0}>
                      {t('karta.online.invite')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} rules={table.rules} />
    </div>
  );
};

// --- Closed before it started ---

const ClosedTable: React.FC<{ table: KartaTableView }> = ({ table }) => {
  const { t } = useV2Text();
  const { player, dismissKarta } = useV2();
  const reasonKey = `karta.cancel.${table.cancelReason ?? 'cancelled_by_owner'}`;
  const reason = t(reasonKey);
  const mine = table.players.find((p) => p.playerId === player?.id);
  return (
    <div className="mx-auto max-w-md animate-fade-in-up">
      <Panel className="p-6 text-center">
        <div className="mx-auto w-fit text-[18px] opacity-60" aria-hidden="true">
          <BackFan count={4} />
        </div>
        <h1 className="mt-4 font-display text-xl font-bold text-white">{t('karta.result.closed')}</h1>
        <p className="mt-1 text-sm text-gray-400">{reason === reasonKey ? table.cancelReason : reason}</p>
        {table.stake > 0 && mine?.payout != null && (
          <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-emerald-200">
            {t('dama.stake.refunded')} <CoinAmount value={mine.payout} />
          </p>
        )}
        <Button className="mt-5 w-full" variant="primary" onClick={dismissKarta}>
          {t('karta.result.lobby')}
        </Button>
      </Panel>
    </div>
  );
};

// --- The game ---

const OnlineGame: React.FC<{ table: KartaTableView }> = ({ table }) => {
  const { t } = useV2Text();
  const { player, setKartaTable, dismissKarta, kartaReactions } = useV2();
  const { run, busy } = useAction();
  const [rulesOpen, setRulesOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const reactions = useMemo(() => kartaReactions.filter((r) => r.tableId === table.id), [kartaReactions, table.id]);
  const game = table.game;
  const live = table.status === 'active';
  const mine = table.players.find((p) => p.playerId === player?.id);
  const iLeft = !!mine?.left || (table.mySeat !== null && !!game?.seats[table.mySeat]?.left);

  const seats: SeatInfo[] = useMemo(() => {
    const list: SeatInfo[] = Array.from({ length: game?.seats.length ?? 0 }, () => ({ name: '—' }));
    for (const p of table.players) if (p.seat !== null && p.seat < list.length) list[p.seat] = { name: p.name, online: p.playerId === player?.id ? undefined : p.online };
    return list;
  }, [table.players, game?.seats.length, player?.id]);

  if (!game) return null;

  const act = (action: KartaAction) =>
    run(
      'act',
      async () => setKartaTable(await kartaApi.act(table.id, action)),
      (err) => {
        // The action may have arrived even though the answer did not: show what the server has.
        if (isConnectionError(err)) kartaApi.get(table.id).then(setKartaTable, () => {});
        return false;
      },
    );
  const leave = () => run('leave', async () => setKartaTable(await kartaApi.leave(table.id)));
  const rematch = () => run('rematch', async () => setKartaTable(await kartaApi.rematch(table.id)));

  const players = table.players.filter((p) => p.seat !== null).length || table.seats;
  const pot = table.stake * players;
  const myPayout = mine?.payout ?? null;
  const coins = table.stake > 0 && table.status === 'finished' && myPayout !== null && table.mySeat !== null ? <CoinOutcome stake={table.stake} payout={myPayout} /> : null;

  return (
    <>
      <KartaTable
        view={game}
        mySeat={iLeft ? null : table.mySeat}
        seats={seats}
        deadline={live ? table.deadline : null}
        turnSeconds={table.turnSeconds}
        busy={busy !== null}
        onAction={act}
        onRules={() => setRulesOpen(true)}
        handKey={table.id}
        reactions={reactions}
        onReact={(reaction) => {
          // A reaction that does not arrive is not worth an error message.
          kartaApi.react(table.id, reaction).catch(() => {});
        }}
        title={
          <>
            {!live && (
              <Button size="sm" variant="ghost" icon={<BackArrowIcon />} onClick={dismissKarta}>
                {t('karta.result.lobby')}
              </Button>
            )}
            <h1 className="flex items-center gap-2 truncate font-display text-xl font-extrabold text-white sm:text-2xl">
              <KartaGlyph className="size-6" />
              {t('karta.title')}
            </h1>
            <ModeBadge mode={table.rules.mode} />
            {table.stake > 0 && (
              <Badge tone="amber" className="shrink-0">
                <CoinIcon className="size-3.5" /> {t('dama.stake.pot_short', { amount: pot })}
              </Badge>
            )}
          </>
        }
        menu={
          live && !iLeft ? (
            <IconButton size="sm" variant="ghost" icon={<FlagIcon />} onClick={() => setConfirmLeave(true)} label={t('karta.menu.leave')} disabled={busy !== null} />
          ) : null
        }
        notice={
          iLeft && live ? (
            <span className="flex flex-wrap items-center justify-between gap-2">
              {t('karta.log.left', { name: mine?.name ?? t('karta.you') })}
              <Button size="sm" variant="secondary" onClick={dismissKarta}>
                {t('karta.result.lobby')}
              </Button>
            </span>
          ) : undefined
        }
        coins={coins}
        resultActions={
          <>
            {mine && (
              <Button variant="primary" onClick={rematch} loading={busy === 'rematch'} disabled={busy !== null}>
                {table.rematchId ? t('karta.invites.join') : t('karta.result.again')}
              </Button>
            )}
            <Button onClick={dismissKarta}>{t('karta.result.lobby')}</Button>
          </>
        }
        side={
          <Panel className="p-4">
            <ul className="space-y-1.5">
              {table.players
                .filter((p) => p.seat !== null)
                .map((p) => (
                  <li key={p.playerId} className={cx('flex items-center gap-2 text-sm', p.left && 'opacity-50')}>
                    <OnlineDot online={p.online} />
                    <span className={cx('min-w-0 flex-1 truncate', p.playerId === player?.id ? 'font-semibold text-amber-200' : 'text-gray-200')}>{p.name}</span>
                    {p.left && <Badge tone="red">{t('karta.left')}</Badge>}
                    {table.stake > 0 && p.payout !== null && p.payout > 0 && <CoinAmount value={p.payout} className="text-emerald-200" />}
                  </li>
                ))}
            </ul>
            {table.stake > 0 && (
              <div className="mt-3 border-t border-white/5 pt-3">
                <StakeLine stake={table.stake} players={players} feeBps={table.feeBps} />
                <p className="mt-1 text-xs text-gray-500">
                  {t('dama.stake.pot')} <CoinAmount value={pot} className="text-amber-200" /> · {t('dama.stake.winner_takes', { amount: prizeFor(table.stake, players, table.feeBps) })}
                </p>
              </div>
            )}
          </Panel>
        }
      />
      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} rules={table.rules} />
      <ConfirmDialog
        open={confirmLeave}
        title={t('karta.leave.title')}
        message={table.stake > 0 ? t('karta.leave.body_stake', { stake: table.stake }) : t('karta.leave.body')}
        confirmLabel={t('karta.leave.confirm')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirmLeave(false)}
        onConfirm={async () => {
          setConfirmLeave(false);
          await leave();
        }}
      />
    </>
  );
};

export default OnlineTable;
