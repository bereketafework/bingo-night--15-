import React, { useState } from 'react';
import { adminApi } from '../api';
import { Badge, Panel, PanelHeader, SegmentedControl, TextField } from '../../../components/ui';
import { UsersIcon } from '../../../components/icons';
import { CoinAmount } from '../components/Coin';
import { useV2Text } from '../i18n';
import { ListState, LoadMore, OnlineDot, PlayerStatusBadge, TableWrap, Td, Th, THead, useAdminNav, useDebounced, usePaged } from './kit';

type StatusFilter = 'all' | 'active' | 'suspended' | 'online';

const PlayersTab: React.FC = () => {
  const { t, ago, dateTime } = useV2Text();
  const nav = useAdminNav();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const query = useDebounced(search.trim(), 300);
  const list = usePaged((cursor) => adminApi.players({ search: query, status: status === 'all' ? undefined : status, cursor }), [query, status]);

  return (
    <Panel className="overflow-hidden">
      <div className="space-y-4 p-5 sm:p-6">
        <PanelHeader icon={<UsersIcon />} title={t('admin.players.title')} description={t('admin.players.description')} />
        <div className="flex flex-col gap-3 md:flex-row md:items-end">
          <TextField
            className="md:w-80"
            label={t('common.search')}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('admin.players.search_placeholder')}
            maxLength={100}
          />
          <SegmentedControl
            label={t('common.status')}
            value={status}
            onChange={setStatus}
            className="md:w-[26rem]"
            options={[
              { value: 'all', label: t('common.all') },
              { value: 'active', label: t('admin.player_status.active') },
              { value: 'suspended', label: t('admin.player_status.suspended') },
              { value: 'online', label: t('common.online') },
            ]}
          />
        </div>
      </div>

      <ListState loading={list.loading} error={list.error} empty={list.items.length === 0} emptyTitle={t('admin.players.empty')} onRetry={list.reload}>
        <TableWrap minWidth="60rem" className="border-t border-white/5">
          <THead>
            <Th>{t('common.player')}</Th>
            <Th>{t('admin.players.contact')}</Th>
            <Th align="right">{t('admin.players.spendable')}</Th>
            <Th align="right">{t('admin.players.returnable')}</Th>
            <Th align="right">{t('bucket.held')}</Th>
            <Th>{t('common.status')}</Th>
            <Th>{t('admin.players.joined')}</Th>
            <Th>{t('admin.players.last_seen')}</Th>
          </THead>
          <tbody className="divide-y divide-white/5">
            {list.items.map((player) => (
              <tr
                key={player.id}
                tabIndex={0}
                onClick={() => nav.openPlayer(player.id)}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), nav.openPlayer(player.id))}
                className="cursor-pointer transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.05] focus-visible:outline-none"
              >
                <Td>
                  <div className="flex items-center gap-2">
                    <OnlineDot online={player.online} />
                    <span className="font-medium text-white">{player.name}</span>
                  </div>
                </Td>
                <Td className="max-w-56 text-xs">
                  {player.email ? (
                    <span className="flex items-center gap-1.5 truncate text-gray-300">
                      <span className="truncate">{player.email}</span>
                      {player.emailVerified ? <Badge tone="green">{t('admin.players.verified')}</Badge> : <Badge>{t('admin.players.unverified')}</Badge>}
                    </span>
                  ) : null}
                  {player.phone && <span className="block truncate text-gray-400">{player.phone}</span>}
                  {!player.email && !player.phone && <span className="text-gray-600">—</span>}
                </Td>
                <Td align="right">
                  <CoinAmount value={player.balances.spendable} className="text-white" />
                </Td>
                <Td align="right">
                  <CoinAmount value={player.balances.returnable} className="text-gray-300" />
                </Td>
                <Td align="right">
                  <CoinAmount value={player.balances.held} className={player.balances.held ? 'text-amber-300' : 'text-gray-500'} />
                </Td>
                <Td>
                  <PlayerStatusBadge status={player.status} />
                </Td>
                <Td className="whitespace-nowrap text-xs text-gray-400">
                  <span title={dateTime(player.createdAt)}>{ago(player.createdAt)}</span>
                </Td>
                <Td className="whitespace-nowrap text-xs text-gray-400">
                  <span title={dateTime(player.lastSeenAt)}>{player.lastSeenAt ? ago(player.lastSeenAt) : '—'}</span>
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
    </Panel>
  );
};

export default PlayersTab;
