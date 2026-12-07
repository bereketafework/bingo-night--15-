import React, { useMemo, useState } from 'react';
import type { CreateHubInput } from '../../shared/types';
import { GamepadIcon, WarningIcon } from '../../../components/icons';
import { Badge, Button, EmptyState, Panel, PanelHeader, cx } from '../../../components/ui';
import { playerApi, V2ApiError } from '../api';
import { useV2Text } from '../i18n';
import { useV2 } from '../realtime';
import { CoinAmount, CoinIcon } from '../components/Coin';
import CreateHubDialog from './CreateHubDialog';
import HubListCard from './HubListCard';
import InvitesList from './InvitesList';
import OnlinePlayers from './OnlinePlayers';
import { PlusIcon } from './icons';
import { useAction, usePatternName } from './shared';
import JoinHubDialog, { type JoinTarget } from './cards/JoinHubDialog';
import { savedCardsStore } from './cards/savedCardsStore';

type StakeFilter = number | 'all';

const Lobby: React.FC<{ onOpenWallet: () => void }> = ({ onOpenWallet }) => {
  const { t, coins } = useV2Text();
  const { hubs, config, wallet, invites, setCurrentHub } = useV2();
  const patternName = usePatternName();
  const { run, busy } = useAction();
  const [filter, setFilter] = useState<StakeFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [code, setCode] = useState('');
  const [joinTarget, setJoinTarget] = useState<JoinTarget | null>(null);

  const spendable = wallet?.spendable ?? 0;
  const paused = config?.newHubsPaused ?? false;
  const open = hubs.filter((h) => h.status === 'waiting');
  const live = hubs.filter((h) => h.status === 'running');

  // Stake chips: configured options plus any other stake that has open hubs.
  const stakes = useMemo(() => {
    const set = new Set<number>(config?.stakeOptions ?? []);
    for (const hub of open) set.add(hub.stake);
    return [...set].sort((a, b) => a - b);
  }, [config?.stakeOptions, open]);
  const openAt = (stake: number) => open.filter((h) => h.stake === stake).length;

  const shown = filter === 'all' ? open : open.filter((h) => h.stake === filter);
  const cheapest = config
    ? Math.min(...(config.stakeOptions.length ? config.stakeOptions : [config.minStake]), config.allowCustomStake ? config.minStake : Infinity)
    : 0;


  const create = (input: CreateHubInput) =>
    run(
      'create',
      async () => {
        const hub = await playerApi.createHub(input);
        if (input.card?.source === 'custom' && input.card.saveAs) savedCardsStore.invalidate();
        setCreateOpen(false);
        setCurrentHub(hub);
      },
      (err) => {
        // Too many open hubs at this stake: show them so the player can join one.
        if (err instanceof V2ApiError && err.code === 'STAKE_HUB_LIMIT') {
          setCreateOpen(false);
          setFilter(input.stake);
        }
        return false;
      },
    );

  const codeValid = /^[A-Za-z0-9]{6}$/.test(code.trim());

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{t('player.lobby.title')}</h1>
            <p className="mt-1 text-sm text-gray-400">{t('player.lobby.subtitle')}</p>
          </div>
          <Button variant="primary" icon={<PlusIcon />} onClick={() => setCreateOpen(true)} disabled={paused || !config || spendable < cheapest}>
            {t('player.lobby.create')}
          </Button>
        </div>

        {paused && (
          <div className="flex gap-2 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100 ring-1 ring-amber-400/25" role="status">
            <WarningIcon className="size-5 shrink-0" />
            {t('error.HUBS_PAUSED')}
          </div>
        )}
        {wallet && spendable < cheapest && (
          <div className="flex flex-col gap-3 rounded-xl bg-sky-400/10 p-3 text-sm text-sky-100 ring-1 ring-sky-400/25 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-center gap-2">
              <CoinIcon className="size-6" />
              {t('player.lobby.low_balance', { amount: cheapest })}
            </span>
            <Button size="sm" variant="info" onClick={onOpenWallet}>
              {t('player.lobby.get_coins')}
            </Button>
          </div>
        )}

        {invites.length > 0 && (
          <Panel className="p-4 lg:hidden">
            <h2 className="mb-3 font-display text-base font-bold text-white">{t('player.invites.title')}</h2>
            <InvitesList />
          </Panel>
        )}

        {/* Stake filter */}
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('player.lobby.filter_stake')}</p>
          <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="radiogroup" aria-label={t('player.lobby.filter_stake')}>
            <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} label={t('common.all')} meta={String(open.length)} />
            {stakes.map((stake) => {
              const n = openAt(stake);
              const limit = config?.maxOpenHubsPerStake ?? 0;
              return (
                <FilterChip
                  key={stake}
                  active={filter === stake}
                  onClick={() => setFilter(stake)}
                  label={
                    <span className="inline-flex items-center gap-1">
                      <CoinIcon className="size-4" />
                      {coins(stake)}
                    </span>
                  }
                  meta={`${n}/${limit}`}
                  warn={limit > 0 && n >= limit}
                  ariaLabel={t('player.lobby.filter_chip', { stake, count: n, max: limit })}
                />
              );
            })}
          </div>
        </div>

        {/* Join by code */}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (codeValid) setJoinTarget({ kind: 'code', code: code.trim().toUpperCase() });
          }}
        >
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase())}
            placeholder={t('player.lobby.code_placeholder')}
            aria-label={t('player.lobby.code_label')}
            autoCapitalize="characters"
            className="h-10 min-w-0 flex-1 rounded-lg bg-black/30 px-3 font-mono tracking-[0.3em] text-gray-100 uppercase ring-1 ring-white/10 placeholder:tracking-normal placeholder:text-gray-500 focus:ring-2 focus:ring-amber-400 focus:outline-none sm:max-w-56"
          />
          <Button type="submit" disabled={!codeValid || paused}>
            {t('player.lobby.join_code')}
          </Button>
        </form>

        {/* Open hubs */}
        <section aria-labelledby="open-hubs">
          <h2 id="open-hubs" className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-white">
            {t('player.lobby.open_hubs')}
            {filter !== 'all' && (
              <Badge tone="amber">
                <CoinIcon className="size-3.5" /> {coins(filter)}
              </Badge>
            )}
          </h2>
          {shown.length === 0 ? (
            <Panel>
              <EmptyState
                icon={<GamepadIcon />}
                title={filter === 'all' ? t('player.lobby.empty') : t('player.lobby.empty_stake', { stake: filter })}
                description={t('player.lobby.empty_hint')}
              />
            </Panel>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {shown.map((hub) => (
                <HubListCard
                  key={hub.id}
                  hub={hub}
                  spendable={spendable}
                  paused={paused}
                  busy={false}
                  disabled={busy !== null}
                  onJoin={() => setJoinTarget({ kind: 'hub', hub })}
                />
              ))}
            </div>
          )}
        </section>

        {live.length > 0 && (
          <section aria-labelledby="live-hubs">
            <h2 id="live-hubs" className="mb-3 flex items-center gap-2 font-display text-lg font-bold text-white">
              <span className="size-2 animate-pulse rounded-full bg-rose-500" />
              {t('player.lobby.live_now')}
            </h2>
            <ul className="divide-y divide-white/5 overflow-hidden rounded-2xl bg-gray-900/60 ring-1 ring-white/10">
              {live.map((hub) => (
                <li key={hub.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                  <span className="min-w-0 truncate font-medium text-gray-100">{hub.name}</span>
                  <span className="flex flex-wrap items-center gap-2 text-gray-400">
                    <Badge>{patternName(hub.pattern)}</Badge>
                    <span>{t('player.lobby.players_count', { count: hub.playerCount, max: hub.maxPlayers })}</span>
                    <CoinAmount value={hub.stake} className="text-amber-200" />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <aside className="space-y-6">
        {invites.length > 0 && (
          <Panel className="hidden p-4 sm:p-5 lg:block">
            <PanelHeader title={t('player.invites.title')} />
            <div className="mt-4">
              <InvitesList />
            </div>
          </Panel>
        )}
        <OnlinePlayers />
      </aside>

      <JoinHubDialog
        target={joinTarget}
        onClose={() => setJoinTarget(null)}
        onJoined={() => {
          if (joinTarget?.kind === 'code') setCode('');
        }}
      />

      {config && (
        <CreateHubDialog
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          config={config}
          spendable={spendable}
          hubs={hubs}
          initialStake={filter === 'all' ? null : filter}
          busy={busy === 'create'}
          onCreate={create}
        />
      )}
    </div>
  );
};

export const FilterChip: React.FC<{
  active: boolean;
  onClick: () => void;
  label: React.ReactNode;
  meta: string;
  warn?: boolean;
  ariaLabel?: string;
}> = ({ active, onClick, label, meta, warn, ariaLabel }) => (
  <button
    type="button"
    role="radio"
    aria-checked={active}
    aria-label={ariaLabel}
    onClick={onClick}
    className={cx(
      'flex shrink-0 items-center gap-2 rounded-full py-1.5 pr-2 pl-3 text-sm font-semibold ring-1 transition',
      active ? 'bg-amber-400 text-gray-950 ring-amber-400' : 'bg-white/[0.04] text-gray-200 ring-white/10 hover:ring-amber-400/50',
    )}
  >
    {label}
    <span
      className={cx(
        'rounded-full px-1.5 py-0.5 font-mono text-[11px]',
        active ? 'bg-gray-950/15 text-gray-900' : warn ? 'bg-rose-500/20 text-rose-200' : 'bg-white/10 text-gray-400',
      )}
    >
      {meta}
    </span>
  </button>
);

export default Lobby;
