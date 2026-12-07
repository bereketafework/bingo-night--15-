// The Dama lobby: start a game (online, against the computer, or pass and play),
// answer challenges, join open matches (free or for coins, filtered by stake like
// the bingo lobby) or a friend's code, and challenge someone who is online.
// Coin matches use the same wallet as bingo.
import React, { useMemo, useState } from 'react';
import type { DamaMatchSummary } from '../../../shared/dama/match';
import type { OnlinePlayer } from '../../../shared/types';
import { Badge, Button, EmptyState, Panel, PanelHeader, cx } from '../../../../components/ui';
import { damaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { OnlineDot, useAction } from '../shared';
import { FilterChip } from '../Lobby';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { splitPot } from '../../../shared/config';
import { MiniCap } from './Cap';
import DamaChallenges, { sideForJoiner } from './DamaChallenges';
import type { LocalGame } from './engine';
import { BookIcon, CpuIcon, GlobeIcon, PeopleIcon, RulesSummary, StakeTag, sideName } from './parts';
import type { SetupKind } from './SetupDialog';

const DamaLobby: React.FC<{
  /** A game on this device that is not finished yet. */
  resume: { game: LocalGame; moves: number } | null;
  onResume: () => void;
  onSetup: (kind: SetupKind, opponent?: { id: string; name: string }) => void;
  onRules: () => void;
}> = ({ resume, onResume, onSetup, onRules }) => {
  const { t, language, coins } = useV2Text();
  const { dama, player, online, wallet, config, setDamaMatch } = useV2();
  const { run, busy } = useAction();
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState<'all' | number>('all');

  const open = dama.open.filter((m) => m.owner.id !== player?.id);
  const spendable = wallet?.spendable ?? 0;
  const coinMatches = !!config?.damaStakesEnabled;
  // Stake chips: free, the configured amounts, and any other stake an open match uses.
  const stakes = useMemo(() => {
    const set = new Set<number>([0, ...(coinMatches ? (config?.stakeOptions ?? []) : [])]);
    for (const m of open) set.add(m.stake);
    return [...set].sort((a, b) => a - b);
  }, [coinMatches, config?.stakeOptions, open]);
  const shown = filter === 'all' ? open : open.filter((m) => m.stake === filter);
  const others = useMemo(() => {
    const rank = (p: OnlinePlayer) => (p.dama === 'idle' ? 0 : 1);
    return online.filter((p) => p.id !== player?.id).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [online, player?.id]);

  const join = (idOrCode: string, key: string) =>
    run(key, async () => {
      setDamaMatch(await damaApi.join(idOrCode));
      setCode('');
    });
  const codeValid = /^[A-Za-z0-9]{6}$/.test(code.trim());

  const playCards: { kind: SetupKind; icon: React.ReactNode; title: string; desc: string; accent: string }[] = [
    { kind: 'online', icon: <GlobeIcon />, title: t('dama.play.online'), desc: t('dama.play.online_desc'), accent: 'from-amber-400/20 text-amber-300 ring-amber-400/30' },
    { kind: 'computer', icon: <CpuIcon />, title: t('dama.play.computer'), desc: t('dama.play.computer_desc'), accent: 'from-sky-400/20 text-sky-300 ring-sky-400/30' },
    { kind: 'local', icon: <PeopleIcon />, title: t('dama.play.local'), desc: t('dama.play.local_desc'), accent: 'from-emerald-400/20 text-emerald-300 ring-emerald-400/30' },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-baseline gap-2 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {t('dama.title')}
              {language !== 'am' && <span className="text-lg font-bold text-amber-300/80">ዳማ</span>}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-gray-400">{t('dama.subtitle')}</p>
          </div>
          <Button variant="secondary" icon={<BookIcon />} onClick={onRules}>
            {t('dama.rules.title')}
          </Button>
        </div>

        {resume && (
          <button
            type="button"
            onClick={onResume}
            className="group flex w-full items-center gap-4 rounded-2xl bg-gradient-to-r from-amber-400/15 via-amber-400/5 to-transparent p-4 text-left ring-1 ring-amber-400/40 transition hover:ring-amber-400/70"
          >
            <div className="flex -space-x-3">
              <MiniCap side="light" className="size-10" />
              <MiniCap side="dark" className="size-10" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-lg font-bold text-white">{t('dama.play.resume')}</p>
              <p className="truncate text-sm text-gray-300">
                {t('dama.play.resume_desc', {
                  mode: t(`dama.mode.${resume.game.setup.rules.mode}`),
                  opponent:
                    resume.game.setup.kind === 'computer'
                      ? t('dama.computer_level', { level: t(`dama.level.${resume.game.setup.level}`) })
                      : t('dama.play.friend'),
                  move: resume.moves + 1,
                })}
              </p>
            </div>
            <span className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-bold text-gray-950 transition group-hover:bg-amber-300">
              {t('dama.play.continue')}
            </span>
          </button>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          {playCards.map((card) => (
            <button
              key={card.kind}
              type="button"
              onClick={() => onSetup(card.kind)}
              className="group relative flex flex-col overflow-hidden rounded-2xl bg-gray-900/70 p-4 text-left ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:ring-white/25"
            >
              <span className={cx('grid size-11 place-items-center rounded-xl bg-gradient-to-br to-transparent ring-1 [&_svg]:size-6', card.accent)}>
                {card.icon}
              </span>
              <span className="mt-3 font-display text-base font-bold text-white">{card.title}</span>
              <span className="mt-1 text-sm text-gray-400">{card.desc}</span>
            </button>
          ))}
        </div>

        {coinMatches && (
          <div className="flex flex-col gap-2 rounded-xl bg-amber-400/[0.07] p-3 text-sm text-amber-50 ring-1 ring-amber-400/20 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-center gap-2">
              <CoinIcon className="size-6 shrink-0" />
              {t('dama.stake.lobby_hint', { fee: config?.houseFeePercent ?? 0 })}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-gray-300">
              {t('dama.stake.balance')} <CoinAmount value={spendable} className="text-white" />
            </span>
          </div>
        )}

        {dama.challenges.length > 0 && (
          <Panel className="p-4 sm:p-5">
            <h2 className="mb-3 font-display text-base font-bold text-white">{t('dama.challenges.title')}</h2>
            <DamaChallenges />
          </Panel>
        )}

        <Panel className="p-4 sm:p-5">
          <PanelHeader
            title={
              <>
                {t('dama.open.title')} <span className="text-gray-500">({open.length})</span>
              </>
            }
            actions={
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (codeValid) join(code.trim().toUpperCase(), 'code');
                }}
              >
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase())}
                  placeholder={t('dama.code.placeholder')}
                  aria-label={t('dama.code.label')}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 w-32 rounded-lg bg-black/30 px-3 font-mono text-sm tracking-widest text-gray-100 uppercase ring-1 ring-white/10 placeholder:font-sans placeholder:tracking-normal placeholder:normal-case placeholder:text-gray-500 focus:ring-2 focus:ring-amber-400 focus:outline-none"
                />
                <Button type="submit" size="sm" variant="secondary" disabled={!codeValid || busy !== null} loading={busy === 'code'}>
                  {t('dama.code.join')}
                </Button>
              </form>
            }
          />
          {stakes.length > 1 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('player.lobby.filter_stake')}</p>
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap" role="radiogroup" aria-label={t('player.lobby.filter_stake')}>
                <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} label={t('common.all')} meta={String(open.length)} />
                {stakes.map((stake) => (
                  <FilterChip
                    key={stake}
                    active={filter === stake}
                    onClick={() => setFilter(stake)}
                    label={
                      stake === 0 ? (
                        t('dama.stake.free')
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <CoinIcon className="size-4" />
                          {coins(stake)}
                        </span>
                      )
                    }
                    meta={String(open.filter((m) => m.stake === stake).length)}
                  />
                ))}
              </div>
            </div>
          )}
          {shown.length === 0 ? (
            <EmptyState
              icon={<MiniCap side="dark" className="size-7" />}
              title={open.length === 0 ? t('dama.open.empty') : t('dama.open.empty_filter')}
              description={
                filter !== 'all' && filter > 0 ? t('dama.open.empty_filter_hint', { amount: coins(filter) }) : t('dama.open.empty_hint')
              }
              className="py-8"
            />
          ) : (
            <ul className="mt-4 grid gap-2 xl:grid-cols-2">
              {shown.map((match) => (
                <OpenMatchRow key={match.id} match={match} busy={busy} spendable={spendable} onJoin={() => join(match.id, match.id)} />
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <aside className="min-w-0 space-y-5">
        <Panel className="p-4 sm:p-5">
          <PanelHeader icon={<PeopleIcon />} title={t('dama.online.title')} description={t('dama.online.hint')} />
          {others.length === 0 ? (
            <p className="mt-4 rounded-lg bg-white/[0.03] px-3 py-4 text-center text-sm text-gray-500">{t('dama.online.empty')}</p>
          ) : (
            <ul className="mt-3 max-h-[24rem] space-y-1 overflow-y-auto pr-1">
              {others.map((p) => (
                <li key={p.id} className="flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-white/[0.04]">
                  <OnlineDot online />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-100">{p.name}</span>
                  {p.dama === 'idle' ? (
                    <Button size="sm" variant="secondary" onClick={() => onSetup('challenge', { id: p.id, name: p.name })} aria-label={t('dama.online.challenge_named', { name: p.name })}>
                      {t('dama.online.challenge')}
                    </Button>
                  ) : (
                    <Badge tone={p.dama === 'playing' ? 'amber' : 'blue'}>{t(p.dama === 'playing' ? 'dama.online.in_match' : 'dama.online.waiting')}</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="p-4 sm:p-5">
          <h2 className="font-display text-base font-bold text-white">{t('dama.rules.modes_title')}</h2>
          <div className="mt-3 space-y-3">
            {(['egiregna', 'tankegna'] as const).map((mode) => (
              <div key={mode} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/5">
                <p className="text-sm font-bold text-white">
                  {t(`dama.mode.${mode}`)} <span className="font-medium text-amber-200/80">· {t(`dama.mode.${mode}_meaning`)}</span>
                </p>
                <p className="mt-1 text-xs text-gray-400">{t(`dama.mode.${mode}_desc`)}</p>
              </div>
            ))}
          </div>
          <Button size="sm" variant="ghost" className="mt-3 w-full" icon={<BookIcon />} onClick={onRules}>
            {t('dama.rules.title')}
          </Button>
        </Panel>
      </aside>
    </div>
  );
};

const OpenMatchRow: React.FC<{ match: DamaMatchSummary; busy: string | null; spendable: number; onJoin: () => void }> = ({
  match,
  busy,
  spendable,
  onJoin,
}) => {
  const { t, ago, coins } = useV2Text();
  const side = sideForJoiner(match);
  const short = match.stake > 0 && spendable < match.stake;
  const prize = match.stake > 0 ? splitPot(match.stake * 2, match.feeBps, 1).prizeEach : 0;
  return (
    <li className={cx('flex items-center gap-3 rounded-xl p-3 ring-1', match.stake > 0 ? 'bg-amber-400/[0.04] ring-amber-400/15' : 'bg-white/[0.03] ring-white/5')}>
      <MiniCap side={side} className="size-9" />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-white">
          <span className="truncate">{t('dama.open.by', { name: match.owner.name })}</span>
          <StakeTag stake={match.stake} className="shrink-0" />
        </p>
        <p className="text-xs text-gray-400">
          {t('dama.open.you_play', { side: sideName(t, side) })}
          {match.stake > 0 && <> · {t('dama.stake.winner_takes', { amount: coins(prize) })}</>}
          {match.expiresAt && <> · {t('dama.open.closes', { when: ago(match.expiresAt) })}</>}
        </p>
        <RulesSummary rules={match.rules} timeControl={match.timeControl} options={match.options} className="mt-1.5" />
      </div>
      <Button
        size="sm"
        variant="primary"
        onClick={onJoin}
        loading={busy === match.id}
        disabled={busy !== null || short}
        title={short ? t('player.lobby.need_coins', { amount: match.stake }) : undefined}
      >
        {t('dama.open.join')}
      </Button>
    </li>
  );
};

export default DamaLobby;
