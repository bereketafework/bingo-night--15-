// A game on this device: against the computer (easy, medium or hard), or two
// people taking turns. Every move is saved, so a game survives a reload.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type DamaAction, type Side, applyAction, generateMoves, other, squareName } from '../../../shared/dama/rules';
import { BackArrowIcon, VolumeOffIcon, VolumeUpIcon } from '../../../../components/icons';
import { Button, ConfirmDialog, IconButton, Panel, cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import DamaBoard from './DamaBoard';
import { type LocalGame as LocalGameData, askComputer, rebuildLocalGame } from './engine';
import {
  BookIcon,
  BulbIcon,
  FlagIcon,
  FlipIcon,
  GameLayout,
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
  useSoundSetting,
} from './parts';

/** How long the computer seems to think at least, so its moves never feel instant. */
const MIN_THINK_MS = 550;

const LocalGame: React.FC<{
  game: LocalGameData;
  onChange: (game: LocalGameData) => void;
  /** Back to the Dama lobby (the game stays saved unless it is over). */
  onLeave: () => void;
  /** Start again with the same settings. */
  onRestart: () => void;
  /** Open the setup to start a different game. */
  onNewGame: () => void;
}> = ({ game, onChange, onLeave, onRestart, onNewGame }) => {
  const { t } = useV2Text();
  const { player } = useV2();
  const { setup } = game;
  const { state, records } = useMemo(() => rebuildLocalGame(game), [game]);
  const vsComputer = setup.kind === 'computer';
  const human: Side | null = vsComputer ? setup.humanSide : null;
  const computer: Side | null = human ? other(human) : null;
  const controls: Side[] = vsComputer ? [human!] : ['light', 'dark'];

  const [flipped, setFlipped] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [hint, setHint] = useState<DamaAction | null>(null);
  const [hinting, setHinting] = useState(false);
  const [huffTarget, setHuffTarget] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(true);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [confirm, setConfirm] = useState<'resign' | 'new' | null>(null);
  const [sound, setSound] = useSoundSetting();

  const gameRef = useRef(game);
  gameRef.current = game;

  const apply = useCallback(
    (action: DamaAction) => {
      const current = gameRef.current;
      const { state: now } = rebuildLocalGame(current);
      try {
        applyAction(now, action); // only legal actions are saved
      } catch {
        return;
      }
      onChange({ ...current, actions: [...current.actions, action] });
    },
    [onChange],
  );

  // Clear per-position helpers when the position changes.
  useEffect(() => {
    setHint(null);
    setHinting(false);
    setHuffTarget(null);
    setShowResult(true);
  }, [game.actions.length, game.resigned]);

  // The computer's turn.
  const computerToMove = !!computer && state.turn === computer && !state.result;
  useEffect(() => {
    if (!computerToMove) return;
    let cancelled = false;
    const started = performance.now();
    setThinking(true);
    askComputer(state, { level: setup.level }).then((action) => {
      const wait = Math.max(0, MIN_THINK_MS - (performance.now() - started));
      window.setTimeout(() => {
        if (cancelled) return;
        setThinking(false);
        if (action) apply(action);
      }, wait);
    });
    return () => {
      cancelled = true;
      setThinking(false);
    };
    // A new position (or a new game) asks again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computerToMove, game]);

  useMoveSounds({ count: records.length, last: state.last, result: state.result, perspective: human, enabled: sound });

  // --- Take back ---
  const undoTo = useMemo(() => {
    if (game.resigned || records.length === 0) return null;
    if (!vsComputer) return records.length - 1;
    // Back to just before my last move (and my huff before it, if any).
    for (let i = records.length - 1; i >= 0; i--) {
      if (records[i].side === human && records[i].kind === 'move') {
        return i > 0 && records[i - 1].side === human && records[i - 1].kind === 'huff' ? i - 1 : i;
      }
    }
    return null;
  }, [game.resigned, records, vsComputer, human]);
  const undo = () => {
    if (undoTo === null) return;
    onChange({ ...game, actions: game.actions.slice(0, undoTo) });
  };

  const askHint = async () => {
    if (state.result || hinting) return;
    setHinting(true);
    const action = await askComputer(state, { level: 'hard', timeMs: 900 });
    if (gameRef.current !== game) return;
    setHinting(false);
    if (action?.kind === 'huff') setHuffTarget(action.square);
    else setHint(action);
  };

  const resign = () => {
    const side = vsComputer ? human! : state.turn;
    onChange({ ...game, resigned: side });
    setConfirm(null);
  };

  // --- Words ---
  const names: Record<Side, string> = vsComputer
    ? {
        [human!]: player?.name ?? t('dama.you'),
        [computer!]: t('dama.computer_level', { level: t(`dama.level.${setup.level}`) }),
      } as Record<Side, string>
    : { light: sideName(t, 'light'), dark: sideName(t, 'dark') };

  const bottomSide: Side = flipped ? other(human ?? 'light') : (human ?? 'light');
  const topSide = other(bottomSide);
  const myTurn = !state.result && controls.includes(state.turn) && !thinking;
  const moves = myTurn ? generateMoves(state.board, state.turn, state.rules) : [];
  const captureAvailable = moves.length > 0 && moves[0].captures.length > 0;
  const inProgress = !state.result && records.length > 0;

  let status: React.ReactNode = null;
  if (huffTarget !== null) {
    status = (
      <HuffConfirm
        squareName={squareName(huffTarget)}
        onCancel={() => setHuffTarget(null)}
        onConfirm={() => {
          const square = huffTarget;
          setHuffTarget(null);
          apply({ kind: 'huff', square });
        }}
      />
    );
  } else if (!state.result) {
    const lastHuffedMe = state.last?.kind === 'huff' && state.last.side !== state.turn && vsComputer && state.last.side === computer;
    let text: string;
    let tone: 'turn' | 'wait' | 'warn' | 'info' = 'turn';
    if (thinking) {
      text = t('dama.turn.thinking');
      tone = 'wait';
    } else if (state.huffable.length > 0) {
      text = t('dama.huff.banner', { name: names[other(state.turn)] });
      tone = 'warn';
    } else if (captureAvailable) {
      text = state.rules.capture === 'forced' ? t('dama.status.must_capture') : t('dama.status.can_capture');
      tone = 'warn';
    } else if (lastHuffedMe) {
      text = t('dama.huffed', { name: names[computer!], square: squareName(state.last!.path[0]) });
      tone = 'info';
    } else {
      const turn = vsComputer ? t('dama.turn.yours') : t('dama.turn.side', { side: sideName(t, state.turn) });
      text = records.length < 2 ? `${turn}. ${t('dama.status.select')}` : turn;
    }
    status = (
      <StatusLine tone={tone}>
        {!vsComputer && (tone === 'warn' || tone === 'turn') && state.huffable.length === 0 && captureAvailable && (
          <span className="mr-1 font-semibold">{t('dama.turn.side', { side: sideName(t, state.turn) })}:</span>
        )}
        {thinking && <span className="mr-2 inline-block size-2 animate-dama-think rounded-full bg-amber-300 align-middle" />}
        {text}
      </StatusLine>
    );
  }

  const bar = (side: Side) => (
    <PlayerBar
      side={side}
      name={names[side]}
      you={vsComputer && side === human}
      active={!state.result && state.turn === side}
      board={state.board}
      note={vsComputer && side === computer && thinking ? <span className="text-amber-200">{t('dama.turn.thinking')}</span> : undefined}
    />
  );

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="ghost" icon={<BackArrowIcon />} onClick={onLeave}>
            {t('dama.action.leave')}
          </Button>
          <h1 className="truncate font-display text-xl font-extrabold text-white sm:text-2xl">
            {vsComputer ? t('dama.setup.computer_title') : t('dama.setup.local_title')}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <IconButton
            size="sm"
            variant="ghost"
            icon={sound ? <VolumeUpIcon /> : <VolumeOffIcon />}
            onClick={() => setSound(!sound)}
            label={sound ? t('dama.action.sound_off') : t('dama.action.sound_on')}
          />
          <Button size="sm" variant="secondary" onClick={() => (inProgress ? setConfirm('new') : onNewGame())}>
            {t('dama.action.new_game')}
          </Button>
        </div>
      </div>

      <GameLayout
        top={bar(topSide)}
        board={
          <div className="relative">
            <DamaBoard
              state={state}
              orientation={bottomSide}
              controls={controls}
              busy={thinking || !!state.result}
              onAction={apply}
              hint={hint}
              huffTarget={huffTarget}
              onHuffTarget={setHuffTarget}
              guides={setup.options.guides}
            />
            {state.result && showResult && (
              <ResultCard result={state.result} perspective={human} names={names} moves={state.ply} onViewBoard={() => setShowResult(false)}>
                <Button variant="primary" onClick={onRestart}>
                  {t('dama.result.again')}
                </Button>
                <Button onClick={onNewGame}>{t('dama.action.new_game')}</Button>
              </ResultCard>
            )}
          </div>
        }
        bottom={bar(bottomSide)}
        below={
          <>
            {status}
            {state.result && !showResult && (
              <StatusLine
                tone="info"
                action={
                  <Button size="sm" variant="primary" onClick={onRestart}>
                    {t('dama.result.again')}
                  </Button>
                }
              >
                {state.result.winner
                  ? human
                    ? t(state.result.winner === human ? 'dama.result.win' : 'dama.result.loss')
                    : t('dama.result.side_wins', { side: sideName(t, state.result.winner) })
                  : t('dama.result.draw')}
              </StatusLine>
            )}
          </>
        }
        tools={
          <>
            {setup.options.takeBack && (
              <ToolButton icon={<UndoIcon />} label={t('dama.action.undo')} onClick={undo} disabled={undoTo === null} />
            )}
            {setup.options.guides && (
              <ToolButton
                icon={<BulbIcon className={cx('size-5', hinting && 'animate-dama-think')} />}
                label={t('dama.action.hint')}
                onClick={askHint}
                disabled={!myTurn || hinting}
                active={!!hint}
              />
            )}
            <ToolButton icon={<FlipIcon />} label={t('dama.action.flip')} onClick={() => setFlipped(!flipped)} active={flipped} />
            <ToolButton icon={<FlagIcon />} label={t('dama.action.resign')} onClick={() => setConfirm('resign')} disabled={!!state.result} tone="danger" />
          </>
        }
        side={
          <>
            <Panel className="p-4">
              <div className="flex items-start justify-between gap-3">
                <RulesSummary rules={setup.rules} options={setup.options} />
                <Button size="sm" variant="ghost" icon={<BookIcon />} onClick={() => setRulesOpen(true)}>
                  {t('dama.action.rules')}
                </Button>
              </div>
            </Panel>
            <Panel className="p-3">
              <h2 className="px-1.5 pb-2 text-sm font-bold text-white">{t('dama.moves.title')}</h2>
              <MoveList records={records} className="max-h-[min(24rem,40dvh)]" />
            </Panel>
          </>
        }
      />

      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} rules={setup.rules} />
      <ConfirmDialog
        open={confirm === 'resign'}
        title={t('dama.resign.title')}
        message={t('dama.resign.body', { name: names[other(vsComputer ? human! : state.turn)] })}
        confirmLabel={t('dama.resign.confirm')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirm(null)}
        onConfirm={resign}
      />
      <ConfirmDialog
        open={confirm === 'new'}
        title={t('dama.new.title')}
        message={t('dama.new.body')}
        confirmLabel={t('dama.action.new_game')}
        cancelLabel={t('common.cancel')}
        tone="primary"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          onNewGame();
        }}
      />
    </>
  );
};

export default LocalGame;
