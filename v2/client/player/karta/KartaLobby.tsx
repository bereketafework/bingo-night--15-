// The Karta lobby: open a table online or play the computer, continue a game on
// this device, answer invitations, sit down at an open table (filtered by game)
// or a friend's table by code, and invite someone who is online.
import React, { useMemo, useState } from 'react';
import type { KartaMode } from '../../../shared/karta/rules';
import { KARTA_MODES } from '../../../shared/karta/rules';
import type { KartaTableSummary } from '../../../shared/karta/table';
import type { OnlinePlayer } from '../../../shared/types';
import { Badge, Button, EmptyState, Panel, PanelHeader, cx } from '../../../../components/ui';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { kartaApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { FilterChip } from '../Lobby';
import { OnlineDot, useAction } from '../shared';
import { BookIcon, CpuIcon, GlobeIcon, PeopleIcon } from '../dama/parts';
import { PlayingCard } from './cards';
import KartaInvites from './KartaInvites';
import type { LocalKarta } from './local';
import { KartaGlyph, RulesSummary, StakeTag, prizeFor } from './parts';
import type { SetupKind } from './SetupDialog';

const KartaLobby: React.FC<{
  /** A game against the computer on this device that is not finished yet. */
  resume: LocalKarta | null;
  onResume: () => void;
  onSetup: (kind: SetupKind, invite?: { id: string; name: string }) => void;
  onRules: () => void;
}> = ({ resume, onResume, onSetup, onRules }) => {
  const { t, language } = useV2Text();
  const { karta, player, online, wallet, config, setKartaTable } = useV2();
  const { run, busy } = useAction();
  const [code, setCode] = useState('');
  const [filter, setFilter] = useState<'all' | KartaMode>('all');

  const open = karta.open.filter((table) => table.owner.id !== player?.id);
  const shown = filter === 'all' ? open : open.filter((table) => table.mode === filter);
  const spendable = wallet?.spendable ?? 0;
  const coinTables = !!config?.kartaStakesEnabled;
  const others = useMemo(() => {
    const rank = (p: OnlinePlayer) => (p.karta === 'idle' ? 0 : 1);
    return online.filter((p) => p.id !== player?.id).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [online, player?.id]);

  const join = (idOrCode: string, key: string) =>
    run(key, async () => {
      setKartaTable(await kartaApi.join(idOrCode));
      setCode('');
    });
  const codeValid = /^[A-Za-z0-9]{6}$/.test(code.trim());

  const playCards: { kind: SetupKind; icon: React.ReactNode; title: string; desc: string; accent: string }[] = [
    { kind: 'online', icon: <GlobeIcon />, title: t('karta.play.online'), desc: t('karta.play.online_desc'), accent: 'from-emerald-400/20 text-emerald-300 ring-emerald-400/30' },
    { kind: 'computer', icon: <CpuIcon />, title: t('karta.play.computer'), desc: t('karta.play.computer_desc'), accent: 'from-sky-400/20 text-sky-300 ring-sky-400/30' },
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="flex items-baseline gap-2 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
              {t('karta.title')}
              {language !== 'am' && <span className="text-lg font-bold text-emerald-300/80">ካርታ</span>}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-gray-400">{t('karta.subtitle')}</p>
          </div>
          <Button variant="secondary" icon={<BookIcon />} onClick={onRules}>
            {t('karta.rules.button')}
          </Button>
        </div>

        {resume && (
          <button
            type="button"
            onClick={onResume}
            className="group flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r from-emerald-400/15 via-emerald-400/5 to-transparent p-3.5 text-left ring-1 ring-emerald-400/40 transition hover:ring-emerald-400/70 sm:gap-4 sm:p-4"
          >
            <span className="relative h-12 w-16 shrink-0 text-[8px]" aria-hidden="true">
              <span className="absolute top-0.5 left-0 -rotate-12">
                <PlayingCard card={null} />
              </span>
              <span className="absolute top-0 left-3.5">
                <PlayingCard card={null} />
              </span>
              <span className="absolute top-0.5 left-7 rotate-12">
                <PlayingCard card={null} />
              </span>
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-base font-bold text-white sm:text-lg">{t('karta.play.resume')}</p>
              <p className="truncate text-xs text-gray-300 sm:text-sm">
                {t('karta.play.resume_desc', { mode: t(`karta.mode.${resume.rules.mode}`), count: resume.names.length - 1, round: resume.state.round })}
              </p>
            </div>
            <span className="shrink-0 rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-bold text-gray-950 transition group-hover:bg-emerald-300">{t('karta.play.continue')}</span>
          </button>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {playCards.map((card) => (
            <button
              key={card.kind}
              type="button"
              onClick={() => onSetup(card.kind)}
              className="group relative flex flex-col overflow-hidden rounded-2xl bg-gray-900/70 p-4 text-left ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:ring-white/25"
            >
              <span className={cx('grid size-11 place-items-center rounded-xl bg-gradient-to-br to-transparent ring-1 [&_svg]:size-6', card.accent)}>{card.icon}</span>
              <span className="mt-3 font-display text-base font-bold text-white">{card.title}</span>
              <span className="mt-1 text-sm text-gray-400">{card.desc}</span>
              <span className="pointer-events-none absolute -right-3 -bottom-4 flex text-[11px] opacity-30 transition group-hover:opacity-60" aria-hidden="true">
                <PlayingCard card={card.kind === 'online' ? 13 + 12 : 104} className="rotate-12" />
              </span>
            </button>
          ))}
        </div>

        {coinTables ? (
          <div className="flex flex-col gap-2 rounded-xl bg-amber-400/[0.07] p-3 text-sm text-amber-50 ring-1 ring-amber-400/20 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex items-center gap-2">
              <CoinIcon className="size-6 shrink-0" />
              {t('karta.coins.hint', { fee: config?.houseFeePercent ?? 0 })}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-gray-300">
              {t('dama.stake.balance')} <CoinAmount value={spendable} className="text-white" />
            </span>
          </div>
        ) : (
          config && <p className="rounded-xl bg-white/[0.03] px-3 py-2 text-xs text-gray-400 ring-1 ring-white/5">{t('karta.coins.off')}</p>
        )}

        {karta.invites.length > 0 && (
          <Panel className="p-4 sm:p-5">
            <h2 className="mb-3 font-display text-base font-bold text-white">{t('karta.invites.title')}</h2>
            <KartaInvites />
          </Panel>
        )}

        <Panel className="p-4 sm:p-5">
          <PanelHeader
            title={
              <>
                {t('karta.open.title')} <span className="text-gray-500">({open.length})</span>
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
                  placeholder={t('karta.code.placeholder')}
                  aria-label={t('karta.code.placeholder')}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 w-32 rounded-lg bg-black/30 px-3 font-mono text-sm tracking-widest text-gray-100 uppercase ring-1 ring-white/10 placeholder:font-sans placeholder:tracking-normal placeholder:normal-case placeholder:text-gray-500 focus:ring-2 focus:ring-amber-400 focus:outline-none"
                />
                <Button type="submit" size="sm" variant="secondary" disabled={!codeValid || busy !== null} loading={busy === 'code'}>
                  {t('karta.code.join')}
                </Button>
              </form>
            }
          />
          {open.length > 0 && (
            <div className="-mx-1 mt-4 flex gap-2 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label={t('karta.setup.game')}>
              <FilterChip active={filter === 'all'} onClick={() => setFilter('all')} label={t('karta.filter.all')} meta={String(open.length)} />
              {KARTA_MODES.map((mode) => (
                <FilterChip
                  key={mode}
                  active={filter === mode}
                  onClick={() => setFilter(mode)}
                  label={t(`karta.mode.${mode}`)}
                  meta={String(open.filter((table) => table.mode === mode).length)}
                />
              ))}
            </div>
          )}
          {shown.length === 0 ? (
            <EmptyState icon={<KartaGlyph className="size-7" />} title={t('karta.open.empty')} description={t('karta.open.empty_hint')} className="py-8" />
          ) : (
            <ul className="mt-4 grid gap-2 xl:grid-cols-2">
              {shown.map((table) => (
                <OpenTableRow key={table.id} table={table} busy={busy} spendable={spendable} onJoin={() => join(table.id, table.id)} />
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <aside className="min-w-0 space-y-5">
        <Panel className="p-4 sm:p-5">
          <PanelHeader icon={<PeopleIcon />} title={t('karta.online.title')} />
          {others.length === 0 ? (
            <p className="mt-4 rounded-lg bg-white/[0.03] px-3 py-4 text-center text-sm text-gray-500">{t('karta.online.empty')}</p>
          ) : (
            <ul className="mt-3 max-h-[24rem] space-y-1 overflow-y-auto pr-1">
              {others.map((p) => (
                <li key={p.id} className="flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-white/[0.04]">
                  <OnlineDot online />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-100">{p.name}</span>
                  {p.karta === 'idle' ? (
                    <Button size="sm" variant="secondary" onClick={() => onSetup('online', { id: p.id, name: p.name })}>
                      {t('karta.online.invite')}
                    </Button>
                  ) : (
                    <Badge tone={p.karta === 'playing' ? 'amber' : 'blue'}>{t(p.karta === 'playing' ? 'karta.online.playing' : 'karta.online.waiting')}</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="p-4 sm:p-5">
          <div className="space-y-3">
            {KARTA_MODES.map((mode) => (
              <div key={mode} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/5">
                <p className="text-sm font-bold text-white">
                  {t(`karta.mode.${mode}`)} <span className="font-medium text-amber-200/80">· {t(`karta.mode.${mode}_players`)}</span>
                </p>
                <p className="mt-1 text-xs text-gray-400">{t(`karta.mode.${mode}_desc`)}</p>
              </div>
            ))}
          </div>
          <Button size="sm" variant="ghost" className="mt-3 w-full" icon={<BookIcon />} onClick={onRules}>
            {t('karta.rules.button')}
          </Button>
        </Panel>
      </aside>
    </div>
  );
};

const OpenTableRow: React.FC<{ table: KartaTableSummary; busy: string | null; spendable: number; onJoin: () => void }> = ({ table, busy, spendable, onJoin }) => {
  const { t, ago, coins } = useV2Text();
  const short = table.stake > 0 && spendable < table.stake;
  return (
    <li className={cx('flex items-center gap-3 rounded-xl p-3 ring-1', table.stake > 0 ? 'bg-amber-400/[0.04] ring-amber-400/15' : 'bg-white/[0.03] ring-white/5')}>
      <KartaGlyph className="size-9 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-white">
          <span className="truncate">{t('karta.open.by', { name: table.owner.name })}</span>
          <StakeTag stake={table.stake} className="shrink-0" />
        </p>
        <p className="text-xs text-gray-400">
          {t('karta.open.seats', { taken: table.players.length, total: table.seats })}
          {table.stake > 0 && <> · {t('dama.stake.winner_takes', { amount: coins(prizeFor(table.stake, table.seats, table.feeBps)) })}</>}
          {table.expiresAt && <> · {t('karta.open.closes', { when: ago(table.expiresAt) })}</>}
        </p>
        <RulesSummary rules={table.rules} turnSeconds={table.turnSeconds} className="mt-1.5" />
      </div>
      <Button
        size="sm"
        variant="primary"
        onClick={onJoin}
        loading={busy === table.id}
        disabled={busy !== null || short}
        title={short ? t('player.lobby.need_coins', { amount: table.stake }) : undefined}
      >
        {t('karta.open.join')}
      </Button>
    </li>
  );
};

export default KartaLobby;
