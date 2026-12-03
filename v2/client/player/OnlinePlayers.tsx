import React, { useMemo, useState } from 'react';
import type { HubDetail, OnlinePlayer } from '../../shared/types';
import { useToast } from '../../../components/Toast';
import { UserPlusIcon, UsersIcon } from '../../../components/icons';
import { Badge, Button, EmptyState, Panel, PanelHeader, cx } from '../../../components/ui';
import { playerApi } from '../api';
import { useV2Text } from '../i18n';
import { useV2 } from '../realtime';
import { OnlineDot, useAction } from './shared';

const STATUS_TONES = { idle: 'green', waiting: 'blue', playing: 'amber' } as const;
const PAGE = 40;

/**
 * Who is online right now. When `inviteFrom` is a waiting hub I own, idle
 * players get an Invite button.
 */
const OnlinePlayers: React.FC<{ inviteFrom?: HubDetail | null; className?: string }> = ({ inviteFrom, className }) => {
  const { t } = useV2Text();
  const { online, player } = useV2();
  const toast = useToast();
  const { run, busy } = useAction();
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const canInvite = !!inviteFrom && inviteFrom.status === 'waiting' && inviteFrom.ownerId === player?.id;
  const seated = useMemo(() => new Set(inviteFrom?.players.map((p) => p.id) ?? []), [inviteFrom]);
  const pendingIds = useMemo(() => new Set(inviteFrom?.pendingRequests.map((r) => r.playerId) ?? []), [inviteFrom]);

  const sorted = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = online.filter((p) => !needle || p.name.toLowerCase().includes(needle));
    // Me first, then idle players (invitable), then the rest.
    const rank = (p: OnlinePlayer) => (p.id === player?.id ? 0 : p.status === 'idle' ? 1 : 2);
    return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [online, query, player?.id]);

  const invite = (target: OnlinePlayer) =>
    run(target.id, async () => {
      await playerApi.invite(inviteFrom!.id, target.id);
      setInvited((current) => new Set(current).add(target.id));
      toast.success(t('player.online.invite_sent', { name: target.name }));
    });

  return (
    <Panel className={cx('p-4 sm:p-5', className)}>
      <PanelHeader
        icon={<UsersIcon />}
        title={
          <>
            {t('player.online.title')} <span className="text-gray-500">({online.length})</span>
          </>
        }
        description={canInvite ? t('player.online.invite_hint') : undefined}
      />
      {online.length > 8 && (
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('common.search')}
          aria-label={t('player.online.search')}
          className="mt-4 h-9 w-full rounded-lg bg-black/30 px-3 text-sm text-gray-100 ring-1 ring-white/10 placeholder:text-gray-500 focus:ring-2 focus:ring-amber-400 focus:outline-none"
        />
      )}
      {sorted.length === 0 ? (
        <EmptyState title={t('player.online.empty')} className="py-6" />
      ) : (
        <ul className="mt-3 max-h-[26rem] space-y-1 overflow-y-auto pr-1">
          {sorted.slice(0, limit).map((p) => {
            const isMe = p.id === player?.id;
            const invitable = canInvite && !isMe && p.status === 'idle' && !seated.has(p.id);
            const alreadyAsked = invited.has(p.id) || pendingIds.has(p.id);
            return (
              <li
                key={p.id}
                className={cx('flex items-center gap-2 rounded-lg px-2.5 py-2', isMe ? 'bg-amber-400/10 ring-1 ring-amber-400/25' : 'hover:bg-white/[0.04]')}
              >
                <OnlineDot online />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-100">
                  {p.name} {isMe && <span className="text-amber-300">({t('common.you')})</span>}
                </span>
                <Badge tone={STATUS_TONES[p.status]}>{t(`player.online.status_${p.status}`)}</Badge>
                {invitable && (
                  <Button
                    size="sm"
                    variant={alreadyAsked ? 'ghost' : 'secondary'}
                    icon={<UserPlusIcon />}
                    disabled={alreadyAsked || busy !== null}
                    loading={busy === p.id}
                    onClick={() => invite(p)}
                    aria-label={t('player.online.invite_named', { name: p.name })}
                  >
                    <span className="hidden sm:inline">{alreadyAsked ? t('player.online.invited') : t('player.online.invite')}</span>
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {sorted.length > limit && (
        <Button size="sm" variant="ghost" className="mt-2 w-full" onClick={() => setLimit(limit + PAGE)}>
          {t('common.load_more')}
        </Button>
      )}
    </Panel>
  );
};

export default OnlinePlayers;
