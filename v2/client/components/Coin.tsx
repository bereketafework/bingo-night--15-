import React, { useEffect, useState } from 'react';
import { cx } from '../../../components/ui';
import { useV2Text } from '../i18n';
import { CoinSpinner } from './CoinSpinner';

export const COIN_SVG = '/v2/coin.svg';
export const COIN_GLB = '/v2/coin.glb';
export const COIN_POSTER = '/v2/coin-3d.png';

/** The Bingo Night coin as a flat icon (decorative: pair it with a number or label). */
export const CoinIcon: React.FC<{ className?: string }> = ({ className }) => (
  <img src={COIN_SVG} alt="" aria-hidden="true" draggable={false} className={cx('inline-block shrink-0 select-none drop-shadow', className ?? 'size-5')} />
);

/** A coin amount with the coin icon, e.g. (coin) 1,250. */
export const CoinAmount: React.FC<{
  value: number;
  signed?: boolean;
  className?: string;
  iconClassName?: string;
  tone?: 'auto' | 'plain';
}> = ({ value, signed, className, iconClassName, tone = 'plain' }) => {
  const { coins, signedCoins, t } = useV2Text();
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 font-mono font-bold tabular-nums',
        tone === 'auto' && (value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-gray-300'),
        className,
      )}
    >
      <CoinIcon className={iconClassName ?? 'size-[1.15em]'} />
      <span>{signed ? signedCoins(value) : coins(value)}</span>
      <span className="sr-only">{t('common.coins')}</span>
    </span>
  );
};

// --- 3D coin ---

let modelViewerLoad: Promise<unknown> | null = null;
const loadModelViewer = () => (modelViewerLoad ??= import('@google/model-viewer'));

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * The 3D coin model (GLB), loaded on demand. Falls back to a gently spinning
 * flat coin while loading, when WebGL is unavailable, or for reduced motion.
 */
export const Coin3D: React.FC<{ className?: string; interactive?: boolean; label?: string }> = ({ className, interactive = false, label }) => {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const reduced = prefersReducedMotion();
  const { t } = useV2Text();

  useEffect(() => {
    if (reduced) return;
    let cancelled = false;
    loadModelViewer()
      .then(() => !cancelled && setReady(true))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [reduced]);

  if (!ready || failed || reduced) {
    return (
      <div className={cx('grid place-items-center', className)} role="img" aria-label={label ?? t('app.coin')}>
        <CoinSpinner className="size-[78%] drop-shadow-[0_12px_24px_rgba(251,191,36,0.25)]" />
      </div>
    );
  }

  return (
    <model-viewer
      src={COIN_GLB}
      poster={COIN_POSTER}
      alt={label ?? t('app.coin')}
      auto-rotate=""
      auto-rotate-delay="0"
      rotation-per-second="40deg"
      camera-controls={interactive ? '' : undefined}
      disable-zoom=""
      disable-pan=""
      interaction-prompt="none"
      shadow-intensity="0.8"
      exposure="1.15"
      environment-image="neutral"
      loading="eager"
      style={{ background: 'transparent', ['--poster-color' as any]: 'transparent' }}
      class={cx('block', className)}
    />
  );
};
