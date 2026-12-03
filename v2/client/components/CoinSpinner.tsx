// The spinning 3D coin used for every loading state in version 2.
// Deliberately dependency-free (no translations, no 3D library) so it can show
// up instantly, even before the rest of the app has loaded.
import React from 'react';
import { cx } from '../../../components/ui';

const COIN_SVG = '/v2/coin.svg';
/** Coin thickness as a share of its diameter (container units: 1cqw = 1% of the width). */
const DEPTH = 9;
const EDGE_LAYERS = 12;

const edgeOffsets = Array.from({ length: EDGE_LAYERS }, (_, i) => -DEPTH / 2 + (DEPTH * (i + 0.5)) / EDGE_LAYERS);

/** Inline spinning coin. Size it with a class (default: 1.15em, like an icon in a button). */
export const CoinSpinner: React.FC<{ className?: string }> = ({ className }) => (
  <span className={cx('coin-loader', className ?? 'size-[1.15em]')} aria-hidden="true">
    <span className="coin-loader-body">
      {edgeOffsets.map((z) => (
        <span key={z} className="coin-loader-edge" style={{ transform: `translateZ(${z}cqw)` }} />
      ))}
      <img src={COIN_SVG} alt="" draggable={false} className="coin-loader-face" style={{ transform: `translateZ(${DEPTH / 2}cqw)` }} />
      <img
        src={COIN_SVG}
        alt=""
        draggable={false}
        className="coin-loader-face"
        style={{ transform: `rotateY(180deg) translateZ(${DEPTH / 2}cqw)` }}
      />
    </span>
  </span>
);

const SIZES = { sm: 'size-8', md: 'size-14', lg: 'size-24' } as const;

/** A centred loading block: the spinning coin, an optional message, announced to screen readers. */
export const CoinLoader: React.FC<{ label?: React.ReactNode; size?: keyof typeof SIZES; className?: string }> = ({
  label,
  size = 'md',
  className,
}) => (
  <div className={cx('flex flex-col items-center justify-center gap-3 text-sm text-gray-400', className)} role="status" aria-live="polite">
    <CoinSpinner className={cx(SIZES[size], 'drop-shadow-[0_10px_22px_rgba(251,191,36,0.22)]')} />
    {label ? <p>{label}</p> : <span className="sr-only">Loading</span>}
  </div>
);

/** A full-height loading screen (app start, connecting...). */
export const CoinSplash: React.FC<{ label?: React.ReactNode }> = ({ label }) => (
  <div className="flex min-h-dvh items-center justify-center">
    <CoinLoader size="lg" label={label} />
  </div>
);
