// Dama pieces drawn as bottle caps (korki), the way the game is played on street
// boards: a crimped crown cap, and a king as a second cap stacked on top.
import React from 'react';
import type { Side } from '../../../shared/dama/rules';
import { cx } from '../../../../components/ui';

const TEETH = 21;
/** The crimped skirt of a crown cap: 21 rounded flutes. */
const CRIMP = (() => {
  const inner = 42;
  const outer = 49.5;
  const point = (angle: number, radius: number) => `${(Math.cos(angle) * radius).toFixed(2)} ${(Math.sin(angle) * radius).toFixed(2)}`;
  let d = '';
  for (let i = 0; i < TEETH; i++) {
    const a0 = (i / TEETH) * Math.PI * 2 - Math.PI / 2;
    const a1 = ((i + 1) / TEETH) * Math.PI * 2 - Math.PI / 2;
    if (i === 0) d += `M${point(a0, inner)}`;
    d += ` Q${point((a0 + a1) / 2, outer)} ${point(a1, inner)}`;
  }
  return `${d}Z`;
})();

const RIM: Record<Side, string> = { light: '#8c7444', dark: '#4a0b07' };
const RING: Record<Side, string> = { light: '#b59a62', dark: '#ff9d8c' };

/** Gradients shared by every cap on the page. Render once near the board. */
export const CapDefs: React.FC = () => (
  <svg width="0" height="0" className="pointer-events-none absolute" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="dama-skirt-light" x1="0" y1="0" x2="0.3" y2="1">
        <stop offset="0" stopColor="#f7ecd2" />
        <stop offset="0.55" stopColor="#cdb383" />
        <stop offset="1" stopColor="#8f7546" />
      </linearGradient>
      <radialGradient id="dama-top-light" cx="0.36" cy="0.3" r="0.85">
        <stop offset="0" stopColor="#fffdf7" />
        <stop offset="0.5" stopColor="#f0e2c0" />
        <stop offset="1" stopColor="#d3bb87" />
      </radialGradient>
      <linearGradient id="dama-skirt-dark" x1="0" y1="0" x2="0.3" y2="1">
        <stop offset="0" stopColor="#f06a5c" />
        <stop offset="0.55" stopColor="#b0261c" />
        <stop offset="1" stopColor="#5c0c08" />
      </linearGradient>
      <radialGradient id="dama-top-dark" cx="0.36" cy="0.3" r="0.85">
        <stop offset="0" stopColor="#ff9a88" />
        <stop offset="0.5" stopColor="#dc3a2d" />
        <stop offset="1" stopColor="#9a1b13" />
      </radialGradient>
      <linearGradient id="dama-gold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff1b0" />
        <stop offset="0.5" stopColor="#f6b93b" />
        <stop offset="1" stopColor="#b7700f" />
      </linearGradient>
    </defs>
  </svg>
);

const CapShape: React.FC<{ side: Side }> = ({ side }) => (
  <>
    <path d={CRIMP} fill={`url(#dama-skirt-${side})`} stroke={RIM[side]} strokeWidth="1.2" />
    <circle r="35.5" fill={`url(#dama-top-${side})`} stroke={RIM[side]} strokeOpacity="0.35" strokeWidth="1" />
    <circle r="29" fill="none" stroke={RING[side]} strokeOpacity="0.55" strokeWidth="1.6" />
    <ellipse cx="-11" cy="-15" rx="13" ry="7" fill="#fff" opacity="0.3" transform="rotate(-32 -11 -15)" />
  </>
);

const Crown: React.FC = () => (
  <g className="animate-dama-crown" style={{ transformBox: 'fill-box', transformOrigin: 'center' }}>
    <path
      d="M-15 7 L-17 -9 L-7.5 -1.5 L0 -14 L7.5 -1.5 L17 -9 L15 7 Z"
      fill="url(#dama-gold)"
      stroke="#7a3d06"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <rect x="-15" y="7" width="30" height="5.5" rx="1.5" fill="url(#dama-gold)" stroke="#7a3d06" strokeWidth="1.4" />
    <circle cx="0" cy="-14" r="2.6" fill="#fff6d0" stroke="#7a3d06" strokeWidth="1" />
    <circle cx="-17" cy="-9" r="2.2" fill="#fff6d0" stroke="#7a3d06" strokeWidth="1" />
    <circle cx="17" cy="-9" r="2.2" fill="#fff6d0" stroke="#7a3d06" strokeWidth="1" />
  </g>
);

/** One piece. Size it from the outside (it fills its box). */
export const Cap: React.FC<{
  side: Side;
  king?: boolean;
  lifted?: boolean;
  fading?: boolean;
  className?: string;
}> = ({ side, king, lifted, fading, className }) => (
  <svg
    viewBox="-52 -52 104 104"
    className={cx('dama-cap', lifted && 'is-lifted', fading && 'is-fading', className)}
    aria-hidden="true"
    focusable="false"
  >
    {king ? (
      <>
        {/* The cap underneath peeks out below the top one. */}
        <g transform="translate(0 6) scale(0.97)" opacity="0.95">
          <CapShape side={side} />
        </g>
        <g transform="translate(0 -4) scale(0.93)">
          <CapShape side={side} />
          <Crown />
        </g>
      </>
    ) : (
      <CapShape side={side} />
    )}
  </svg>
);

/** A small flat cap for lists and player bars. */
export const MiniCap: React.FC<{ side: Side; king?: boolean; className?: string }> = ({ side, king, className }) => (
  <Cap side={side} king={king} className={cx('drop-shadow-[0_1px_1px_rgb(0_0_0/0.5)]', className ?? 'size-5')} />
);
