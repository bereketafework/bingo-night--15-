import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { HubDetail } from '../../../shared/types';
import { initialMarks, marksFromCalls, speak } from '../../../../services/gameLogic';
import { usePersistentState, useSessionState } from '../../../../hooks';
import { CallPanel, NumberBoard } from '../../../../components/NumberBoard';
import { GridIcon, VolumeOffIcon, VolumeUpIcon } from '../../../../components/icons';
import { Badge, Button, IconButton, Panel, SegmentedControl, cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { useCountdown, useV2 } from '../../realtime';
import { CoinAmount } from '../../components/Coin';
import { ShieldCheckIcon } from '../icons';
import { OnlineDot } from '../shared';
import { CardView, HubHeader } from './parts';

/** The game in progress: countdown, called numbers and my card. The server decides winners. */
const HubLive: React.FC<{ hub: HubDetail }> = ({ hub }) => {
  const { t, language } = useV2Text();
  const { player, clockOffset } = useV2();
  const [muted, setMuted] = usePersistentState('bingo_v2_muted', false);
  const [autoMark, setAutoMark] = usePersistentState('bingo_v2_auto_mark', true);
  // Kept for this tab, so an accidental reload does not wipe the marks made by hand.
  const [manualMarks, setManualMarks] = useSessionState<boolean[][]>(`bingo_v2_marks:${hub.id}`, initialMarks);
  const [showBoard, setShowBoard] = useState(true);

  const called = hub.called;
  const current = called.length ? called[called.length - 1] : null;
  const toStart = useCountdown(called.length === 0 ? hub.startsAt : null, clockOffset);
  const untilNext = useCountdown(hub.nextCallAt, clockOffset, 100);
  const nextProgress = hub.nextCallAt ? Math.min(1, Math.max(0, 1 - untilNext / hub.callIntervalMs)) : 0;

  // Speak each new number once (not the ones already called when the screen opened).
  const spoken = useRef(called.length);
  useEffect(() => {
    if (called.length > spoken.current && current !== null && !muted) speak(current, language);
    spoken.current = Math.max(spoken.current, called.length);
  }, [called.length, current, muted, language]);

  const autoMarks = useMemo(() => (hub.me ? marksFromCalls(hub.me.card, called) : initialMarks()), [hub.me, called]);
  const marks = autoMark ? autoMarks : manualMarks;
  const toggle = (row: number, col: number) =>
    setManualMarks((prev) => prev.map((r, ri) => r.map((cell, ci) => (ri === row && ci === col ? !cell : cell))));
  const missed = useMemo(() => {
    if (autoMark || !hub.me) return 0;
    let count = 0;
    autoMarks.forEach((row, r) => row.forEach((on, c) => on && !manualMarks[r][c] && count++));
    return count;
  }, [autoMark, autoMarks, manualMarks, hub.me]);

  const muteButton = (
    <IconButton
      label={muted ? t('player.live.unmute') : t('player.live.mute')}
      icon={muted ? <VolumeOffIcon /> : <VolumeUpIcon />}
      onClick={() => setMuted(!muted)}
      aria-pressed={muted}
    />
  );

  return (
    <div className="space-y-5">
      <HubHeader hub={hub} actions={muteButton} />

      {toStart > 0 && (
        <div className="flex flex-col items-center gap-2 rounded-2xl bg-amber-400/10 p-6 text-center ring-1 ring-amber-400/30" role="status" aria-live="polite">
          <p className="text-sm font-semibold tracking-widest text-amber-200 uppercase">{t('player.live.starting')}</p>
          <p className="font-display text-6xl font-black text-white tabular-nums">{Math.ceil(toStart / 1000)}</p>
        </div>
      )}

      <CallPanel compact called={called} current={current} className="sticky top-[4.5rem] z-20 lg:hidden" />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="mx-auto w-full max-w-xl space-y-3">
          {hub.me ? (
            <CardView
              name={player?.name ?? ''}
              card={hub.me.card}
              marks={marks}
              interactive={!autoMark}
              onToggle={toggle}
              tag={<Badge tone="amber">{t('common.you')}</Badge>}
            />
          ) : (
            <Panel className="p-6 text-center text-gray-400">{t('player.live.spectating')}</Panel>
          )}

          {/* Next call progress */}
          {hub.nextCallAt && called.length > 0 && (
            <div>
              <div className="flex justify-between text-xs text-gray-500">
                <span>{t('player.live.next_call')}</span>
                <span className="font-mono">{Math.ceil(untilNext / 1000)}s</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/5" aria-hidden="true">
                <div className="h-full rounded-full bg-amber-400/70" style={{ width: `${nextProgress * 100}%` }} />
              </div>
            </div>
          )}

          <div className="flex flex-col gap-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/10 sm:flex-row sm:items-center sm:justify-between">
            <SegmentedControl
              label={t('player.live.marking')}
              value={autoMark ? 'auto' : 'manual'}
              onChange={(value) => setAutoMark(value === 'auto')}
              options={[
                { value: 'auto', label: t('player.live.auto_mark') },
                { value: 'manual', label: t('player.live.manual_mark') },
              ]}
              className="sm:w-64"
            />
            {!autoMark && missed > 0 && <p className="text-xs text-amber-200">{t('player.live.missed', { count: missed })}</p>}
          </div>
          <p className="flex items-start gap-2 text-sm text-gray-400">
            <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-emerald-400" />
            {t('player.live.auto_check')}
          </p>
        </div>

        <aside className="space-y-4">
          <CallPanel called={called} current={current} className="hidden lg:flex" />
          <Panel className="p-4">
            <h2 className="text-sm font-semibold text-gray-300">{t('player.live.in_play', { count: hub.playerCount })}</h2>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-gray-400">
              {t('common.pot')} <CoinAmount value={hub.pot} className="text-amber-200" />
            </p>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {hub.players.map((p) => (
                <li key={p.id} className={cx('flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs', p.id === player?.id ? 'bg-amber-400/15 text-amber-100' : 'bg-white/5 text-gray-300')}>
                  <OnlineDot online={p.online} className="size-1.5" />
                  {p.name}
                </li>
              ))}
            </ul>
          </Panel>
          <Button className="w-full" icon={<GridIcon />} onClick={() => setShowBoard(!showBoard)} aria-expanded={showBoard}>
            {showBoard ? t('player.live.hide_board') : t('player.live.show_board')}
          </Button>
          {showBoard && (
            <Panel className="p-3 animate-fade-in">
              <NumberBoard called={called} current={current} />
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
};

export default HubLive;
