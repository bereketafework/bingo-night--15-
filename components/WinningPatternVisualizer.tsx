
import React, { useMemo } from 'react';
import { WinningPattern } from '../types';

interface WinningPatternVisualizerProps {
  pattern: WinningPattern;
  size?: 'tiny' | 'small' | 'normal';
}

const getPatternCells = (pattern: WinningPattern): boolean[][] => {
  const grid = Array.from({ length: 5 }, () => Array(5).fill(false));
  const size = 5;

  switch (pattern) {
    case WinningPattern.ANY_LINE: // For "Any Line", we just show one example, e.g., center horizontal
      for (let c = 0; c < size; c++) grid[2][c] = true;
      break;
    case WinningPattern.TWO_LINES: // Show two example lines
      for (let c = 0; c < size; c++) grid[1][c] = true;
      for (let c = 0; c < size; c++) grid[3][c] = true;
      break;
    case WinningPattern.X_PATTERN:
      for (let i = 0; i < size; i++) {
        grid[i][i] = true;
        grid[i][size - 1 - i] = true;
      }
      break;
    case WinningPattern.RECTANGLE:
      for (let i = 0; i < size; i++) {
        grid[0][i] = true;
        grid[size - 1][i] = true;
        grid[i][0] = true;
        grid[i][size - 1] = true;
      }
      break;
    case WinningPattern.FOUR_CORNERS:
      grid[0][0] = true;
      grid[0][size - 1] = true;
      grid[size - 1][0] = true;
      grid[size - 1][size - 1] = true;
      break;
    case WinningPattern.FULL_HOUSE_75:
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          grid[r][c] = true;
        }
      }
      grid[2][2] = false; // Usually free space isn't counted
      break;
    default:
      break;
  }
  return grid;
};

const SIZES = {
  tiny: { box: 'size-7 p-0.5', gap: 'gap-px', cell: 'rounded-[1px]' },
  small: { box: 'size-12 p-1', gap: 'gap-0.5', cell: 'rounded-[2px]' },
  normal: { box: 'size-20 p-1.5', gap: 'gap-1', cell: 'rounded-xs' },
};

const WinningPatternVisualizer: React.FC<WinningPatternVisualizerProps> = ({ pattern, size = 'normal' }) => {
  const cells = useMemo(() => getPatternCells(pattern), [pattern]);
  const s = SIZES[size];

  return (
    <div className={`shrink-0 rounded-md bg-black/40 ring-1 ring-white/10 ${s.box}`} aria-hidden="true">
      <div className={`grid h-full grid-cols-5 ${s.gap}`}>
        {cells.flat().map((isWinning, index) => (
          <div key={index} className={`${isWinning ? 'bg-amber-400' : 'bg-white/10'} ${s.cell}`} />
        ))}
      </div>
    </div>
  );
};

export default WinningPatternVisualizer;
