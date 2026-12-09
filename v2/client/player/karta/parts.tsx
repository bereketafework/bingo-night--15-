// Building blocks shared by the Karta screens: rule chips, the rules sheet, the
// table log, sounds, the stake line and a few icons.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cardLabel } from '../../../shared/karta/cards';
import { type KartaLogEntry, type KartaMode, type KartaRules, type KartaView, KARTA_MODES } from '../../../shared/karta/rules';
import { splitPot } from '../../../shared/config';
import { Badge, Modal, SegmentedControl, cx } from '../../../../components/ui';
import { usePersistentState } from '../../../../hooks';
import type { Language } from '../../../../types';
import { translate, useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { CoinAmount, CoinIcon } from '../../components/Coin';
import { buzz, cardSound } from './table/sfx';

type T = (key: string, vars?: Record<string, string | number>) => string;

// --- Words ---

const RANK_WORDS: Record<number, string> = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };

/** Short labels for a table's house rules. */
export function ruleChips(t: T, rules: KartaRules, turnSeconds?: number): string[] {
  const chips: string[] = [t(`karta.format.${rules.format}`)];
  if (rules.format === 'elimination') chips.push(t('karta.chip.out_at', { points: rules.limit }));
  if (rules.calledWild) {
    chips.push(t('karta.chip.wild', { color: t(`karta.color.${rules.calledWild.color}`), rank: RANK_WORDS[rules.calledWild.rank] ?? rules.calledWild.rank }));
  }
  if (rules.policing) chips.push(t('karta.chip.policing'));
  if (rules.mode === 'seka' && rules.aceHigh) chips.push(t('karta.chip.ace_high'));
  if (turnSeconds) chips.push(t('karta.chip.turn', { seconds: turnSeconds }));
  return chips;
}

export const ModeBadge: React.FC<{ mode: KartaMode }> = ({ mode }) => {
  const { t, language } = useV2Text();
  return (
    <Badge tone={mode === 'konker' ? 'red' : 'blue'}>
      {t(`karta.mode.${mode}`)}
      {language !== 'am' && <span className="ml-1 opacity-70">{t(`karta.mode.${mode}_native`)}</span>}
    </Badge>
  );
};

export const RulesSummary: React.FC<{ rules: KartaRules; turnSeconds?: number; className?: string }> = ({ rules, turnSeconds, className }) => {
  const { t } = useV2Text();
  return (
    <div className={cx('flex flex-wrap items-center gap-1.5', className)}>
      <ModeBadge mode={rules.mode} />
      {ruleChips(t, rules, turnSeconds).map((chip) => (
        <Badge key={chip}>{chip}</Badge>
      ))}
    </div>
  );
};

/** "Free", or the coins each player stakes. */
export const StakeTag: React.FC<{ stake: number; className?: string }> = ({ stake, className }) => {
  const { t, coins } = useV2Text();
  return stake > 0 ? (
    <Badge tone="amber" className={className}>
      <CoinIcon className="size-3.5" /> {coins(stake)}
    </Badge>
  ) : (
    <Badge tone="green" className={className}>
      {t('karta.stake.free')}
    </Badge>
  );
};

/** What the winner of a full table takes. */
export const prizeFor = (stake: number, players: number, feeBps: number) => (stake > 0 ? splitPot(stake * players, feeBps, 1).prizeEach : 0);

/** "100 each · winner takes 450" for a coin table. */
export const StakeLine: React.FC<{ stake: number; players: number; feeBps: number; className?: string }> = ({ stake, players, feeBps, className }) => {
  const { t, coins } = useV2Text();
  return (
    <p className={cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-300', className)}>
      <span className="inline-flex items-center gap-1.5">
        <CoinIcon className="size-4" />
        {t('dama.stake.each', { amount: coins(stake) })}
      </span>
      <span className="text-gray-600">·</span>
      <span className="text-amber-200">{t('dama.stake.winner_takes', { amount: coins(prizeFor(stake, players, feeBps)) })}</span>
      {feeBps > 0 && <span className="text-xs text-gray-500">({t('dama.stake.fee', { percent: feeBps / 100 })})</span>}
    </p>
  );
};

/** What a finished coin table did to my coins. */
export const CoinOutcome: React.FC<{ stake: number; payout: number }> = ({ stake, payout }) => {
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

// --- The table log ---

export function logText(t: T, entry: KartaLogEntry, names: string[]): string {
  const name = (seat: number) => names[seat] ?? '—';
  switch (entry.kind) {
    case 'deal':
      return t('karta.log.deal', { round: entry.round, name: name(entry.dealer) });
    case 'draw':
      return entry.source === 'discard' && entry.card !== undefined
        ? t('karta.log.draw_discard', { name: name(entry.seat), card: cardLabel(entry.card) })
        : t('karta.log.draw_stock', { name: name(entry.seat) });
    case 'return':
      return t('karta.log.return', { name: name(entry.seat), card: cardLabel(entry.card) });
    case 'open':
      return t('karta.log.open', { name: name(entry.seat), points: entry.points });
    case 'meld':
      return entry.count === 1 ? t('karta.log.meld', { name: name(entry.seat) }) : t('karta.log.melds', { name: name(entry.seat), count: entry.count });
    case 'layoff':
      return entry.count === 1 ? t('karta.log.layoff_one', { name: name(entry.seat) }) : t('karta.log.layoff', { name: name(entry.seat), count: entry.count });
    case 'swap':
      return t('karta.log.swap', { name: name(entry.seat) });
    case 'discard':
      return t('karta.log.discard', { name: name(entry.seat), card: cardLabel(entry.card) });
    case 'out':
      return t(entry.clean ? 'karta.log.out_clean' : 'karta.log.out', { name: name(entry.seat) });
    case 'callout':
      return t(entry.caught ? 'karta.log.caught' : 'karta.log.wrong', { caller: name(entry.seat), name: name(entry.target) });
    case 'penalty':
      return t('karta.log.penalty', { name: name(entry.seat) });
    case 'reshuffle':
      return t('karta.log.reshuffle');
    case 'blocked':
      return t('karta.log.blocked');
    case 'timeout':
      return t('karta.log.timeout', { name: name(entry.seat) });
    case 'left':
      return t('karta.log.left', { name: name(entry.seat) });
    case 'eliminated':
      return t('karta.log.eliminated', { name: name(entry.seat) });
  }
}

const LOG_TONES: Partial<Record<KartaLogEntry['kind'], string>> = {
  open: 'text-emerald-200',
  out: 'text-amber-200 font-semibold',
  callout: 'text-rose-200',
  penalty: 'text-rose-300',
  eliminated: 'text-rose-300',
  left: 'text-gray-400',
  timeout: 'text-gray-400',
  deal: 'text-sky-200',
};

export const LogList: React.FC<{ log: KartaLogEntry[]; names: string[]; className?: string }> = ({ log, names, className }) => {
  const { t } = useV2Text();
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log.length, log[log.length - 1]?.seq]);
  return (
    <div ref={scroller} className={cx('overflow-y-auto overscroll-contain', className)}>
      <ol className="space-y-0.5" aria-live="polite">
        {log.map((entry, i) => (
          <li
            key={`${entry.seq}-${i}`}
            className={cx(
              'rounded-md px-2 py-1 text-[13px] leading-snug text-gray-300 odd:bg-white/[0.025]',
              LOG_TONES[entry.kind],
              i === log.length - 1 && 'bg-amber-400/10',
            )}
          >
            {logText(t, entry, names)}
          </li>
        ))}
      </ol>
    </div>
  );
};

// --- Sounds ---

export function useSoundSetting() {
  return usePersistentState('bingo_v2_karta_sound', true);
}

/** Plays a sound for what just happened at the table, and one for my turn. */
export function useKartaSounds(view: KartaView | null, mySeat: number | null, enabled: boolean) {
  const lastSeq = useRef<number | null>(null);
  const myTurnBefore = useRef(false);
  useEffect(() => {
    if (!view) return;
    const previous = lastSeq.current;
    lastSeq.current = view.seq;
    const myTurn = mySeat !== null && view.turn === mySeat && (view.phase === 'draw' || view.phase === 'play');
    const turnStarted = myTurn && !myTurnBefore.current;
    myTurnBefore.current = myTurn;
    if (previous === null || view.seq <= previous) return;
    // Sound and the buzz go together under the speaker button.
    if (!enabled) return;
    if (turnStarted) buzz([16, 70, 16]);
    const fresh = view.log.filter((e) => e.seq > previous);
    const kinds = new Set(fresh.map((e) => e.kind));
    // Cards first, in the order they happen (the deal has its own sounds, played as the cards fly).
    let at = 0;
    for (const entry of fresh) {
      const mine = 'seat' in entry && entry.seat === mySeat;
      switch (entry.kind) {
        case 'draw':
        case 'penalty':
          cardSound('slide', { delay: at });
          at += 0.12;
          break;
        case 'return':
          cardSound('throw', { delay: at });
          at += 0.2;
          break;
        case 'open':
          break;
        case 'meld':
        case 'layoff':
        case 'swap':
          // My own melds sounded when I laid them out.
          if (mine) break;
          cardSound('lay', { delay: at, count: entry.kind === 'meld' ? 3 + Math.min(2, entry.count - 1) : Math.min(3, entry.count) });
          at += 0.3;
          break;
        case 'discard':
          // Someone else's card is thrown across the table; mine is put down.
          if (mine) cardSound('snap', { delay: at + 0.3 });
          else cardSound('throw', { delay: at + 0.22 });
          at += 0.25;
          break;
        case 'reshuffle':
          cardSound('shuffle', { delay: at });
          at += 1;
          break;
      }
    }
    if (view.result && (kinds.has('out') || kinds.has('blocked') || kinds.has('left') || kinds.has('eliminated'))) {
      const won = mySeat !== null && view.result.winners.includes(mySeat);
      cardSound(mySeat === null || won ? 'win' : 'lose', { delay: at + 0.3 });
    } else if (kinds.has('out')) cardSound('crown', { delay: at + 0.3 });
    else if (kinds.has('callout')) cardSound('alert');
    if (turnStarted) cardSound('turn', { delay: at + 0.25 });
  }, [view, mySeat, enabled]);
}

// --- On/off switch ---

export const Toggle: React.FC<{ label: string; description?: string; checked: boolean; onChange: (value: boolean) => void }> = ({
  label,
  description,
  checked,
  onChange,
}) => {
  const { t } = useV2Text();
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-200">{label}</span>
        {description && <span className="block text-xs text-gray-400">{description}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="text-xs font-semibold text-gray-400">{checked ? t('dama.rule.on') : t('dama.rule.off')}</span>
        <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span
          className={cx(
            'relative h-6 w-11 rounded-full ring-1 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300',
            checked ? 'bg-amber-400 ring-amber-400' : 'bg-white/10 ring-white/15',
          )}
          aria-hidden="true"
        >
          <span className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow transition-[left]', checked ? 'left-[1.375rem]' : 'left-0.5')} />
        </span>
      </span>
    </label>
  );
};

// --- Rules ---

export const RulesSheet: React.FC<{ open: boolean; onClose: () => void; rules?: KartaRules | null }> = ({ open, onClose, rules }) => {
  const { language } = useV2Text();
  const { config } = useV2();
  const [mode, setMode] = useState<KartaMode>(rules?.mode ?? 'konker');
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
  const section = (title: string, keys: string[], vars?: Record<string, string | number>) => (
    <>
      <h3 className="mt-5 mb-2 text-sm font-bold text-white">{t(title)}</h3>
      {list(keys, vars)}
    </>
  );

  return (
    <Modal open={open} onClose={onClose} title={t('karta.rules.title')} size="lg">
      <div className="max-h-[85dvh] overflow-y-auto p-5 sm:p-6" lang={lang}>
        <div className="flex flex-wrap items-center justify-between gap-3 pr-8">
          <h2 className="font-display text-xl font-bold text-white">{t('karta.rules.title')}</h2>
          <SegmentedControl
            label={t('karta.rules.language')}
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
            <p className="mb-2 text-xs font-semibold tracking-wider text-amber-200/80 uppercase">{t('karta.rules.this_game')}</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={rules.mode === 'konker' ? 'red' : 'blue'}>{t(`karta.mode.${rules.mode}`)}</Badge>
              {ruleChips(t, rules).map((chip) => (
                <Badge key={chip}>{chip}</Badge>
              ))}
            </div>
          </div>
        )}

        <p className="mt-4 text-sm text-gray-300">{t('karta.rules.intro')}</p>

        {section('karta.rules.melds_title', ['karta.rules.melds_1', 'karta.rules.melds_2', 'karta.rules.melds_3'])}
        <MeldExamples />
        {section('karta.rules.turn_title', ['karta.rules.turn_1', 'karta.rules.turn_2', 'karta.rules.turn_3', 'karta.rules.turn_4', 'karta.rules.turn_5'])}

        <SegmentedControl
          className="mt-5"
          label={t('karta.setup.game')}
          value={mode}
          onChange={setMode}
          options={KARTA_MODES.map((m) => {
            const name = t(`karta.mode.${m}`);
            const native = t(`karta.mode.${m}_native`);
            return { value: m, label: name === native ? name : `${name} · ${native}` };
          })}
        />
        <div className="mt-3">
          {mode === 'konker'
            ? list(['karta.rules.konker_1', 'karta.rules.konker_2', 'karta.rules.konker_3', 'karta.rules.konker_4', 'karta.rules.konker_5', 'karta.rules.konker_6'])
            : list(['karta.rules.seka_1', 'karta.rules.seka_2', 'karta.rules.seka_3', 'karta.rules.seka_4', 'karta.rules.seka_5'])}
        </div>

        {section('karta.rules.points_title', ['karta.rules.points_1', 'karta.rules.points_2', 'karta.rules.points_3', 'karta.rules.points_4'])}
        {mode === 'konker' && section('karta.rules.policing_title', ['karta.rules.policing_1', 'karta.rules.policing_2', 'karta.rules.policing_3'])}
        {section('karta.rules.terms_title', ['karta.rules.terms_suits', 'karta.rules.terms_faces', 'karta.rules.terms_words'])}
        {section('karta.rules.app_title', ['karta.rules.app_1', 'karta.rules.app_2', 'karta.rules.app_3'])}
        {config?.kartaStakesEnabled &&
          section('karta.rules.coins_title', ['karta.rules.coins_1', 'karta.rules.coins_2', 'karta.rules.coins_3'], { fee: config.houseFeePercent })}
      </div>
    </Modal>
  );
};

/** A set and a run, drawn small, under the meld rules. */
const MeldExamples: React.FC = () => {
  const card = (label: string, red: boolean, key: string) => (
    <span
      key={key}
      className={cx(
        '-ml-2 inline-flex h-11 w-8 flex-col items-start rounded-md bg-gradient-to-b from-white to-stone-100 px-1 pt-0.5 text-xs leading-none font-extrabold shadow ring-1 ring-black/15 first:ml-0',
        red ? 'text-rose-600' : 'text-gray-900',
      )}
    >
      {label}
    </span>
  );
  return (
    <div className="mt-3 flex flex-wrap gap-4" aria-hidden="true">
      <div className="flex">{[['9♠', false], ['9♥', true], ['9♦', true]].map(([l, r], i) => card(l as string, r as boolean, `s${i}`))}</div>
      <div className="flex">{[['5♣', false], ['6♣', false], ['7♣', false], ['8♣', false]].map(([l, r], i) => card(l as string, r as boolean, `r${i}`))}</div>
      <div className="flex">
        {card('Q♥', true, 'w1')}
        <span className="-ml-2 inline-flex h-11 w-8 items-start rounded-md bg-gradient-to-b from-white to-stone-100 px-1 pt-0.5 text-xs leading-none font-black text-violet-700 shadow ring-1 ring-black/15">
          ★
        </span>
        {card('A♥', true, 'w2')}
      </div>
    </div>
  );
};

// --- Icons ---

/** Two fanned cards: the Karta icon. */
export const KartaGlyph: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className ?? 'size-5'} aria-hidden="true">
    <rect x="3.2" y="4.6" width="10.5" height="15" rx="1.8" transform="rotate(-12 8.5 12)" fill="#f8fafc" stroke="#1f2937" strokeWidth="0.9" />
    <rect x="9.6" y="3.6" width="10.5" height="15" rx="1.8" transform="rotate(10 14.8 11)" fill="#fff7ed" stroke="#1f2937" strokeWidth="0.9" />
    <path d="M14.9 14.6s-3-1.9-3-3.9a1.6 1.6 0 0 1 3-.8 1.6 1.6 0 0 1 3 .8c0 2-3 3.9-3 3.9Z" fill="#e11d48" />
    <path d="M6.3 8.2 7.6 10l-1.3 1.8L5 10Z" fill="#111827" transform="rotate(-12 6.3 10)" />
  </svg>
);

type IconProps = { className?: string };
const Stroke: React.FC<IconProps & { d: string }> = ({ className, d }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className ?? 'size-5'} aria-hidden="true">
    <path d={d} />
  </svg>
);
export const SortIcon: React.FC<IconProps> = ({ className }) => <Stroke className={className} d="M3 7.5 7.5 3m0 0L12 7.5M7.5 3v13.5m13.5 0L16.5 21m0 0L12 16.5m4.5 4.5V7.5" />;
export const LayersIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M6.429 9.75 2.25 12l4.179 2.25m0-4.5 5.571 3 5.571-3m-11.142 0L2.25 7.5 12 2.25l9.75 5.25-4.179 2.25m0 0L21.75 12l-4.179 2.25m0 0 4.179 2.25L12 21.75 2.25 16.5l4.179-2.25m11.142 0-5.571 3-5.571-3" />
);
export const PlusIcon: React.FC<IconProps> = ({ className }) => <Stroke className={className} d="M12 4.5v15m7.5-7.5h-15" />;
export const SwapIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
);
export const MegaphoneIcon: React.FC<IconProps> = ({ className }) => (
  <Stroke className={className} d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 1 1 0-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 0 1-1.44-4.282m3.102.069a18.03 18.03 0 0 1-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 0 1 8.835 2.535M10.34 6.66a23.847 23.847 0 0 0 8.835-2.535m0 0A23.74 23.74 0 0 0 18.795 3m.38 1.125a23.91 23.91 0 0 1 1.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 0 0 1.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 0 1 0 3.46" />
);
export const ReturnIcon: React.FC<IconProps> = ({ className }) => <Stroke className={className} d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />;
