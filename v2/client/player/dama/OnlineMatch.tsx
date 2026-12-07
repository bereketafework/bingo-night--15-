// An online Dama match: the waiting room until someone joins, then the live game
// with clocks, draw offers, take-backs, resigning, claiming a win from a vanished
// opponent and rematches; for staked matches, the pot and what each player won.
// The server decides everything; moves show at once and are confirmed.
import React, { useEffect, useRef, useState } from 'react';
import type { DamaBoardState, DamaMatchView, DamaTakeBackChoice } from '../../../shared/dama/match';
import { DAMA_ABANDON_MS } from '../../../shared/dama/match';
import { splitPot } from '../../../shared/config';
import {
  type DamaAction,
  type DamaMoveRecord,
  type Side,
  applyAction,
  generateMoves,
  other,
  squareName,
} from '../../../shared/dama/rules';
import { BackArrowIcon, CheckIcon, CopyIcon, VolumeOffIcon, VolumeUpIcon } from '../../../../components/icons';
import { Badge, Button, ConfirmDialog, IconButton, Panel } from '../../../../components/ui';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { damaApi, isConnectionError } from '../../api';
import { useV2Text } from '../../i18n';
import { useCountdown, useV2 } from '../../realtime';
import { formatClock, useAction, useCopy } from '../shared';
import { MiniCap } from './Cap';
import DamaBoard from './DamaBoard';
import { playSound } from './sound';
import {
  BookIcon,
  FlagIcon,
  FlipIcon,
  GameLayout,
  HandshakeIcon,
  HuffConfirm,
  MoveList,
  PlayerBar,
  ResultCard,
  RulesSheet,
  RulesSummary,
  StatusLine,
  ToolButton,
  UndoIcon,
  sideName,
  useMoveSounds,
  useNow,
  useSoundSetting,
} from './parts';

const OnlineMatch: React.FC<{ match: DamaMatchView }> = ({ match }) => {
  if (match.status === 'waiting') return <WaitingRoom match={match} />;
  if (match.status === 'cancelled') return <ClosedMatch match={match} />;
  return <OnlineGame key={match.id} match={match} />;
};

// --- Waiting for an opponent ---

const WaitingRoom: React.FC<{ match: DamaMatchView }> = ({ match }) => {
  const { t } = useV2Text();
  const { clockOffset, setDamaMatch } = useV2();
  const { run, busy } = useAction();
  const { copy, copied } = useCopy();
  const left = useCountdown(match.expiresAt, clockOffset, 1000);
  const side = match.me?.side ?? null;

  const cancel = () =>
    run('cancel', async () => {
      await damaApi.cancel(match.id);
      setDamaMatch(await damaApi.get(match.id));
    });

  return (
    <div className="mx-auto max-w-xl animate-fade-in-up">
      <Panel className="overflow-hidden">
        <div className="relative bg-gradient-to-b from-amber-400/10 to-transparent px-6 pt-8 pb-6 text-center">
          <div className="mx-auto flex w-fit items-center gap-3" aria-hidden="true">
            <MiniCap side="light" className="size-11 animate-dama-think" />
            <span className="font-display text-sm font-bold text-gray-500">VS</span>
            <MiniCap side="dark" className="size-11 animate-dama-think [animation-delay:0.6s]" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-extrabold text-white">
            {match.invited ? t('dama.waiting.challenge', { name: match.invited.name }) : t('dama.waiting.title')}
          </h1>
          <p className="mx-auto mt-1 max-w-sm text-sm text-gray-400">
            {match.visibility === 'public' ? t('dama.waiting.public') : t('dama.waiting.private')}
          </p>
        </div>

        <div className="space-y-5 px-6 pb-6">
          {!match.invited && (
            <div className="rounded-2xl bg-black/30 p-4 text-center ring-1 ring-white/10">
              <p className="text-xs font-semibold tracking-wider text-gray-500 uppercase">{t('dama.waiting.code')}</p>
              <div className="mt-2 flex items-center justify-center gap-3">
                <span className="font-mono text-3xl font-bold tracking-[0.3em] text-amber-200 sm:text-4xl">{match.code}</span>
                <IconButton
                  size="sm"
                  variant="secondary"
                  label={copied === match.code ? t('dama.waiting.copied') : t('dama.waiting.copy')}
                  icon={copied === match.code ? <CheckIcon /> : <CopyIcon />}
                  onClick={() => copy(match.code)}
                />
              </div>
            </div>
          )}

          <div className="flex flex-col items-center gap-3">
            <RulesSummary rules={match.rules} timeControl={match.timeControl} options={match.options} className="justify-center" />
            {match.stake > 0 && <StakeLine stake={match.stake} feeBps={match.feeBps} />}
            {side && (
              <p className="flex items-center gap-2 text-sm text-gray-300">
                <MiniCap side={side} className="size-5" />
                {t('dama.open.you_play', { side: sideName(t, side) })}
              </p>
            )}
            {match.expiresAt && <p className="text-xs text-gray-500">{t('dama.waiting.closes', { when: formatClock(left) })}</p>}
          </div>

          <Button className="w-full" variant="danger" onClick={cancel} loading={busy === 'cancel'}>
            {match.stake > 0 ? t('dama.waiting.cancel_refund') : t('dama.waiting.cancel')}
          </Button>
        </div>
      </Panel>
    </div>
  );
};

// --- Closed before it started ---

const ClosedMatch: React.FC<{ match: DamaMatchView }> = ({ match }) => {
  const { t } = useV2Text();
  const { dismissDama } = useV2();
  const reasonKey = `dama.cancel_reason.${match.cancelReason ?? 'cancelled_by_owner'}`;
  const reason = t(reasonKey);
  return (
    <div className="mx-auto max-w-md animate-fade-in-up">
      <Panel className="p-6 text-center">
        <div className="mx-auto flex w-fit -space-x-3 opacity-60" aria-hidden="true">
          <MiniCap side="light" className="size-10" />
          <MiniCap side="dark" className="size-10" />
        </div>
        <h1 className="mt-4 font-display text-xl font-bold text-white">{t('dama.cancelled.title')}</h1>
        <p className="mt-1 text-sm text-gray-400">{reason === reasonKey ? match.cancelReason : reason}</p>
        {match.stake > 0 && match.me && match.payouts[match.me.side] !== null && (
          <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-emerald-200">
            {t('dama.stake.refunded')} <CoinAmount value={match.payouts[match.me.side]!} />
          </p>
        )}
        <Button className="mt-5 w-full" variant="primary" onClick={dismissDama}>
          {t('dama.result.back')}
        </Button>
      </Panel>
    </div>
  );
};

// --- The game ---

interface Pending {
  /** Number of moves once this one is in. */
  count: number;
  state: DamaBoardState;
  record: DamaMoveRecord;
}

const OnlineGame: React.FC<{ match: DamaMatchView }> = ({ match }) => {
  const { t } = useV2Text();
  const { setDamaMatch, dismissDama } = useV2();
  const { run, busy } = useAction();
  const me: Side | null = match.me?.side ?? null;
  const opponent: Side | null = me ? other(me) : null;
  const live = match.status === 'active';

  const [pending, setPending] = useState<Pending | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [huffTarget, setHuffTarget] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [sound, setSound] = useSoundSetting();

  // The server caught up with (or overruled) the move shown in advance.
  const stillPending = pending && live && match.moves.length < pending.count ? pending : null;
  useEffect(() => {
    if (pending && !stillPending) setPending(null);
  }, [pending, stillPending]);
  const state: DamaBoardState = stillPending ? stillPending.state : match.state;
  const records = stillPending ? [...match.moves, stillPending.record] : match.moves;

  useEffect(() => setHuffTarget(null), [records.length]);
  useEffect(() => {
    if (match.result) setShowResult(true);
  }, [match.result]);

  const act = (action: DamaAction) => {
    if (!me || stillPending || !live) return;
    let applied: ReturnType<typeof applyAction>;
    try {
      applied = applyAction({ ...match.state, positions: [] }, action);
    } catch {
      return;
    }
    const { positions: _positions, ...next } = applied.state;
    setPending({ count: match.moves.length + 1, state: next, record: applied.record });
    const ply = match.state.ply;
    run(
      'move',
      async () => setDamaMatch(await damaApi.play(match.id, ply, action)),
      (err) => {
        setPending(null);
        // The move may have arrived even though the answer did not: show what the server has.
        if (isConnectionError(err)) damaApi.get(match.id).then(setDamaMatch, () => {});
        return false;
      },
    );
  };

  const draw = (choice: 'offer' | 'accept' | 'decline') => run(`draw:${choice}`, async () => setDamaMatch(await damaApi.draw(match.id, choice)));
  const takeBack = (choice: DamaTakeBackChoice) => run(`takeback:${choice}`, async () => setDamaMatch(await damaApi.takeBack(match.id, choice)));
  const resign = () => run('resign', async () => setDamaMatch(await damaApi.resign(match.id)));
  const claim = () => run('claim', async () => setDamaMatch(await damaApi.claim(match.id)));
  const rematch = () => run('rematch', async () => setDamaMatch(await damaApi.rematch(match.id)));

  useMoveSounds({ count: records.length, last: state.last, result: match.result, perspective: me, enabled: sound });
  // A chime when the opponent offers a draw.
  const offerBy = match.drawOfferBy;
  const previousOffer = useRef(offerBy);
  useEffect(() => {
    if (sound && offerBy && offerBy === opponent && previousOffer.current !== offerBy) playSound('alert');
    previousOffer.current = offerBy;
  }, [offerBy, opponent, sound]);
  // ...and when they ask to take back a move.
  const takeBackBy = match.takeBackBy;
  const previousTakeBack = useRef(takeBackBy);
  useEffect(() => {
    if (sound && takeBackBy && takeBackBy === opponent && previousTakeBack.current !== takeBackBy) playSound('alert');
    previousTakeBack.current = takeBackBy;
  }, [takeBackBy, opponent, sound]);

  const seat = (side: Side) => match[side];
  const names: Record<Side, string> = {
    light: seat('light')?.name ?? sideName(t, 'light'),
    dark: seat('dark')?.name ?? sideName(t, 'dark'),
  };
  const opponentName = opponent ? names[opponent] : '';
  const bottomSide: Side = flipped ? other(me ?? 'light') : (me ?? 'light');
  const topSide = other(bottomSide);
  const myTurn = live && !!me && state.turn === me && !state.result;
  const moves = myTurn ? generateMoves(state.board, state.turn, state.rules) : [];
  const captureAvailable = moves.length > 0 && moves[0].captures.length > 0;
  const lastRecord = match.moves[match.moves.length - 1];
  const canAskTakeBack =
    live && !!me && match.options.takeBack && !stillPending && !takeBackBy && lastRecord?.side === me && match.state.turn !== me;

  // --- What to say under the board ---
  let status: React.ReactNode = null;
  if (huffTarget !== null && myTurn) {
    status = (
      <HuffConfirm
        squareName={squareName(huffTarget)}
        onCancel={() => setHuffTarget(null)}
        onConfirm={() => {
          const square = huffTarget;
          setHuffTarget(null);
          act({ kind: 'huff', square });
        }}
      />
    );
  } else if (live) {
    if (stillPending) status = <StatusLine tone="wait">{t('dama.status.waiting_server')}</StatusLine>;
    else if (myTurn && state.huffable.length > 0) status = <StatusLine tone="warn">{t('dama.huff.banner', { name: opponentName })}</StatusLine>;
    else if (myTurn && captureAvailable)
      status = <StatusLine tone="warn">{state.rules.capture === 'forced' ? t('dama.status.must_capture') : t('dama.status.can_capture')}</StatusLine>;
    else if (myTurn)
      status = <StatusLine tone="turn">{records.length < 2 ? `${t('dama.turn.yours')}. ${t('dama.status.select')}` : t('dama.turn.yours')}</StatusLine>;
    else if (state.last?.kind === 'huff' && state.last.side === opponent)
      status = <StatusLine tone="info">{t('dama.huffed', { name: opponentName, square: squareName(state.last.path[0]) })}</StatusLine>;
    else status = <StatusLine tone="wait">{t('dama.turn.theirs', { name: opponentName })}</StatusLine>;
  }

  const drawNotice =
    live && offerBy ? (
      offerBy === opponent ? (
        <StatusLine
          tone="info"
          action={
            <>
              <Button size="sm" variant="ghost" onClick={() => draw('decline')} loading={busy === 'draw:decline'} disabled={busy !== null}>
                {t('dama.draw.decline')}
              </Button>
              <Button size="sm" variant="info" onClick={() => draw('accept')} loading={busy === 'draw:accept'} disabled={busy !== null}>
                {t('dama.draw.accept')}
              </Button>
            </>
          }
        >
          {t('dama.draw.offered', { name: opponentName })}
        </StatusLine>
      ) : (
        <StatusLine tone="wait">{t('dama.draw.sent')}</StatusLine>
      )
    ) : null;

  const takeBackNotice =
    live && takeBackBy ? (
      takeBackBy === opponent ? (
        <StatusLine
          tone="info"
          action={
            <>
              <Button size="sm" variant="ghost" onClick={() => takeBack('decline')} loading={busy === 'takeback:decline'} disabled={busy !== null}>
                {t('dama.takeback.decline')}
              </Button>
              <Button size="sm" variant="info" onClick={() => takeBack('accept')} loading={busy === 'takeback:accept'} disabled={busy !== null}>
                {t('dama.takeback.accept')}
              </Button>
            </>
          }
        >
          {t('dama.takeback.asked', { name: opponentName })}
        </StatusLine>
      ) : (
        <StatusLine
          tone="wait"
          action={
            <Button size="sm" variant="ghost" onClick={() => takeBack('cancel')} loading={busy === 'takeback:cancel'} disabled={busy !== null}>
              {t('common.cancel')}
            </Button>
          }
        >
          {t('dama.takeback.sent')}
        </StatusLine>
      )
    ) : null;

  const myPayout = me ? match.payouts[me] : null;
  const coinResult = match.stake > 0 && myPayout !== null ? <CoinOutcome stake={match.stake} payout={myPayout} /> : null;

  const result = match.result;
  const rematchButtons = me && opponent && (
    <>
      {match.rematch[me] ? (
        <Button variant="secondary" disabled>
          {t('dama.rematch.sent')}
        </Button>
      ) : match.rematch[opponent] ? (
        <>
          <p className="text-sm text-amber-200">{t('dama.rematch.offered', { name: opponentName })}</p>
          <Button variant="primary" onClick={rematch} loading={busy === 'rematch'}>
            {t('dama.rematch.accept')}
          </Button>
        </>
      ) : (
        <Button variant="primary" onClick={rematch} loading={busy === 'rematch'}>
          {t('dama.rematch.ask')}
        </Button>
      )}
      <Button onClick={dismissDama}>{t('dama.result.back')}</Button>
    </>
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          {!live && (
            <Button size="sm" variant="ghost" icon={<BackArrowIcon />} onClick={dismissDama}>
              {t('dama.result.back')}
            </Button>
          )}
          <h1 className="truncate font-display text-xl font-extrabold text-white sm:text-2xl">
            {t('dama.title')} <span className="text-gray-500">·</span> {t('dama.history.vs', { name: opponentName })}
          </h1>
          {match.stake > 0 && (
            <Badge tone="amber" className="shrink-0">
              <CoinIcon className="size-3.5" /> {t('dama.stake.pot_short', { amount: match.stake * 2 })}
            </Badge>
          )}
        </div>
        <IconButton
          size="sm"
          variant="ghost"
          icon={sound ? <VolumeUpIcon /> : <VolumeOffIcon />}
          onClick={() => setSound(!sound)}
          label={sound ? t('dama.action.sound_off') : t('dama.action.sound_on')}
        />
      </div>

      <GameLayout
        top={<OnlineBar match={match} side={topSide} you={topSide === me} board={state.board} />}
        board={
          <div className="relative">
            <DamaBoard
              state={state}
              orientation={bottomSide}
              controls={me && live ? [me] : []}
              busy={!!stillPending || busy === 'resign' || !live}
              onAction={act}
              huffTarget={huffTarget}
              onHuffTarget={setHuffTarget}
              guides={match.options.guides}
            />
            {result && showResult && (
              <ResultCard
                result={result}
                perspective={me}
                names={names}
                moves={match.state.ply}
                onViewBoard={() => setShowResult(false)}
                coins={coinResult}
              >
                {rematchButtons}
              </ResultCard>
            )}
          </div>
        }
        bottom={<OnlineBar match={match} side={bottomSide} you={bottomSide === me} board={state.board} />}
        below={
          <>
            {/* A take-back request takes the place of the turn line, so it stays in view. */}
            {takeBackNotice && !(huffTarget !== null && myTurn) ? takeBackNotice : status}
            {drawNotice}
            {live && opponent && match.opponentAwaySince && <AwayNotice since={match.opponentAwaySince} name={opponentName} onClaim={claim} claiming={busy === 'claim'} />}
            {result && !showResult && (
              <StatusLine
                tone="info"
                action={
                  <Button size="sm" variant="secondary" onClick={() => setShowResult(true)}>
                    {t('dama.result.title_short')}
                  </Button>
                }
              >
                {!result.winner ? t('dama.result.draw') : result.winner === me ? t('dama.result.win') : me ? t('dama.result.loss') : t('dama.result.side_wins', { side: sideName(t, result.winner) })}
              </StatusLine>
            )}
          </>
        }
        tools={
          <>
            {live && match.options.takeBack && (
              <ToolButton icon={<UndoIcon />} label={t('dama.action.take_back')} onClick={() => takeBack('ask')} disabled={!canAskTakeBack || busy !== null} />
            )}
            {live && (
              <ToolButton icon={<HandshakeIcon />} label={t('dama.action.offer_draw')} onClick={() => draw('offer')} disabled={!!offerBy || busy !== null} />
            )}
            <ToolButton icon={<FlipIcon />} label={t('dama.action.flip')} onClick={() => setFlipped(!flipped)} active={flipped} />
            {live && (
              <ToolButton icon={<FlagIcon />} label={t('dama.action.resign')} onClick={() => setConfirmResign(true)} tone="danger" disabled={busy !== null} />
            )}
          </>
        }
        side={
          <>
            <Panel className="p-4">
              <div className="flex items-start justify-between gap-3">
                <RulesSummary rules={match.rules} timeControl={match.timeControl} options={match.options} />
                <Button size="sm" variant="ghost" icon={<BookIcon />} onClick={() => setRulesOpen(true)}>
                  {t('dama.action.rules')}
                </Button>
              </div>
              {match.stake > 0 && (
                <div className="mt-3 border-t border-white/5 pt-3">
                  <StakeLine stake={match.stake} feeBps={match.feeBps} />
                  {coinResult && <div className="mt-2">{coinResult}</div>}
                </div>
              )}
            </Panel>
            <Panel className="p-3">
              <h2 className="px-1.5 pb-2 text-sm font-bold text-white">{t('dama.moves.title')}</h2>
              <MoveList records={records} className="max-h-[min(24rem,40dvh)]" />
            </Panel>
          </>
        }
      />

      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} rules={match.rules} />
      <ConfirmDialog
        open={confirmResign}
        title={t('dama.resign.title')}
        message={t('dama.resign.body', { name: opponentName })}
        confirmLabel={t('dama.resign.confirm')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirmResign(false)}
        onConfirm={async () => {
          setConfirmResign(false);
          await resign();
        }}
      />
    </>
  );
};

/** "100 each · winner takes 180" for a staked match. */
const StakeLine: React.FC<{ stake: number; feeBps: number }> = ({ stake, feeBps }) => {
  const { t, coins } = useV2Text();
  const prize = splitPot(stake * 2, feeBps, 1).prizeEach;
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-gray-300 lg:justify-start">
      <span className="inline-flex items-center gap-1.5">
        <CoinIcon className="size-4" />
        {t('dama.stake.each', { amount: coins(stake) })}
      </span>
      <span className="text-gray-600">·</span>
      <span className="text-amber-200">{t('dama.stake.winner_takes', { amount: coins(prize) })}</span>
      {feeBps > 0 && <span className="text-xs text-gray-500">({t('dama.stake.fee', { percent: feeBps / 100 })})</span>}
    </p>
  );
};

/** What a finished staked match did to my coins. */
const CoinOutcome: React.FC<{ stake: number; payout: number }> = ({ stake, payout }) => {
  const { t } = useV2Text();
  const net = payout - stake;
  const label = net > 0 ? t('dama.stake.won') : net === 0 ? t('dama.stake.refunded') : payout > 0 ? t('dama.stake.split') : t('dama.stake.lost');
  return (
    <p className="inline-flex items-center gap-1.5 rounded-full bg-black/30 px-3 py-1 text-sm ring-1 ring-white/10">
      <span className="text-gray-300">{label}</span>
      {net === 0 ? <CoinAmount value={payout} className="text-emerald-200" /> : <CoinAmount value={net} signed tone="auto" />}
    </p>
  );
};

/** A player bar whose clock ticks on its own (so the board does not re-render every tick). */
const OnlineBar: React.FC<{ match: DamaMatchView; side: Side; you: boolean; board: number[] }> = ({ match, side, you, board }) => {
  const { clockOffset } = useV2();
  const live = match.status === 'active';
  const runningSince = live ? match.clocks.runningSince : null;
  const running = !!runningSince && match.state.turn === side;
  const now = useNow(running, 100);
  const clockMs = running ? match.clocks[side] - (now + clockOffset - Date.parse(runningSince!)) : match.clocks[side];
  const seat = match[side];
  return (
    <PlayerBar
      side={side}
      name={seat?.name ?? '—'}
      you={you}
      active={live && match.state.turn === side}
      board={board}
      clockMs={Math.max(0, clockMs)}
      clockRunning={running}
      online={you ? undefined : seat?.online}
    />
  );
};

/** The opponent dropped out: a countdown, then the option to claim the win. */
const AwayNotice: React.FC<{ since: string; name: string; onClaim: () => void; claiming: boolean }> = ({ since, name, onClaim, claiming }) => {
  const { t } = useV2Text();
  const { clockOffset } = useV2();
  const now = useNow(true, 500);
  const left = DAMA_ABANDON_MS - (now + clockOffset - Date.parse(since));
  return (
    <StatusLine
      tone="warn"
      action={
        left <= 0 ? (
          <Button size="sm" variant="primary" onClick={onClaim} loading={claiming}>
            {t('dama.away.claim')}
          </Button>
        ) : undefined
      }
    >
      <span className="font-semibold">{t('dama.away.title', { name })}.</span>{' '}
      {left > 0 ? t('dama.away.wait', { time: formatClock(left) }) : t('dama.away.ready')}
    </StatusLine>
  );
};

export default OnlineMatch;
