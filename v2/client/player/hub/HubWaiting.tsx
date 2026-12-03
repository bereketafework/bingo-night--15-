import React, { useState } from 'react';
import type { HubDetail, HubJoinRequest, HubPlayer } from '../../../shared/types';
import { initialMarks } from '../../../../services/gameLogic';
import { PlayIcon, RefreshIcon, TrashIcon, UsersIcon } from '../../../../components/icons';
import { Badge, Button, ConfirmDialog, IconButton, Panel, PanelHeader } from '../../../../components/ui';
import { playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useCountdown, useV2 } from '../../realtime';
import OnlinePlayers from '../OnlinePlayers';
import { CrownIcon } from '../icons';
import { OnlineDot, formatClock, useAction } from '../shared';
import { CardView, FairnessPanel, HubHeader } from './parts';
import ChangeCardDialog from '../cards/ChangeCardDialog';
import { CardSourceBadge } from '../cards/CardThumb';

/** The hub before the game starts: seats, card, invites and the owner's controls. */
const HubWaiting: React.FC<{ hub: HubDetail }> = ({ hub }) => {
  const { t, ago } = useV2Text();
  const { player, setCurrentHub, clockOffset } = useV2();
  const { run, busy } = useAction();
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [kickTarget, setKickTarget] = useState<HubPlayer | null>(null);
  const [changeOpen, setChangeOpen] = useState(false);
  const expiresIn = useCountdown(hub.expiresAt, clockOffset, 1000);

  const isOwner = hub.ownerId === player?.id;
  const enough = hub.playerCount >= hub.minPlayers;
  const others = hub.players.filter((p) => p.id !== player?.id);
  const requests = hub.pendingRequests.filter((r) => r.kind === 'request');
  const invited = hub.pendingRequests.filter((r) => r.kind === 'invite');

  const start = () => run('start', async () => setCurrentHub(await playerApi.startHub(hub.id)));
  const respond = (request: HubJoinRequest, accept: boolean) =>
    run(`${request.id}:${accept}`, async () => {
      const result = await playerApi.respond(request.id, accept);
      if (result.status === 'joined') setCurrentHub(result.hub);
    });

  const leaveMessage = !isOwner
    ? t('player.hub.leave_message', { amount: hub.stake })
    : others.length > 0
      ? t('player.hub.leave_owner_transfer', { amount: hub.stake, name: others[0].name })
      : t('player.hub.leave_owner_close', { amount: hub.stake });

  return (
    <div className="space-y-6">
      <HubHeader
        hub={hub}
        actions={
          <Button variant="ghost" className="text-rose-200" onClick={() => setConfirmLeave(true)}>
            {t('player.hub.leave')}
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)_22rem]">
        {/* My card */}
        <div className="space-y-4">
          <Panel className="p-4 sm:p-5">
            <PanelHeader
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {t('player.hub.your_card')}
                  {hub.me && <CardSourceBadge source={hub.me.cardSource} />}
                </span>
              }
              description={
                hub.me
                  ? hub.me.shufflesLeft > 0
                    ? t('player.hub.changes_left', { count: hub.me.shufflesLeft })
                    : t('player.hub.no_changes_left')
                  : t('player.hub.card_hint_limited')
              }
              actions={
                hub.me && (
                  <Button size="sm" icon={<RefreshIcon />} onClick={() => setChangeOpen(true)} disabled={hub.me.shufflesLeft === 0 || busy !== null}>
                    {t('player.hub.change_card_open')}
                  </Button>
                )
              }
            />
            {hub.me ? (
              <>
                <CardView name={player?.name ?? ''} card={hub.me.card} marks={initialMarks()} className="mx-auto mt-4 max-w-sm" />
                <p className="mt-3 text-center text-xs text-gray-500">{t('player.hub.card_hint_limited')}</p>
              </>
            ) : (
              <p className="mt-4 text-sm text-gray-400">{t('player.hub.no_seat')}</p>
            )}
          </Panel>
          <FairnessPanel hub={hub} />
        </div>

        {/* Seats & owner controls */}
        <div className="space-y-4">
          <Panel className="p-4 sm:p-5">
            <PanelHeader
              icon={<UsersIcon />}
              title={t('player.hub.players_title', { count: hub.playerCount, max: hub.maxPlayers })}
              description={enough ? t('player.hub.ready_to_start') : t('player.hub.waiting_for', { count: hub.minPlayers - hub.playerCount })}
            />
            <ul className="mt-4 space-y-1.5">
              {hub.players.map((p) => (
                <li key={p.id} className="flex items-center gap-2 rounded-lg bg-white/[0.04] px-3 py-2">
                  <OnlineDot online={p.online} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-100">
                    {p.name} {p.id === player?.id && <span className="text-amber-300">({t('common.you')})</span>}
                  </span>
                  {p.isOwner && (
                    <span className="flex items-center gap-1 text-xs font-semibold text-amber-300" title={t('player.hub.owner')}>
                      <CrownIcon className="size-4" />
                      <span className="hidden sm:inline">{t('player.hub.owner')}</span>
                    </span>
                  )}
                  {isOwner && p.id !== player?.id && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      className="text-gray-500 hover:text-rose-300"
                      label={t('player.hub.remove_named', { name: p.name })}
                      icon={<TrashIcon />}
                      onClick={() => setKickTarget(p)}
                    />
                  )}
                </li>
              ))}
            </ul>

            {isOwner ? (
              <div className="mt-5 space-y-2">
                <Button variant="success" size="lg" className="w-full" icon={<PlayIcon />} disabled={!enough || busy !== null} loading={busy === 'start'} onClick={start}>
                  {t('player.hub.start')}
                </Button>
                <p className="text-center text-xs text-gray-500">
                  {enough ? t('player.hub.start_hint') : t('error.NOT_ENOUGH_PLAYERS', { needed: hub.minPlayers })}
                </p>
              </div>
            ) : (
              <p className="mt-5 rounded-xl bg-white/[0.04] p-3 text-center text-sm text-gray-400">{t('player.hub.waiting_owner', { name: hub.ownerName })}</p>
            )}
            {hub.expiresAt && (
              <p className="mt-3 text-center text-xs text-gray-500" aria-live="off">
                {t('player.hub.expires', { time: formatClock(expiresIn) })}
              </p>
            )}
          </Panel>

          {isOwner && (requests.length > 0 || invited.length > 0) && (
            <Panel className="p-4 sm:p-5">
              <PanelHeader title={t('player.hub.requests_title')} />
              <ul className="mt-4 space-y-2">
                {requests.map((request) => (
                  <li key={request.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-sky-400/[0.06] px-3 py-2 ring-1 ring-sky-400/20">
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-100">
                      {t('player.hub.wants_to_join', { name: request.playerName })} <span className="text-xs text-gray-500">· {ago(request.createdAt)}</span>
                    </span>
                    <Button size="sm" variant="success" disabled={busy !== null} loading={busy === `${request.id}:true`} onClick={() => respond(request, true)}>
                      {t('player.invites.approve')}
                    </Button>
                    <Button size="sm" disabled={busy !== null} loading={busy === `${request.id}:false`} onClick={() => respond(request, false)}>
                      {t('player.invites.decline')}
                    </Button>
                  </li>
                ))}
                {invited.map((invite) => (
                  <li key={invite.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.04] px-3 py-2 text-sm">
                    <span className="min-w-0 truncate text-gray-300">{t('player.hub.invited_named', { name: invite.playerName })}</span>
                    <Badge tone="amber">{t('request.status.pending')}</Badge>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>

        {/* Online players (owner can invite) */}
        <OnlinePlayers inviteFrom={isOwner ? hub : null} className="lg:col-span-2 xl:col-span-1" />
      </div>

      <ChangeCardDialog hub={hub} open={changeOpen} onClose={() => setChangeOpen(false)} />
      <ConfirmDialog
        open={confirmLeave}
        title={t('player.hub.leave_title')}
        message={leaveMessage}
        confirmLabel={t('player.hub.leave')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirmLeave(false)}
        onConfirm={async () => {
          const ok = await run('leave', async () => {
            await playerApi.leaveHub(hub.id);
            return true;
          });
          setConfirmLeave(false);
          if (ok) setCurrentHub(null);
        }}
      />
      <ConfirmDialog
        open={kickTarget !== null}
        title={t('player.hub.remove_title')}
        message={t('player.hub.remove_message', { name: kickTarget?.name ?? '', amount: hub.stake })}
        confirmLabel={t('player.hub.remove')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setKickTarget(null)}
        onConfirm={async () => {
          if (kickTarget) await run('kick', () => playerApi.kick(hub.id, kickTarget.id));
          setKickTarget(null);
        }}
      />
    </div>
  );
};

export default HubWaiting;
