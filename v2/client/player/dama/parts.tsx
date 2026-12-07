// Building blocks shared by every Dama game screen: player bars with clocks,
// the move list, the result card, the rules sheet, sounds and the page layout.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DamaOptions, DamaTimeControl } from '../../../shared/dama/match';
import { TIME_CONTROLS } from '../../../shared/dama/match';
import {
  type DamaMode,
  type DamaMoveRecord,
  type DamaResult,
  type DamaRules,
  type Side,
  DAMA_MODES,
  countPieces,
  notation,
  other,
} from '../../../shared/dama/rules';
import { Badge, Button, Modal, SegmentedControl, cx } from '../../../../components/ui';
import { usePersistentState } from '../../../../hooks';
import type { Language } from '../../../../types';
import { translate, useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { CoinIcon } from '../../components/Coin';
import { MiniCap } from './Cap';
import { playSound } from './sound';

type T = (key: string, vars?: Record<string, string | number>) => string;

// --- Words ---

export const sideName = (t: T, side: Side) => t(`dama.side.${side}`);

/** Short labels for the house rules of a game. */
export function ruleChips(t: T, rules: DamaRules): string[] {
  const chips = [rules.capture === 'forced' ? t('dama.chip.forced') : t('dama.chip.huff')];
  if (rules.mode === 'egiregna') chips.push(rules.menCaptureKings ? t('dama.chip.men_kings_on') : t('dama.chip.men_kings_off'));
  else chips.push(rules.menCaptureBackward ? t('dama.chip.backward_on') : t('dama.chip.backward_off'));
  return chips;
}

export const movesText = (t: T, count: number) => (count === 1 ? t('dama.result.moves_one') : t('dama.result.moves', { count }));

export const timeDetail = (t: T, control: DamaTimeControl) =>
  t('dama.time.detail', { minutes: TIME_CONTROLS[control].baseMs / 60_000, seconds: TIME_CONTROLS[control].incrementMs / 1000 });

/** "Free", or the coins each player stakes. */
export const StakeTag: React.FC<{ stake: number; className?: string }> = ({ stake, className }) => {
  const { t, coins } = useV2Text();
  return stake > 0 ? (
    <Badge tone="amber" className={className}>
      <CoinIcon className="size-3.5" /> {coins(stake)}
    </Badge>
  ) : (
    <Badge tone="green" className={className}>
      {t('dama.stake.free')}
    </Badge>
  );
};

/** "Move guides" / "No take-backs" chips for the options chosen at setup. */
export const optionChips = (t: T, options: DamaOptions): string[] => [
  t(options.guides ? 'dama.chip.guides_on' : 'dama.chip.guides_off'),
  t(options.takeBack ? 'dama.chip.takeback_on' : 'dama.chip.takeback_off'),
];

/** "Tankegna · ታንከኛ" with the rule chips (and the setup options, when given). */
export const RulesSummary: React.FC<{ rules: DamaRules; timeControl?: DamaTimeControl; options?: DamaOptions; className?: string }> = ({
  rules,
  timeControl,
  options,
  className,
}) => {
  const { t } = useV2Text();
  return (
    <div className={cx('flex flex-wrap items-center gap-1.5', className)}>
      <ModeBadge mode={rules.mode} />
      {ruleChips(t, rules).map((chip) => (
        <Badge key={chip}>{chip}</Badge>
      ))}
      {timeControl && (
        <Badge tone="blue">
          {t(`dama.time.${timeControl}`)} · {timeDetail(t, timeControl)}
        </Badge>
      )}
      {options &&
        optionChips(t, options).map((chip) => (
          <Badge key={chip} tone="gray">
            {chip}
          </Badge>
        ))}
    </div>
  );
};

export const ModeBadge: React.FC<{ mode: DamaMode }> = ({ mode }) => {
  const { t, language } = useV2Text();
  return (
    <Badge tone={mode === 'tankegna' ? 'red' : 'amber'}>
      {t(`dama.mode.${mode}`)}
      {language !== 'am' && <span className="ml-1 opacity-70">{t(`dama.mode.${mode}_native`)}</span>}
    </Badge>
  );
};

// --- Time ---

/** Date.now(), refreshed every `ms` while `active`. */
export function useNow(active: boolean, ms = 200): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(timer);
  }, [active, ms]);
  return active ? now : Date.now();
}

/** "4:05", and "0:07.3" in the last ten seconds. */
export const formatDamaClock = (ms: number) => {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) return `0:0${(Math.floor(clamped / 100) / 10).toFixed(1)}`;
  const total = Math.ceil(clamped / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

// --- Sounds ---

export function useSoundSetting() {
  return usePersistentState('bingo_v2_dama_sound', true);
}

/** Plays a sound for each new move, and one for the result. */
export function useMoveSounds({
  count,
  last,
  result,
  perspective,
  enabled,
}: {
  count: number;
  last: DamaMoveRecord | null;
  result: DamaResult | null;
  /** Whose win is "a win" (null: nobody's, as in pass and play). */
  perspective: Side | null;
  enabled: boolean;
}) {
  const previous = useRef({ count, ended: !!result });
  useEffect(() => {
    const before = previous.current;
    previous.current = { count, ended: !!result };
    if (!enabled) return;
    const moved = count === before.count + 1 && last;
    if (moved) playSound(last.crown ? 'crown' : last.captures.length > 0 ? 'capture' : 'move');
    if (result && !before.ended) {
      const sound = !result.winner ? 'draw' : perspective && result.winner !== perspective ? 'lose' : 'win';
      const timer = window.setTimeout(() => playSound(sound), moved ? 450 : 0);
      return () => window.clearTimeout(timer);
    }
  }, [count, last, result, perspective, enabled]);
}

// --- Player bars ---

export const PlayerBar: React.FC<{
  side: Side;
  name: React.ReactNode;
  you?: boolean;
  /** Their turn now. */
  active: boolean;
  board: ArrayLike<number>;
  clockMs?: number | null;
  clockRunning?: boolean;
  /** A short line under the name (thinking, offline, ...). */
  note?: React.ReactNode;
  online?: boolean;
}> = ({ side, name, you, active, board, clockMs, clockRunning, note, online }) => {
  const { t } = useV2Text();
  const mine = countPieces(board, side);
  const captured = 12 - countPieces(board, other(side)).total;
  const low = clockMs != null && clockMs < 20_000;
  return (
    <div
      className={cx(
        'flex items-center gap-2.5 rounded-xl px-2.5 py-2 ring-1 transition-colors sm:gap-3 sm:px-3',
        active ? 'bg-amber-400/[0.08] ring-amber-400/40' : 'bg-gray-900/60 ring-white/10',
      )}
    >
      <div className="relative shrink-0">
        <MiniCap side={side} className="size-8 sm:size-9" />
        {active && <span className="absolute -top-0.5 -right-0.5 size-2.5 animate-pulse rounded-full bg-amber-300 ring-2 ring-gray-950" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 truncate text-sm font-semibold text-white">
          {online !== undefined && (
            <span className={cx('inline-block size-2 shrink-0 rounded-full', online ? 'bg-emerald-400' : 'bg-gray-500')} aria-hidden="true" />
          )}
          <span className="truncate">{name}</span>
          {you && <span className="shrink-0 text-xs font-medium text-amber-300">({t('dama.you')})</span>}
        </p>
        <p className="mt-0.5 flex items-center gap-2 truncate text-xs text-gray-400">
          {note ?? (
            <>
              <span>{t('dama.pieces_left', { count: mine.total })}</span>
              {mine.kings > 0 && <span className="text-amber-300/90">♛ {mine.kings}</span>}
            </>
          )}
        </p>
      </div>
      {captured > 0 && (
        <div className="hidden items-center min-[380px]:flex" aria-label={t('dama.captured', { count: captured })} title={t('dama.captured', { count: captured })}>
          <div className="flex -space-x-2.5">
            {Array.from({ length: Math.min(captured, 6) }, (_, i) => (
              <MiniCap key={i} side={other(side)} className="size-5" />
            ))}
          </div>
          {captured > 6 && <span className="ml-1 text-xs font-semibold text-gray-300">+{captured - 6}</span>}
        </div>
      )}
      {clockMs != null && (
        <div
          role="timer"
          aria-label={formatDamaClock(clockMs)}
          className={cx(
            'min-w-[4.6rem] rounded-lg px-2.5 py-1 text-center font-mono text-lg font-bold tabular-nums transition-colors sm:text-xl',
            clockRunning
              ? low
                ? 'animate-pulse bg-rose-500 text-white'
                : 'bg-amber-300 text-gray-950'
              : low
                ? 'bg-rose-500/15 text-rose-200'
                : 'bg-black/35 text-gray-300',
          )}
        >
          {formatDamaClock(clockMs)}
        </div>
      )}
    </div>
  );
};

// --- Status line under the board ---

export const StatusLine: React.FC<{ tone?: 'turn' | 'wait' | 'warn' | 'info'; children: React.ReactNode; action?: React.ReactNode }> = ({
  tone = 'info',
  children,
  action,
}) => (
  <div
    role="status"
    className={cx(
      'flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl px-3 py-2 text-sm ring-1',
      tone === 'turn' && 'bg-emerald-400/10 text-emerald-100 ring-emerald-400/25',
      tone === 'wait' && 'bg-white/[0.04] text-gray-300 ring-white/10',
      tone === 'warn' && 'bg-amber-400/10 text-amber-100 ring-amber-400/30',
      tone === 'info' && 'bg-sky-400/10 text-sky-100 ring-sky-400/25',
    )}
  >
    <span className="min-w-0 flex-1">{children}</span>
    {action && <span className="flex shrink-0 gap-2">{action}</span>}
  </div>
);

// --- Move list ---

interface MoveRow {
  n: number;
  light: { text: string; index: number }[];
  dark: { text: string; index: number }[];
}

function moveRows(records: DamaMoveRecord[]): MoveRow[] {
  const rows: MoveRow[] = [];
  records.forEach((record, index) => {
    let row = rows[rows.length - 1];
    const startsRow = !row || (record.side === 'light' && (row.dark.length > 0 || row.light.some((m) => !m.text.startsWith('×'))));
    if (startsRow) {
      row = { n: rows.length + 1, light: [], dark: [] };
      rows.push(row);
    }
    row[record.side].push({ text: notation(record), index });
  });
  return rows;
}

export const MoveList: React.FC<{ records: DamaMoveRecord[]; className?: string }> = ({ records, className }) => {
  const { t } = useV2Text();
  const rows = useMemo(() => moveRows(records), [records]);
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [records.length]);
  const lastIndex = records.length - 1;

  const cell = (moves: { text: string; index: number }[]) => (
    <span className="flex min-w-0 flex-wrap gap-x-1.5">
      {moves.map((m) => (
        <span
          key={m.index}
          className={cx(
            'rounded px-1 font-mono text-[13px]',
            m.index === lastIndex ? 'bg-amber-400/20 text-amber-100' : 'text-gray-200',
            m.text.startsWith('×') && 'text-rose-300',
          )}
        >
          {m.text}
        </span>
      ))}
    </span>
  );

  return (
    <div ref={scroller} className={cx('overflow-y-auto overscroll-contain', className)}>
      {rows.length === 0 ? (
        <p className="px-2 py-6 text-center text-sm text-gray-500">{t('dama.moves.empty')}</p>
      ) : (
        <ol className="space-y-0.5">
          {rows.map((row) => (
            <li key={row.n} className="grid grid-cols-[2rem_1fr_1fr] items-start gap-1 rounded-md px-1.5 py-1 odd:bg-white/[0.025]">
              <span className="pt-px text-right font-mono text-xs text-gray-500">{row.n}.</span>
              {cell(row.light)}
              {cell(row.dark)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

// --- Result ---

export const ResultCard: React.FC<{
  result: DamaResult;
  /** The viewer's side; null shows "White wins!" instead of "You win!". */
  perspective: Side | null;
  names: Record<Side, string>;
  moves: number;
  onViewBoard: () => void;
  /** What the match did to the viewer's coins (staked matches). */
  coins?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ result, perspective, names, moves, onViewBoard, coins, children }) => {
  const { t } = useV2Text();
  const { winner } = result;
  const won = perspective !== null && winner === perspective;
  const title = !winner
    ? t('dama.result.draw')
    : perspective
      ? won
        ? t('dama.result.win')
        : t('dama.result.loss')
      : t('dama.result.side_wins', { side: sideName(t, winner) });
  const reason = t(`dama.reason.${result.reason}`, winner ? { loser: names[other(winner)] } : {});
  return (
    <div className="absolute inset-0 z-40 grid place-items-center rounded-[1.1rem] bg-black/55 p-4 backdrop-blur-[2px] animate-fade-in">
      <div
        role="dialog"
        aria-label={title}
        className={cx(
          'w-full max-w-[19rem] rounded-2xl bg-gray-900/95 p-5 text-center shadow-2xl ring-1 animate-pop-in',
          won ? 'ring-amber-400/50' : 'ring-white/15',
        )}
      >
        <div className="mx-auto flex h-14 w-24 items-center justify-center">
          {winner ? (
            <MiniCap side={winner} king className="size-14" />
          ) : (
            <div className="flex -space-x-3">
              <MiniCap side="light" className="size-12" />
              <MiniCap side="dark" className="size-12" />
            </div>
          )}
        </div>
        <h2 className={cx('mt-3 font-display text-2xl font-extrabold', won ? 'text-amber-300' : 'text-white')}>{title}</h2>
        <p className="mt-1 text-sm text-gray-300">{reason}</p>
        <p className="mt-0.5 text-xs text-gray-500">{movesText(t, moves)}</p>
        {coins && <div className="mt-3 flex justify-center">{coins}</div>}
        <div className="mt-4 flex flex-col gap-2">{children}</div>
        <button type="button" onClick={onViewBoard} className="mt-3 text-xs font-semibold text-gray-400 underline-offset-2 hover:text-white hover:underline">
          {t('dama.result.view_board')}
        </button>
      </div>
    </div>
  );
};

// --- Huff confirmation ---

export const HuffConfirm: React.FC<{ squareName: string; onConfirm: () => void; onCancel: () => void }> = ({
  squareName,
  onConfirm,
  onCancel,
}) => {
  const { t } = useV2Text();
  return (
    <StatusLine
      tone="warn"
      action={
        <>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t('dama.huff.cancel')}
          </Button>
          <Button size="sm" variant="danger" onClick={onConfirm} data-autofocus>
            {t('dama.huff.do')}
          </Button>
        </>
      }
    >
      {t('dama.huff.confirm', { square: squareName })}
    </StatusLine>
  );
};

// --- Layout ---

/**
 * Board column (bars, board, status) beside a side panel. The board is sized to the
 * screen height so both player bars and the status stay in view; the tool buttons
 * sit under the board on small screens and in the side panel on wide ones.
 */
export const GameLayout: React.FC<{
  top: React.ReactNode;
  board: React.ReactNode;
  bottom: React.ReactNode;
  below?: React.ReactNode;
  tools?: React.ReactNode;
  side: React.ReactNode;
}> = ({ top, board, bottom, below, tools, side }) => (
  <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_22rem]">
    <div className="mx-auto w-full max-w-[max(18rem,min(100%,calc(100dvh_-_27rem)))] space-y-2 md:max-w-[max(20rem,min(100%,calc(100dvh_-_24.5rem)))] lg:max-w-[max(20rem,min(100%,calc(100dvh_-_21.5rem)))]">
      {top}
      {board}
      {bottom}
      {below}
      {tools && <div className="flex gap-2 lg:hidden">{tools}</div>}
    </div>
    <aside className="min-w-0 space-y-4">
      {tools && <div className="hidden grid-cols-2 gap-2 lg:grid">{tools}</div>}
      {side}
    </aside>
  </div>
);

/** A small square tool button with a label for the toolbar under the board. */
export const ToolButton: React.FC<{
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  tone?: 'default' | 'danger';
}> = ({ icon, label, onClick, disabled, active, tone = 'default' }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={label}
    aria-pressed={active}
    className={cx(
      'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-2 text-[11px] font-semibold ring-1 transition-colors disabled:pointer-events-none disabled:opacity-40 sm:flex-row sm:gap-2 sm:text-sm [&_svg]:size-5 sm:[&_svg]:size-4',
      tone === 'danger'
        ? 'bg-rose-500/10 text-rose-200 ring-rose-500/25 hover:bg-rose-500/20'
        : active
          ? 'bg-amber-400/15 text-amber-200 ring-amber-400/40'
          : 'bg-white/[0.04] text-gray-200 ring-white/10 hover:bg-white/10',
    )}
  >
    {icon}
    <span className="max-w-full truncate">{label}</span>
  </button>
);

// --- Rules ---

export const RulesSheet: React.FC<{ open: boolean; onClose: () => void; rules?: DamaRules | null }> = ({ open, onClose, rules }) => {
  const { language } = useV2Text();
  const { config } = useV2();
  const [mode, setMode] = useState<DamaMode>(rules?.mode ?? 'egiregna');
  // The sheet has its own English / Amharic switch (starts in the app's language).
  const [lang, setLang] = useState<Language>(language);
  useEffect(() => {
    if (open && rules) setMode(rules.mode);
  }, [open, rules]);
  useEffect(() => {
    if (open) setLang(language);
  }, [open, language]);
  const t = (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars);

  const list = (keys: string[], vars?: Record<string, string | number>) => (
    <ul className="space-y-2">
      {keys.map((key) => (
        <li key={key} className="flex gap-2.5 text-sm text-gray-300">
          <span className="mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-amber-400/80" />
          <span>{t(key, vars)}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <Modal open={open} onClose={onClose} title={t('dama.rules.title')} size="lg">
      <div className="max-h-[85dvh] overflow-y-auto p-5 sm:p-6" lang={lang}>
        <div className="flex flex-wrap items-center justify-between gap-3 pr-8">
          <h2 className="font-display text-xl font-bold text-white">{t('dama.rules.title')}</h2>
          <SegmentedControl
            label={t('dama.rules.language')}
            value={lang}
            onChange={setLang}
            options={[
              { value: 'en', label: 'English' },
              { value: 'am', label: 'አማርኛ' },
            ]}
          />
        </div>
        {rules && (
          <div className="mt-3 rounded-xl bg-amber-400/[0.06] p-3 ring-1 ring-amber-400/20">
            <p className="mb-2 text-xs font-semibold tracking-wider text-amber-200/80 uppercase">{t('dama.rules.this_game')}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={rules.mode === 'tankegna' ? 'red' : 'amber'}>{t(`dama.mode.${rules.mode}`)}</Badge>
              {ruleChips(t, rules).map((chip) => (
                <Badge key={chip}>{chip}</Badge>
              ))}
            </div>
          </div>
        )}

        <h3 className="mt-5 mb-2 text-sm font-bold text-white">{t('dama.rules.common_title')}</h3>
        {list(['dama.rules.common_1', 'dama.rules.common_2', 'dama.rules.common_3', 'dama.rules.common_4', 'dama.rules.common_5', 'dama.rules.common_6'])}

        <SegmentedControl
          className="mt-5"
          label={t('dama.setup.mode')}
          value={mode}
          onChange={setMode}
          options={DAMA_MODES.map((m) => {
            // In Amharic the name already is the native name: show it once.
            const name = t(`dama.mode.${m}`);
            const native = t(`dama.mode.${m}_native`);
            return { value: m, label: name === native ? name : `${name} · ${native}` };
          })}
        />
        <p className="mt-3 text-sm text-gray-400 italic">
          {t(`dama.mode.${mode}_meaning`)}: {t(`dama.mode.${mode}_desc`)}
        </p>
        <div className="mt-3">
          {list(
            mode === 'egiregna'
              ? ['dama.rules.egiregna_1', 'dama.rules.egiregna_2', 'dama.rules.egiregna_3']
              : ['dama.rules.tankegna_1', 'dama.rules.tankegna_2', 'dama.rules.tankegna_3'],
          )}
        </div>

        <div className="mt-5 overflow-x-auto rounded-xl ring-1 ring-white/10">
          <table className="w-full min-w-[30rem] text-left text-sm">
            <thead className="bg-white/[0.04] text-xs tracking-wide text-gray-400 uppercase">
              <tr>
                <th className="px-3 py-2 font-semibold">{t('dama.compare.rule')}</th>
                <th className={cx('px-3 py-2 font-semibold', mode === 'egiregna' && 'text-amber-300')}>{t('dama.mode.egiregna')}</th>
                <th className={cx('px-3 py-2 font-semibold', mode === 'tankegna' && 'text-amber-300')}>{t('dama.mode.tankegna')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-gray-300">
              {[
                ['dama.compare.man_move', 'dama.compare.man_move_value', 'dama.compare.man_move_value'],
                ['dama.compare.man_capture', 'dama.compare.forward_only', 'dama.compare.forward_back'],
                ['dama.compare.king_move', 'dama.compare.king_move_egi', 'dama.compare.king_move_tank'],
                ['dama.compare.king_capture', 'dama.compare.king_capture_egi', 'dama.compare.king_capture_tank'],
                ['dama.compare.men_take_kings', 'dama.compare.men_take_kings_egi', 'dama.compare.men_take_kings_tank'],
                ['dama.compare.pace', 'dama.compare.pace_egi', 'dama.compare.pace_tank'],
              ].map(([rule, egi, tank]) => (
                <tr key={rule}>
                  <th scope="row" className="px-3 py-2 font-medium text-gray-400">
                    {t(rule)}
                  </th>
                  <td className="px-3 py-2">{t(egi)}</td>
                  <td className="px-3 py-2">{t(tank)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="mt-5 mb-2 text-sm font-bold text-white">{t('dama.setup.house_rules')}</h3>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className="font-semibold text-gray-200">{t('dama.rule.huff')}</dt>
            <dd className="text-gray-400">{t('dama.rule.huff_desc')}</dd>
          </div>
          <div>
            <dt className="font-semibold text-gray-200">{t('dama.rule.men_kings')}</dt>
            <dd className="text-gray-400">{t('dama.rule.men_kings_desc')}</dd>
          </div>
          <div>
            <dt className="font-semibold text-gray-200">{t('dama.rule.men_backward')}</dt>
            <dd className="text-gray-400">{t('dama.rule.men_backward_desc')}</dd>
          </div>
        </dl>
        <p className="mt-5 text-sm text-gray-400">{t('dama.rules.draws')}</p>
        <p className="mt-2 text-sm text-gray-400">{t('dama.rules.captured_note')}</p>

        <h3 className="mt-5 mb-2 text-sm font-bold text-white">{t('dama.rules.options_title')}</h3>
        {list(['dama.rules.options_1', 'dama.rules.options_2'])}

        {config?.damaStakesEnabled && (
          <>
            <h3 className="mt-5 mb-2 text-sm font-bold text-white">{t('dama.rules.coins_title')}</h3>
            {list(
              ['dama.rules.coins_1', 'dama.rules.coins_2', config.damaFeeOnDraw ? 'dama.rules.coins_3_fee' : 'dama.rules.coins_3', 'dama.rules.coins_4'],
              { fee: config.houseFeePercent },
            )}
          </>
        )}
      </div>
    </Modal>
  );
};

// --- Icons used by the game screens ---

type IconProps = { className?: string };
const Stroke: React.FC<IconProps & { d: string }> = ({ className, d }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className ?? 'size-5'} aria-hidden="true">
    <path d={d} />
  </svg>
);
export const FlagIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 1-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 4.5M3 15V4.5" />
);
export const UndoIcon: React.FC<IconProps> = ({ className }) => <Stroke className={className} d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />;
export const BulbIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M12 18v-5.25m0 0a6.01 6.01 0 0 0 1.5-.189m-1.5.189a6.01 6.01 0 0 1-1.5-.189m3.75 7.478a12.06 12.06 0 0 1-4.5 0m3.75 2.383a14.406 14.406 0 0 1-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 1 0-7.517 0c.85.493 1.509 1.333 1.509 2.316V18" />
);
export const FlipIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
);
export const HandshakeIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M7 11.5 10.5 8a2 2 0 0 1 2.8 0l.2.2M3 12l3-3 2 1m13 2-3-3-3.5 1.5M8 15l2 2a1.5 1.5 0 0 0 2.1 0l.4-.4m-4.5-1.6 3-3m1.5 5 1 1a1.5 1.5 0 0 0 2.1 0L17 15l-4-4m-1 6.5 1 1a1.4 1.4 0 0 0 2 0" />
);
export const BookIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />
);
export const CpuIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 0 0 2.25-2.25V6.75a2.25 2.25 0 0 0-2.25-2.25H6.75A2.25 2.25 0 0 0 4.5 6.75v10.5a2.25 2.25 0 0 0 2.25 2.25Zm.75-12h9v9h-9v-9Z" />
);
export const GlobeIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418" />
);
export const PeopleIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z" />
);
