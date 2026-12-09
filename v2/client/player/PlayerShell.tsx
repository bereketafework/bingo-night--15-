import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import LanguageSwitcher from '../../../components/LanguageSwitcher';
import { BrandMark } from '../../../components/TopBar';
import { GamepadIcon, LogoutIcon } from '../../../components/icons';
import { ConfirmDialog, IconButton, Modal, cx } from '../../../components/ui';
import { CoinLoader } from '../components/CoinSpinner';
import { useV2Text } from '../i18n';
import { useV2 } from '../realtime';
import { CoinAmount } from '../components/Coin';
import { BellIcon, CardsIcon, ClockIcon, HomeIcon, UserIcon, WalletIcon } from './icons';
import { useNotificationToasts } from './useNotificationToasts';
import Lobby from './Lobby';
import HubRoom from './hub/HubRoom';
import Wallet from './wallet/Wallet';
import History from './History';
import Profile from './Profile';
import InvitesList from './InvitesList';
import MyCards from './cards/MyCards';
import { savedCardsStore } from './cards/savedCardsStore';
import { useLeaveGuard, usePersistentState } from '../../../hooks';
import AppErrorBoundary from '../../../components/AppErrorBoundary';
import GameSwitcher, { type GameKind } from './GameSwitcher';
import DamaChallenges from './dama/DamaChallenges';
import { CapDefs } from './dama/Cap';
import KartaInvites from './karta/KartaInvites';

// Dama's board, rules engine and computer opponent load the first time Dama is opened.
const DamaHome = lazy(() => import('./dama/DamaHome'));
// The same for Karta's cards, rules engine and computer players.
const KartaHome = lazy(() => import('./karta/KartaHome'));

export type Tab = 'play' | 'cards' | 'wallet' | 'history' | 'profile';

const TAB_ICONS: Record<Tab, React.ReactNode> = {
  play: <HomeIcon />,
  cards: <CardsIcon />,
  wallet: <WalletIcon />,
  history: <ClockIcon />,
  profile: <UserIcon />,
};

const TABS: Tab[] = ['play', 'cards', 'wallet', 'history', 'profile'];

const PlayerShell: React.FC<{ onLogout: () => Promise<void> }> = ({ onLogout }) => {
  const { t } = useV2Text();
  const { ready, status, wallet, currentHub, invites, player, dama, karta } = useV2();
  const [tab, setTab] = useState<Tab>('play');
  const [game, setGame] = usePersistentState<GameKind>('bingo_v2_game', 'bingo');
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  useNotificationToasts();
  // Saved cards belong to this session's player: forget them on sign-out.
  useEffect(() => () => savedCardsStore.reset(), []);

  // Entering a hub (create, join, accepted invite) always brings the game into view.
  const hubId = currentHub?.id ?? null;
  const previousHub = useRef<string | null>(hubId);
  useEffect(() => {
    if (hubId && hubId !== previousHub.current) {
      setGame('bingo');
      setTab('play');
      setInvitesOpen(false);
    }
    previousHub.current = hubId;
  }, [hubId, setGame]);

  // The same for a Dama match (opened, joined, accepted challenge, rematch).
  const damaMatch = dama.current;
  const damaLiveId = damaMatch && (damaMatch.status === 'waiting' || damaMatch.status === 'active') ? damaMatch.id : null;
  const previousDama = useRef<string | null>(damaLiveId);
  useEffect(() => {
    if (damaLiveId && damaLiveId !== previousDama.current) {
      setGame('dama');
      setTab('play');
      setInvitesOpen(false);
    }
    previousDama.current = damaLiveId;
  }, [damaLiveId, setGame]);

  // And for a Karta table I sit at (opened, joined, accepted invitation, play again).
  const kartaTable = karta.current;
  const kartaSeat = kartaTable?.players.find((p) => p.playerId === player?.id);
  const kartaLiveId =
    kartaTable && kartaSeat && !kartaSeat.left && (kartaTable.status === 'waiting' || kartaTable.status === 'active') ? kartaTable.id : null;
  const previousKarta = useRef<string | null>(kartaLiveId);
  useEffect(() => {
    if (kartaLiveId && kartaLiveId !== previousKarta.current) {
      setGame('karta');
      setTab('play');
      setInvitesOpen(false);
    }
    previousKarta.current = kartaLiveId;
  }, [kartaLiveId, setGame]);

  const actionable = invites.filter((i) => (i.kind === 'invite' && i.playerId === player?.id) || (i.kind === 'request' && i.playerId !== player?.id));
  const inLiveHub = currentHub && (currentHub.status === 'waiting' || currentHub.status === 'running');
  // Ask before a reload or closing the tab drops me out of a game in play: numbers keep
  // being called, Dama clocks and Karta turn timers keep running while the page loads again.
  const playingBingo = currentHub?.status === 'running' && currentHub.me?.status === 'active';
  const playingDama = damaMatch?.status === 'active' && !!damaMatch.me;
  const playingKarta = kartaTable?.status === 'active' && !!kartaSeat && !kartaSeat.left;
  useLeaveGuard(playingBingo || playingDama || playingKarta);
  const bell = actionable.length + dama.challenges.length + karta.invites.length;
  const liveHere = game === 'dama' ? !!damaLiveId : game === 'karta' ? !!kartaLiveId : !!inLiveHub;
  const gameName = game === 'dama' ? t('game.dama') : game === 'karta' ? t('game.karta') : t('player.nav.lobby');
  const tabLabel = (item: Tab) => (item === 'play' ? (liveHere ? t('player.nav.game') : gameName) : t(`player.nav.${item}`));
  const switcher = (
    <GameSwitcher
      value={game}
      onChange={(next) => {
        setGame(next);
        setTab('play');
      }}
      alerts={{ bingo: !!inLiveHub, dama: !!damaLiveId || dama.challenges.length > 0, karta: !!kartaLiveId || karta.invites.length > 0 }}
    />
  );

  return (
    <div className="min-h-dvh pb-20 md:pb-0">
      <CapDefs />
      <header className="sticky top-0 z-30 border-b border-white/5 bg-gray-950/85 backdrop-blur-lg">
        <div className="mx-auto flex h-16 max-w-[110rem] items-center gap-2 px-3 sm:gap-3 sm:px-6">
          <button type="button" onClick={() => setTab('play')} className="flex min-w-0 items-center gap-2.5" aria-label={t('player.nav.lobby')}>
            <BrandMark />
            <span className="hidden truncate font-display text-lg font-extrabold tracking-tight text-white 2xl:block">{t('app.name')}</span>
          </button>

          <div className="ml-1 sm:ml-2">{switcher}</div>

          {status !== 'open' && ready && (
            <span className="flex items-center gap-1.5 rounded-full bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/25" role="status">
              <span className="size-2 animate-pulse rounded-full bg-amber-400" />
              <span className="hidden sm:inline">{t('player.shell.reconnecting')}</span>
            </span>
          )}

          <nav aria-label={t('player.nav.label')} className="ml-2 hidden items-center gap-1 md:flex xl:ml-4">
            {TABS.map((item) => (
              <button
                key={item}
                type="button"
                aria-current={tab === item ? 'page' : undefined}
                aria-label={tabLabel(item)}
                title={tabLabel(item)}
                onClick={() => setTab(item)}
                className={cx(
                  'flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold transition-colors xl:px-3 [&_svg]:size-4',
                  tab === item ? 'bg-white/10 text-white' : 'text-gray-400 hover:bg-white/5 hover:text-gray-200',
                )}
              >
                {item === 'play' && liveHere ? <GamepadIcon /> : TAB_ICONS[item]}
                <span className="hidden xl:inline">{tabLabel(item)}</span>
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            {wallet && (
              <button
                type="button"
                onClick={() => setTab('wallet')}
                className="flex h-9 items-center rounded-lg bg-amber-400/10 px-2.5 ring-1 ring-amber-400/25 transition hover:bg-amber-400/15"
                aria-label={t('player.shell.balance_label', { amount: wallet.spendable })}
              >
                <CoinAmount value={wallet.spendable} className="text-sm text-amber-200" />
              </button>
            )}
            <div className="relative">
              <IconButton
                size="sm"
                variant="ghost"
                label={t('player.shell.invites')}
                icon={<BellIcon />}
                onClick={() => setInvitesOpen(true)}
              />
              {bell > 0 && (
                <span className="pointer-events-none absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white">
                  {bell}
                </span>
              )}
            </div>
            <LanguageSwitcher className="hidden sm:flex" />
            <IconButton size="sm" variant="ghost" label={t('player.shell.logout')} icon={<LogoutIcon />} onClick={() => setConfirmLogout(true)} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[110rem] px-3 py-5 sm:px-6 lg:py-8">
        {!ready ? (
          <CoinLoader size="lg" className="py-24" label={t('player.shell.connecting')} />
        ) : (
          // A crash in one tab shows a card there; the header and navigation keep working.
          <AppErrorBoundary inline resetKey={`${tab}:${game}`}>
            <div key={tab} className="animate-fade-in">
              {tab === 'play' &&
                (game === 'dama' ? (
                  <Suspense fallback={<CoinLoader size="lg" className="py-24" label={t('player.shell.connecting')} />}>
                    <DamaHome />
                  </Suspense>
                ) : game === 'karta' ? (
                  <Suspense fallback={<CoinLoader size="lg" className="py-24" label={t('player.shell.connecting')} />}>
                    <KartaHome />
                  </Suspense>
                ) : currentHub ? (
                  <HubRoom hub={currentHub} />
                ) : (
                  <Lobby onOpenWallet={() => setTab('wallet')} />
                ))}
              {tab === 'cards' && <MyCards />}
              {tab === 'wallet' && <Wallet />}
              {tab === 'history' && <History game={game} />}
              {tab === 'profile' && <Profile onLogout={() => setConfirmLogout(true)} />}
            </div>
          </AppErrorBoundary>
        )}
      </main>

      {/* Bottom navigation on phones */}
      <nav
        aria-label={t('player.nav.label')}
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-white/10 bg-gray-950/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
      >
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            aria-current={tab === item ? 'page' : undefined}
            onClick={() => setTab(item)}
            className={cx(
              'relative flex h-16 min-w-0 flex-col items-center justify-center gap-1 text-[11px] font-semibold [&_svg]:size-5',
              tab === item ? 'text-amber-300' : 'text-gray-400',
            )}
          >
            {item === 'play' && liveHere ? <GamepadIcon /> : TAB_ICONS[item]}
            <span className="max-w-full truncate px-1">{tabLabel(item)}</span>
            {item === 'play' && liveHere && tab !== 'play' && <span className="absolute top-2 right-[30%] size-2 rounded-full bg-emerald-400" />}
          </button>
        ))}
      </nav>

      <Modal open={invitesOpen} onClose={() => setInvitesOpen(false)} title={t('player.invites.title')}>
        <div className="p-5 sm:p-6">
          <h2 className="pr-8 font-display text-lg font-bold text-white">{t('player.invites.title')}</h2>
          {dama.challenges.length > 0 && (
            <section className="mt-4">
              <h3 className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('dama.challenges.title')}</h3>
              <DamaChallenges />
            </section>
          )}
          {karta.invites.length > 0 && (
            <section className="mt-4">
              <h3 className="mb-2 text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('karta.invites.title')}</h3>
              <KartaInvites onJoined={() => setInvitesOpen(false)} />
            </section>
          )}
          <div className="mt-4">
            <InvitesList showEmpty={dama.challenges.length === 0 && karta.invites.length === 0} />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmLogout}
        title={t('player.shell.logout')}
        message={inLiveHub || damaLiveId || kartaLiveId ? t('player.shell.logout_in_game') : t('player.shell.logout_confirm')}
        confirmLabel={t('player.shell.logout')}
        cancelLabel={t('common.cancel')}
        tone="primary"
        onCancel={() => setConfirmLogout(false)}
        onConfirm={async () => {
          await onLogout();
          setConfirmLogout(false);
        }}
      />
    </div>
  );
};

export default PlayerShell;
