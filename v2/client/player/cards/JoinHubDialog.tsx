// Joining a game: the hub (or invite) at a glance, then the card to play with.
import React, { useEffect, useState } from 'react';
import type { HubJoinRequest, HubSummary } from '../../../shared/types';
import WinningPatternVisualizer from '../../../../components/WinningPatternVisualizer';
import { useToast } from '../../../../components/Toast';
import { Badge, Button, Modal } from '../../../../components/ui';
import { playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { CoinAmount } from '../../components/Coin';
import { LockIcon } from '../icons';
import { isPattern, useAction, usePatternName } from '../shared';
import CardPicker, { type CardPickerState, cardChoiceOf, initialCardPicker } from './CardPicker';
import { savedCardsStore } from './savedCardsStore';

export type JoinTarget = { kind: 'hub'; hub: HubSummary } | { kind: 'code'; code: string } | { kind: 'invite'; invite: HubJoinRequest };

const JoinHubDialog: React.FC<{ target: JoinTarget | null; onClose: () => void; onJoined?: () => void }> = ({ target, onClose, onJoined }) => {
  const { t } = useV2Text();
  const { config, wallet, hubs, setCurrentHub } = useV2();
  const toast = useToast();
  const patternName = usePatternName();
  const { run, busy } = useAction();
  const [picker, setPicker] = useState<CardPickerState>(initialCardPicker);

  // A fresh choice every time the dialog opens.
  useEffect(() => {
    if (target) setPicker(initialCardPicker());
  }, [target]);

  if (!target) return null;

  // What we know about the hub (a code may match a hub in the lobby list).
  const hub =
    target.kind === 'hub'
      ? target.hub
      : target.kind === 'code'
        ? hubs.find((h) => h.code === target.code)
        : hubs.find((h) => h.id === target.invite.hubId);
  const hubName = target.kind === 'invite' ? target.invite.hubName : hub?.name;
  const stake = target.kind === 'invite' ? target.invite.stake : hub?.stake;
  const isPrivateRequest = target.kind !== 'invite' && hub?.visibility === 'private';
  const affordable = stake === undefined || (wallet?.spendable ?? 0) >= stake;
  const choice = cardChoiceOf(picker, config);
  const canSubmit = choice !== null && affordable && busy === null;

  const title =
    target.kind === 'invite'
      ? t('player.join.title_invite', { hub: target.invite.hubName })
      : hubName
        ? t('player.join.title', { hub: hubName })
        : t('player.join.title_code', { code: target.kind === 'code' ? target.code : '' });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !choice) return;
    run('join', async () => {
      const result =
        target.kind === 'invite'
          ? await playerApi.respond(target.invite.id, true, choice)
          : await playerApi.joinHub(target.kind === 'hub' ? target.hub.id : target.code, choice);
      // A card saved while joining should appear in My cards.
      if (choice.source === 'custom' && choice.saveAs) savedCardsStore.invalidate();
      if (result.status === 'joined') setCurrentHub(result.hub);
      else if (result.status === 'requested') toast.info(t('player.lobby.request_sent', { hub: result.request.hubName }));
      onJoined?.();
      onClose();
    });
  };

  const submitLabel =
    target.kind === 'invite' ? t('player.join.submit_invite') : isPrivateRequest ? t('player.join.submit_request') : t('player.join.submit');

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={title} size="lg">
      <form onSubmit={submit} className="p-5 sm:p-6">
        <h2 className="flex items-center gap-2 pr-8 font-display text-xl font-bold text-white">
          {hub?.visibility === 'private' && <LockIcon className="size-5 shrink-0 text-gray-400" />}
          <span className="min-w-0 truncate">{title}</span>
        </h2>

        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-white/[0.03] p-3 text-sm ring-1 ring-white/10">
          {stake !== undefined ? (
            <span className="flex items-center gap-1.5 text-gray-300">
              {t('player.join.stake_label')} <CoinAmount value={stake} className="text-amber-200" />
            </span>
          ) : (
            <span className="font-mono tracking-[0.2em] text-amber-200">{target.kind === 'code' ? target.code : ''}</span>
          )}
          {hub && (
            <>
              <span className="flex items-center gap-1.5">
                {isPattern(hub.pattern) && <WinningPatternVisualizer pattern={hub.pattern} size="tiny" />}
                <Badge>{patternName(hub.pattern)}</Badge>
              </span>
              <Badge tone="gray">{t('player.lobby.players_count', { count: hub.playerCount, max: hub.maxPlayers })}</Badge>
            </>
          )}
          {target.kind === 'invite' && target.invite.invitedByName && (
            <span className="text-gray-400">{t('player.lobby.hosted_by', { name: target.invite.invitedByName })}</span>
          )}
        </div>
        <p className="mt-2 text-xs text-gray-500">
          {stake === undefined ? t('player.join.code_note') : isPrivateRequest ? t('player.join.private_note') : t('player.join.refund_note')}
        </p>
        {!affordable && stake !== undefined && <p className="mt-2 text-sm text-rose-300">{t('player.lobby.need_coins', { amount: stake })}</p>}

        <CardPicker className="mt-5" value={picker} onChange={setPicker} config={config} />

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy !== null}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy === 'join'} disabled={!canSubmit}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default JoinHubDialog;
