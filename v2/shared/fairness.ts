// Provably fair draws.
//
// When a hub is created the server picks a secret 32-byte seed and publishes only
// its SHA-256 hash. The order of all 75 numbers is derived from the seed, so it is
// fixed before anyone joins. When the game ends the seed is revealed; anyone can
// hash it, compare with the published hash and recompute the exact draw order.
//
// The derivation runs identically in Node (server) and in browsers (verification):
// the caller supplies the HMAC-SHA256 and SHA-256 primitives.

/** HMAC-SHA256(key = seed bytes, message = UTF-8 text). */
export type HmacSha256 = (keyHex: string, message: string) => Promise<Uint8Array>;
export type Sha256Hex = (dataHex: string) => Promise<string>;

export const BALL_COUNT = 75;

export const hexToBytes = (hex: string): Uint8Array => {
  if (!/^[0-9a-f]*$/i.test(hex) || hex.length % 2 !== 0) throw new Error('Invalid hex string');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

export const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The full draw order for a hub: a Fisher-Yates shuffle of 1..75 driven by the
 * byte stream HMAC(seed, "<hubId>:0"), HMAC(seed, "<hubId>:1"), ... Rejection
 * sampling keeps every permutation equally likely (no modulo bias).
 */
export async function deriveDrawSequence(seedHex: string, hubId: string, hmac: HmacSha256): Promise<number[]> {
  const numbers = Array.from({ length: BALL_COUNT }, (_, i) => i + 1);
  let block = 0;
  let buffer = new Uint8Array(0);
  let pos = 0;

  const nextUint32 = async (): Promise<number> => {
    if (pos + 4 > buffer.length) {
      buffer = await hmac(seedHex, `${hubId}:${block++}`);
      pos = 0;
    }
    const value = ((buffer[pos] << 24) | (buffer[pos + 1] << 16) | (buffer[pos + 2] << 8) | buffer[pos + 3]) >>> 0;
    pos += 4;
    return value;
  };

  const randomBelow = async (n: number): Promise<number> => {
    const limit = Math.floor(0x1_0000_0000 / n) * n;
    for (;;) {
      const value = await nextUint32();
      if (value < limit) return value % n;
    }
  };

  for (let i = numbers.length - 1; i > 0; i--) {
    const j = await randomBelow(i + 1);
    [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
  }
  return numbers;
}

/** Browser implementations (Web Crypto), used by the "verify this game" view. */
export const webCryptoHmac: HmacSha256 = async (keyHex, message) => {
  const key = await crypto.subtle.importKey('raw', hexToBytes(keyHex) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return new Uint8Array(signature);
};

export const webCryptoSha256: Sha256Hex = async (dataHex) =>
  bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', hexToBytes(dataHex) as BufferSource)));

/** Recomputes a finished game's draw and checks it against what was published. */
export async function verifyDraw(input: {
  hubId: string;
  seed: string;
  seedHash: string;
  called: number[];
}): Promise<{ hashMatches: boolean; sequenceMatches: boolean; sequence: number[] }> {
  const hash = await webCryptoSha256(input.seed);
  const sequence = await deriveDrawSequence(input.seed, input.hubId, webCryptoHmac);
  const sequenceMatches = input.called.every((n, i) => sequence[i] === n);
  return { hashMatches: hash === input.seedHash, sequenceMatches, sequence };
}
