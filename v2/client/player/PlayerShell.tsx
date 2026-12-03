import React, { useEffect, useRef, useState } from 'react';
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
  const { ready, status, wallet, currentHub, invites, player } = useV2();
  const [tab, setTab] = useState<Tab>('play');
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
      setTab('play');
      setInvitesOpen(false);
    }
    previousHub.current = hubId;
  }, [hubId]);

  const actionable = invites.filter((i) => (i.kind === 'invite' && i.playerId === player?.id) || (i.kind === 'request' && i.playerId !== player?.id));
  const inLiveHub = currentHub && (currentHub.status === 'waiting' || currentHub.status === 'running');
  const tabLabel = (item: Tab) => (item === 'play' ? (inLiveHub ? t('player.nav.game') : t('player.nav.lobby')) : t(`player.nav.${item}`));

  return (
    <div className="min-h-dvh pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-gray-950/85 backdrop-blur-lg">
        <div className="mx-auto flex h-16 max-w-[110rem] items-center gap-2 px-3 sm:gap-3 sm:px-6">
          <button type="button" onClick={() => setTab('play')} className="flex min-w-0 items-center gap-2.5" aria-label={t('player.nav.lobby')}>
            <BrandMark />
            <span className="hidden truncate font-display text-lg font-extrabold tracking-tight text-white lg:block">{t('app.name')}</span>
          </button>

          {status !== 'open' && ready && (
            <span className="flex items-center gap-1.5 rounded-full bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/25" role="status">
              <span className="size-2 animate-pulse rounded-full bg-amber-400" />
              <span className="hidden sm:inline">{t('player.shell.reconnecting')}</span>
            </span>
          )}

          <nav aria-label={t('player.nav.label')} className="ml-4 hidden items-center gap-1 md:flex">
            {TABS.map((item) => (
              <button
                key={item}
                type="button"
                aria-current={tab === item ? 'page' : undefined}
                onClick={() => setTab(item)}
                className={cx(
                  'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors [&_svg]:size-4',
                  tab === item ? 'bg-white/10 text-white' : 'text-gray-400 hover:bg-white/5 hover:text-gray-200',
                )}
              >
                {item === 'play' && inLiveHub ? <GamepadIcon /> : TAB_ICONS[item]}
                {tabLabel(item)}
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
              {actionable.length > 0 && (
                <span className="pointer-events-none absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white">
                  {actionable.length}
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
          <div key={tab} className="animate-fade-in">
            {tab === 'play' && (currentHub ? <HubRoom hub={currentHub} /> : <Lobby onOpenWallet={() => setTab('wallet')} />)}
            {tab === 'cards' && <MyCards />}
            {tab === 'wallet' && <Wallet />}
            {tab === 'history' && <History />}
            {tab === 'profile' && <Profile onLogout={() => setConfirmLogout(true)} />}
          </div>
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
            {item === 'play' && inLiveHub ? <GamepadIcon /> : TAB_ICONS[item]}
            <span className="max-w-full truncate px-1">{tabLabel(item)}</span>
            {item === 'play' && inLiveHub && tab !== 'play' && <span className="absolute top-2 right-[30%] size-2 rounded-full bg-emerald-400" />}
          </button>
        ))}
      </nav>

      <Modal open={invitesOpen} onClose={() => setInvitesOpen(false)} title={t('player.invites.title')}>
        <div className="p-5 sm:p-6">
          <h2 className="pr-8 font-display text-lg font-bold text-white">{t('player.invites.title')}</h2>
          <div className="mt-4">
            <InvitesList showEmpty />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmLogout}
        title={t('player.shell.logout')}
        message={inLiveHub ? t('player.shell.logout_in_game') : t('player.shell.logout_confirm')}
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
