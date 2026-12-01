import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FilterPeriod, GameAuditLog } from '../types';
import { useLanguage } from '../contexts/LanguageContext';
import { Button, EmptyState, cx } from './ui';

// Dark-mode categorical slots 1 and 2, validated against the panel surface (#0d1320).
const SERIES = { prizes: '#338ced', profit: '#e76624' };
const SURFACE_GAP = 2;
const MAX_BAR = 24;
const HEIGHT = 240;
const MARGIN = { top: 12, right: 8, bottom: 28, left: 56 };

interface Bucket {
  label: string;
  fullLabel: string;
  stakes: number;
  prizes: number;
  profit: number;
  games: number;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

function buildBuckets(logs: GameAuditLog[], period: FilterPeriod, locale: string): Bucket[] {
  const today = startOfDay(new Date());
  const logDays = logs.map((l) => startOfDay(new Date(l.startTime)).getTime());
  let start = new Date(today);
  if (period === '7d') start.setDate(start.getDate() - 7);
  else if (period === '30d') start.setDate(start.getDate() - 30);
  else if (logDays.length) start = new Date(Math.min(...logDays));
  if (logDays.length) start = new Date(Math.min(start.getTime(), ...logDays));

  const spanDays = Math.round((today.getTime() - start.getTime()) / 86_400_000) + 1;
  const monthly = spanDays > 92;
  const keyOf = (d: Date) => (monthly ? `${d.getFullYear()}-${d.getMonth()}` : d.toDateString());

  const buckets = new Map<string, Bucket>();
  const cursor = monthly ? new Date(start.getFullYear(), start.getMonth(), 1) : new Date(start);
  while (cursor <= today) {
    buckets.set(keyOf(cursor), {
      label: cursor.toLocaleDateString(locale, monthly ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' }),
      fullLabel: cursor.toLocaleDateString(locale, monthly ? { month: 'long', year: 'numeric' } : { weekday: 'short', month: 'long', day: 'numeric' }),
      stakes: 0,
      prizes: 0,
      profit: 0,
      games: 0,
    });
    if (monthly) cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
  }

  for (const log of logs) {
    const bucket = buckets.get(keyOf(startOfDay(new Date(log.startTime))));
    if (!bucket) continue;
    const stakes = log.settings.stake * log.settings.numberOfPlayers;
    bucket.stakes += stakes;
    bucket.prizes += log.settings.prize;
    bucket.profit += stakes - log.settings.prize;
    bucket.games += 1;
  }
  return [...buckets.values()];
}

const niceStep = (max: number, ticks = 4) => {
  const raw = max / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
};

const formatTick = (v: number) => (v >= 10_000 ? `$${(v / 1000).toLocaleString()}K` : `$${v.toLocaleString()}`);
const money = (v: number) => `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Rectangle with 4px rounded top corners and a square base. */
const topRoundedRect = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
};

/** Daily (or monthly, for long ranges) stakes split into prizes paid and house profit. */
const RevenueChart: React.FC<{ logs: GameAuditLog[]; period: FilterPeriod; loading?: boolean }> = ({ logs, period, loading }) => {
  const { t, t_str, language } = useLanguage();
  const locale = language === 'am' ? 'am-ET' : 'en-US';
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [showTable, logs.length === 0]);

  const buckets = useMemo(() => buildBuckets(logs, period, locale), [logs, period, locale]);
  const maxStakes = Math.max(0, ...buckets.map((b) => b.stakes));
  const step = maxStakes > 0 ? niceStep(maxStakes) : 1;
  const yMax = Math.max(step, Math.ceil(maxStakes / step) * step);
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);

  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const band = buckets.length ? innerWidth / buckets.length : innerWidth;
  const barWidth = Math.max(3, Math.min(MAX_BAR, band * 0.62));
  const y = (v: number) => MARGIN.top + innerHeight - (v / yMax) * innerHeight;
  const labelEvery = Math.max(1, Math.ceil(buckets.length / Math.max(1, Math.floor(innerWidth / 64))));

  const activeBucket = active !== null ? buckets[active] : null;
  const activeX = active !== null ? MARGIN.left + band * active + band / 2 : 0;

  if (!loading && logs.length === 0) {
    return <EmptyState title={t('no_reports')} description={t('chart_empty_hint')} className="py-10" />;
  }

  return (
    <div className={cx('transition-opacity', loading && 'opacity-50')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-4 text-sm text-gray-400" aria-label={t_str('legend')}>
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-[3px]" style={{ background: SERIES.prizes }} />
            {t('prizes_paid')}
          </li>
          <li className="flex items-center gap-2">
            <span className="size-3 rounded-[3px]" style={{ background: SERIES.profit }} />
            {t('house_profit')}
          </li>
        </ul>
        <Button size="sm" variant="ghost" onClick={() => setShowTable(!showTable)} aria-expanded={showTable}>
          {showTable ? t('show_chart') : t('show_table')}
        </Button>
      </div>

      {showTable ? (
        <div className="max-h-72 overflow-auto rounded-lg ring-1 ring-white/10">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-gray-900 text-left text-xs text-gray-400">
              <tr>
                <th className="px-3 py-2 font-medium">{t('date')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('games_played')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('total_stakes')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('prizes_paid')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('house_profit')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono tabular-nums text-gray-200">
              {buckets.filter((b) => b.games > 0).map((b) => (
                <tr key={b.fullLabel}>
                  <td className="px-3 py-1.5 font-sans">{b.fullLabel}</td>
                  <td className="px-3 py-1.5 text-right">{b.games}</td>
                  <td className="px-3 py-1.5 text-right">{money(b.stakes)}</td>
                  <td className="px-3 py-1.5 text-right">{money(b.prizes)}</td>
                  <td className="px-3 py-1.5 text-right">{money(b.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={containerRef} className="relative" onMouseLeave={() => setActive(null)}>
          <svg width="100%" height={HEIGHT} role="img" aria-label={t_str('revenue_chart_label')}>
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={MARGIN.left}
                  x2={MARGIN.left + innerWidth}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke={tick === 0 ? 'rgb(255 255 255 / 0.18)' : 'rgb(255 255 255 / 0.06)'}
                  strokeWidth={1}
                  shapeRendering="crispEdges"
                />
                <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-gray-500 font-mono text-[11px] tabular-nums">
                  {formatTick(tick)}
                </text>
              </g>
            ))}

            {buckets.map((b, i) => {
              const cx0 = MARGIN.left + band * i + band / 2;
              const x = cx0 - barWidth / 2;
              const prizeTop = y(b.prizes);
              const totalTop = y(b.stakes);
              const prizeHeight = MARGIN.top + innerHeight - prizeTop;
              const profitHeight = prizeTop - totalTop - (b.prizes > 0 ? SURFACE_GAP : 0);
              const isActive = active === i;
              return (
                <g
                  key={i}
                  tabIndex={b.games > 0 ? 0 : -1}
                  role="img"
                  aria-label={`${b.fullLabel}: ${t_str('total_stakes')} ${money(b.stakes)}, ${t_str('prizes_paid')} ${money(b.prizes)}, ${t_str('house_profit')} ${money(b.profit)}`}
                  onMouseEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="outline-none"
                  style={{ opacity: active !== null && !isActive ? 0.55 : 1, transition: 'opacity 150ms' }}
                >
                  {/* Hit target: the whole column band, much bigger than the bar. */}
                  <rect x={MARGIN.left + band * i} y={MARGIN.top} width={band} height={innerHeight} fill="transparent" />
                  {isActive && (
                    <rect x={MARGIN.left + band * i} y={MARGIN.top} width={band} height={innerHeight} fill="rgb(255 255 255 / 0.03)" />
                  )}
                  {b.prizes > 0 && (
                    <path
                      d={b.profit > 0 ? `M${x},${prizeTop}h${barWidth}v${prizeHeight}h${-barWidth}Z` : topRoundedRect(x, prizeTop, barWidth, prizeHeight)}
                      fill={SERIES.prizes}
                    />
                  )}
                  {b.profit > 0 && profitHeight > 0.5 && <path d={topRoundedRect(x, totalTop, barWidth, profitHeight)} fill={SERIES.profit} />}
                  {i % labelEvery === 0 && (
                    <text x={cx0} y={HEIGHT - 8} textAnchor="middle" className="fill-gray-500 text-[11px]">
                      {b.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          {activeBucket && (
            <div
              className={cx(
                'pointer-events-none absolute z-10 w-52 rounded-lg bg-gray-950/95 p-3 text-xs shadow-xl ring-1 ring-white/15',
                // Beside the column (on the side with room) so it never hides the bar or the controls.
                activeX > width / 2 && '-translate-x-full',
              )}
              style={{
                left: activeX > width / 2 ? activeX - barWidth / 2 - 12 : activeX + barWidth / 2 + 12,
                top: MARGIN.top + 4,
              }}
            >
              <p className="mb-2 font-semibold text-gray-300">{activeBucket.fullLabel}</p>
              <p className="flex items-baseline justify-between">
                <span className="text-gray-400">{t('total_stakes')}</span>
                <b className="font-mono text-sm text-white">{money(activeBucket.stakes)}</b>
              </p>
              {(['prizes', 'profit'] as const).map((key) => (
                <p key={key} className="mt-1 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-gray-400">
                    <span className="h-0.5 w-3 rounded" style={{ background: SERIES[key] }} />
                    {key === 'prizes' ? t('prizes_paid') : t('house_profit')}
                  </span>
                  <b className="font-mono text-gray-100">{money(activeBucket[key])}</b>
                </p>
              ))}
              <p className="mt-2 border-t border-white/10 pt-2 text-gray-500">{t('games_count', { count: activeBucket.games })}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RevenueChart;
