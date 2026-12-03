import React, { useState } from 'react';
import type { HubJoinRequest } from '../../shared/types';
import { useToast } from '../../../components/Toast';
import { Badge, Button, EmptyState } from '../../../components/ui';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { useV2 } from '../realtime';
import { CoinAmount } from '../components/Coin';
import { BellIcon } from './icons';
import { useAction } from './shared';
import JoinHubDialog, { type JoinTarget } from './cards/JoinHubDialog';

/**
 * Pending invites to me (accept stakes my coins), join requests to hubs I own
 * (approve/decline), and my own requests waiting for an owner.
 */
const InvitesList: React.FC<{ showEmpty?: boolean; compact?: boolean }> = ({ showEmpty, compact }) => {
  const { t, ago } = useV2Text();
  const { invites, player, wallet, hubs, setCurrentHub } = useV2();
  const toast = useToast();
  const { run, busy } = useAction();
  // Accepting an invite asks which card to play with first.
  const [joinTarget, setJoinTarget] = useState<JoinTarget | null>(null);

  const toMe = invites.filter((i) => i.kind === 'invite' && i.playerId === player?.id);
  const toMyHubs = invites.filter((i) => i.kind === 'request' && i.playerId !== player?.id);
  const mine = invites.filter((i) => i.kind === 'request' && i.playerId === player?.id);

  const joinDialog = <JoinHubDialog target={joinTarget} onClose={() => setJoinTarget(null)} />;

  if (toMe.length + toMyHubs.length + mine.length === 0) {
    return (
      <>
        {showEmpty ? <EmptyState icon={<BellIcon />} title={t('player.invites.empty')} description={t('player.invites.empty_hint')} /> : null}
        {joinDialog}
      </>
    );
  }

  const respond = (request: HubJoinRequest, accept: boolean) =>
    run(`${request.id}:${accept}`, async () => {
      const result = await playerApi.respond(request.id, accept);
      if (result.status === 'joined') {
        if (request.kind === 'invite') setCurrentHub(result.hub);
        else toast.success(t('player.invites.approved_toast', { name: request.playerName }));
      }
    });

  const ownerOf = (request: HubJoinRequest) => request.invitedByName ?? hubs.find((h) => h.id === request.hubId)?.ownerName;

  const withdraw = (request: HubJoinRequest) =>
    run(`${request.id}:withdraw`, async () => {
      await playerApi.withdrawRequest(request.id);
      toast.info(t('player.invites.withdrawn', { hub: request.hubName }));
    });

  return (
    <div className="space-y-4">
      {toMe.length > 0 && (
        <section>
          {!compact && <h3 className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('player.invites.to_you')}</h3>}
          <ul className="space-y-2">
            {toMe.map((invite) => {
              const affordable = (wallet?.spendable ?? 0) >= invite.stake;
              const owner = ownerOf(invite);
              return (
                <li key={invite.id} className="rounded-xl bg-amber-400/[0.06] p-3 ring-1 ring-amber-400/20">
                  <p className="text-sm text-gray-200">
                    {owner
                      ? t('player.invites.invited_by', { owner, hub: invite.hubName })
                      : t('player.invites.invited', { hub: invite.hubName })}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-400">
                    <span>{t('player.invites.accept_stakes')}</span>
                    <CoinAmount value={invite.stake} className="text-amber-200" />
                    <span aria-hidden="true">·</span>
                    <span>{ago(invite.createdAt)}</span>
                  </div>
                  {!affordable && <p className="mt-1 text-xs text-rose-300">{t('player.lobby.need_coins', { amount: invite.stake })}</p>}
                  <div className="mt-3 flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!affordable || busy !== null}
                      onClick={() => setJoinTarget({ kind: 'invite', invite })}
                    >
                      {t('player.invites.accept')}
                    </Button>
                    <Button size="sm" disabled={busy !== null} loading={busy === `${invite.id}:false`} onClick={() => respond(invite, false)}>
                      {t('player.invites.decline')}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {toMyHubs.length > 0 && (
        <section>
          {!compact && <h3 className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('player.invites.requests')}</h3>}
          <ul className="space-y-2">
            {toMyHubs.map((request) => (
              <li key={request.id} className="rounded-xl bg-sky-400/[0.06] p-3 ring-1 ring-sky-400/20">
                <p className="text-sm text-gray-200">{t('player.invites.wants_to_join', { name: request.playerName, hub: request.hubName })}</p>
                <p className="mt-1 text-xs text-gray-400">{ago(request.createdAt)}</p>
                <div className="mt-3 flex gap-2">
                  <Button
                    size="sm"
                    variant="success"
                    disabled={busy !== null}
                    loading={busy === `${request.id}:true`}
                    onClick={() => respond(request, true)}
                  >
                    {t('player.invites.approve')}
                  </Button>
                  <Button size="sm" disabled={busy !== null} loading={busy === `${request.id}:false`} onClick={() => respond(request, false)}>
                    {t('player.invites.decline')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {mine.length > 0 && (
        <section>
          {!compact && <h3 className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('player.invites.yours')}</h3>}
          <ul className="space-y-2">
            {mine.map((request) => (
              <li key={request.id} className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] p-3 text-sm ring-1 ring-white/10">
                <span className="min-w-0 truncate text-gray-300">{t('player.invites.waiting_owner', { hub: request.hubName })}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge tone="amber">{t('request.status.pending')}</Badge>
                  <Button size="sm" variant="ghost" disabled={busy !== null} loading={busy === `${request.id}:withdraw`} onClick={() => withdraw(request)}>
                    {t('player.invites.withdraw')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {joinDialog}
    </div>
  );
};

export default InvitesList;
