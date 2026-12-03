import crypto from 'crypto';
import type { BingoCard } from '../../types';
import { BINGO_LETTERS, NUMBER_RANGES } from '../../constants';
import { deriveDrawSequence, hexToBytes, type HmacSha256 } from '../../v2/shared/fairness';

export const nodeHmac: HmacSha256 = async (keyHex, message) =>
  new Uint8Array(crypto.createHmac('sha256', Buffer.from(hexToBytes(keyHex))).update(message, 'utf8').digest());

export const newSeed = () => crypto.randomBytes(32).toString('hex');
export const seedHash = (seedHex: string) => crypto.createHash('sha256').update(Buffer.from(seedHex, 'hex')).digest('hex');

export const drawSequence = (seedHex: string, hubId: string) => deriveDrawSequence(seedHex, hubId, nodeHmac);

/** A standard 75-ball card from the OS CSPRNG (players cannot predict or bias cards). */
export function randomCard(): BingoCard {
  const card: BingoCard = Array.from({ length: 5 }, () => Array(5).fill(0));
  BINGO_LETTERS.forEach((letter, col) => {
    const [min, max] = NUMBER_RANGES[letter];
    const pool = Array.from({ length: max - min + 1 }, (_, i) => min + i);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (let row = 0; row < 5; row++) {
      card[row][col] = col === 2 && row === 2 ? 'FREE' : pool[row];
    }
  });
  return card;
}

export const cardKey = (card: BingoCard) => card.map((row) => row.join(',')).join('|');

/** Short, unambiguous join code (no 0/O/1/I). */
export function hubCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[crypto.randomInt(alphabet.length)];
  return code;
}
