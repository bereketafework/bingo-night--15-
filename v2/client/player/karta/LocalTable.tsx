// A Karta game against the computer. The computer players take their turns after
// a short pause so their draws and melds can be followed, and at a policed table
// they may call out a play that broke a rule (each considers every play once). Now
// and then they react to the game, and to my reactions, the way people at a table do.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { chooseAction, wantsToCallOut } from '../../../shared/karta/ai';
import { type KartaAction, KartaRuleError, applyAction, autoDiscard, viewFor } from '../../../shared/karta/rules';
import type { KartaReaction } from '../../../shared/karta/table';
import { BackArrowIcon } from '../../../../components/icons';
import { useToast } from '../../../../components/Toast';
import { Badge, Button } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { CpuIcon } from '../dama/parts';
import KartaTable, { type SeatInfo } from './KartaTable';
import type { LocalKarta } from './local';
import { ModeBadge, RulesSheet } from './parts';

const LocalTable: React.FC<{
  game: LocalKarta;
  onChange: (game: LocalKarta) => void;
  onLeave: () => void;
  onRestart: () => void;
  onNewGame: () => void;
}> = ({ game, onChange, onLeave, onRestart, onNewGame }) => {
  const { t } = useV2Text();
  const toast = useToast();
  const [rulesOpen, setRulesOpen] = useState(false);
  // While the cards are being dealt the computer players wait.
  const [animating, setAnimating] = useState(false);
  const { state } = game;
  const latest = useRef(game);
  latest.current = game;

  const act = (seat: number, action: KartaAction) => {
    const current = latest.current;
    try {
      const next = applyAction(current.state, seat, action, Math.random);
      onChange({ ...current, state: next });
      return true;
    } catch (err) {
      if (seat === 0) toast.error(err instanceof KartaRuleError ? t(`error.${err.code}`) : String(err));
      return false;
    }
  };

  // Which computer player (if any) calls out each play, decided once per play.
  const callers = useRef(new Map<number, number | null>());

  useEffect(() => {
    if (animating || (state.phase !== 'draw' && state.phase !== 'play')) return;
    const last = state.lastPlay;
    if (state.rules.policing && last && !last.called) {
      if (!callers.current.has(last.seq)) {
        let caller: number | null = null;
        for (let seat = 1; seat < state.seats.length; seat++) {
          if (seat !== last.seat && wantsToCallOut(state, seat, game.level, Math.random)) {
            caller = seat;
            break;
          }
        }
        callers.current.set(last.seq, caller);
      }
      const caller = callers.current.get(last.seq);
      if (caller != null) {
        const timer = window.setTimeout(() => act(caller, { type: 'callout', play: last.seq }), 1100);
        return () => window.clearTimeout(timer);
      }
    }
    const seat = state.turn;
    if (seat === 0) return;
    const bot = state.seats[seat];
    if (!bot || bot.out || bot.left) return;
    const delay = (state.phase === 'draw' ? 650 : 950) + Math.random() * 450;
    const timer = window.setTimeout(() => {
      const current = latest.current.state;
      const action =
        chooseAction(current, seat, game.level, Math.random) ??
        (current.phase === 'draw' ? ({ type: 'draw', source: 'stock' } as const) : { type: 'play' as const, discard: autoDiscard(current.seats[seat].hand, current.rules) });
      if (!act(seat, action)) act(seat, { type: 'timeout' });
    }, delay);
    return () => window.clearTimeout(timer);
    // The state object changes with every action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, animating]);

  // --- The computer players' reactions ---
  const [reactions, setReactions] = useState<{ id: number; seat: number; reaction: string }[]>([]);
  const reactionId = useRef(1);
  const lastBotReaction = useRef(0);
  const reactionTimers = useRef<number[]>([]);
  useEffect(() => () => reactionTimers.current.forEach((id) => window.clearTimeout(id)), []);
  const botSay = (seat: number, reaction: KartaReaction, delay: number) => {
    lastBotReaction.current = Date.now() + delay;
    reactionTimers.current.push(
      window.setTimeout(() => setReactions((list) => [...list, { id: reactionId.current++, seat, reaction }].slice(-12)), delay),
    );
  };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
  const bots = () => state.seats.map((s, i) => i).filter((i) => i > 0 && !state.seats[i].left);
  // A few things in the game get a reaction, not too often.
  const seenSeq = useRef(state.seq);
  useEffect(() => {
    const before = seenSeq.current;
    seenSeq.current = state.seq;
    if (state.seq <= before || Date.now() - lastBotReaction.current < 5000) return;
    const fresh = state.log.filter((e) => e.seq > before);
    const others = (seat: number) => bots().filter((b) => b !== seat);
    const later = () => 700 + Math.random() * 900;
    for (const entry of fresh) {
      if (entry.kind === 'out') {
        const near = others(entry.seat);
        if (near.length > 0 && Math.random() < 0.75) botSay(pick(near), entry.seat === 0 ? pick(['👏', 'gg', 'nice', '😮'] as const) : pick(['😢', 'lucky', '😮'] as const), later());
        return;
      }
      if (entry.kind === 'callout' && entry.caught && entry.target > 0 && Math.random() < 0.6) {
        botSay(entry.target, pick(['oops', '😢', '🙏'] as const), later());
        return;
      }
      if (entry.kind === 'open') {
        if (entry.seat > 0 && Math.random() < 0.3) botSay(entry.seat, pick(['🔥', '👍'] as const), later());
        else if (entry.seat === 0 && Math.random() < 0.3) botSay(pick(bots()), pick(['nice', '😮'] as const), later());
        return;
      }
      if (entry.kind === 'draw' && entry.source === 'discard') {
        // Someone took the card a computer player had just thrown away.
        const thrown = [...state.log].reverse().find((e) => e.seq < entry.seq && e.kind === 'discard');
        if (thrown?.kind === 'discard' && thrown.seat > 0 && thrown.seat !== entry.seat && Math.random() < 0.2) botSay(thrown.seat, pick(['😮', 'think'] as const), later());
        return;
      }
    }
    if (state.phase === 'over' && state.result) {
      bots().forEach((seat, i) => Math.random() < 0.6 && botSay(seat, pick(['gg', '👏', '🙏'] as const), 900 + i * 700));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.seq]);
  // They answer some of mine.
  const ANSWERS: Record<KartaReaction, readonly KartaReaction[]> = {
    '👍': ['👍'],
    '😂': ['😂'],
    '😮': ['😂', 'think'],
    '😢': ['🙏'],
    '😡': ['😂', '🙏'],
    '🔥': ['😮', '👍'],
    '👏': ['thanks', '🙏'],
    '🙏': ['👍'],
    nice: ['thanks'],
    hurry: ['think', '🙏'],
    gg: ['gg'],
    thanks: ['👍'],
    oops: ['😂'],
    lucky: ['😂', '🙏'],
    think: ['hurry', '😂'],
  };
  const answer = (reaction: KartaReaction) => {
    const list = bots();
    if (list.length === 0 || Math.random() > 0.45) return;
    botSay(pick(list), pick(ANSWERS[reaction]), 900 + Math.random() * 900);
  };

  const view = useMemo(() => viewFor(state, 0), [state]);
  const seats: SeatInfo[] = game.names.map((name, i) => ({ name, bot: i > 0 }));
  const me = state.seats[0];
  const outOfGame = (me.out || me.left) && state.phase !== 'over';

  return (
    <>
      <KartaTable
        view={view}
        mySeat={0}
        seats={seats}
        onAction={(action) => act(0, action)}
        onNextRound={() => act(0, { type: 'next' })}
        onAnimating={setAnimating}
        hints
        reactions={reactions}
        onReact={answer}
        handKey={`local:${game.startedAt}`}
        onRules={() => setRulesOpen(true)}
        title={
          <>
            <Button size="sm" variant="ghost" icon={<BackArrowIcon />} onClick={onLeave}>
              {t('karta.result.lobby')}
            </Button>
            <h1 className="truncate font-display text-xl font-extrabold text-white sm:text-2xl">{t('karta.title')}</h1>
            <ModeBadge mode={game.rules.mode} />
            <Badge tone="blue">
              <CpuIcon className="size-3.5" /> {t(`karta.level.${game.level}`)}
            </Badge>
          </>
        }
        notice={
          outOfGame ? (
            <span className="flex flex-wrap items-center justify-between gap-2">
              {t('karta.log.eliminated', { name: game.names[0] })}
              <Button size="sm" variant="secondary" onClick={onNewGame}>
                {t('karta.result.restart')}
              </Button>
            </span>
          ) : undefined
        }
        resultActions={
          <>
            <Button variant="primary" onClick={onRestart}>
              {t('karta.result.again')}
            </Button>
            <Button onClick={onNewGame}>{t('karta.result.restart')}</Button>
            <Button variant="ghost" onClick={onLeave}>
              {t('karta.result.lobby')}
            </Button>
          </>
        }
      />
      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} rules={game.rules} />
    </>
  );
};

export default LocalTable;
