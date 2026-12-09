// Card sounds for the Karta table, made with WebAudio from filtered noise (paper on
// cloth), so there is nothing to download: the riffle of a shuffle, the flick of a
// dealt or thrown card, the slide of a draw, the snap of a card landing, a meld laid
// down, a card turned over, and a soft chime when it is my turn. On phones the
// player's own finger also gets a short buzz.
import { context, playSound } from '../../dama/sound';

export type CardSound =
  | 'shuffle'
  | 'deal'
  | 'throw'
  | 'slide'
  | 'snap'
  | 'flip'
  | 'pick'
  | 'lay'
  | 'turn'
  | 'pop'
  | 'win'
  | 'lose'
  | 'alert'
  | 'crown';

let noise: { ctx: AudioContext; buffer: AudioBuffer } | null = null;
/** One second of white noise, made once and reused by every sound. */
function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noise?.ctx === ctx) return noise.buffer;
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  noise = { ctx, buffer };
  return buffer;
}

interface BurstOptions {
  freq: number;
  /** Where the band ends up (a swish rises or falls). */
  sweep?: number;
  q?: number;
  length: number;
  volume: number;
  attack?: number;
  type?: BiquadFilterType;
}

/** A burst of filtered noise. */
function burst(ctx: AudioContext, at: number, { freq, sweep, q = 1, length, volume, attack = 0.004, type = 'bandpass' }: BurstOptions) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(freq, at);
  if (sweep) filter.frequency.exponentialRampToValueAtTime(sweep, at + length);
  filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start(at, Math.random() * 0.8, length + 0.05);
}

/** The soft low body of a card landing on cloth. */
function thump(ctx: AudioContext, at: number, pitch: number, volume: number, length = 0.06) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(pitch, at);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.55, at + length);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

function bell(ctx: AudioContext, at: number, freq: number, length: number, volume: number) {
  for (const [ratio, level] of [
    [1, 1],
    [2.01, 0.3],
  ] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * ratio, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume * level, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }
}

const flick = (ctx: AudioContext, at: number, volume: number) =>
  burst(ctx, at, { freq: 2200 + Math.random() * 500, sweep: 5200, q: 0.8, length: 0.075, volume });
const snap = (ctx: AudioContext, at: number, volume: number) => {
  burst(ctx, at, { freq: 1500 + Math.random() * 400, q: 1.4, length: 0.035, volume });
  thump(ctx, at, 150 + Math.random() * 30, volume * 0.5);
};

/** The riffle: the deck split in two, the halves falling together card by card, then squared up. */
function riffle(ctx: AudioContext, at: number) {
  burst(ctx, at, { freq: 900, sweep: 1800, q: 0.7, length: 0.14, attack: 0.03, volume: 0.08 });
  const clicks = 28;
  for (let i = 0; i < clicks; i++) {
    const p = i / (clicks - 1);
    // Slow, then fast, then slow again, as the thumbs let the cards go.
    const time = 0.2 + 0.55 * (p - Math.sin(p * 2 * Math.PI) * 0.06);
    const swell = Math.sin(p * Math.PI) * 0.06 + 0.035;
    burst(ctx, at + time + Math.random() * 0.006, { freq: 2800 + Math.random() * 1800, q: 3, length: 0.014, attack: 0.002, volume: swell });
  }
  burst(ctx, at + 0.8, { freq: 2600, sweep: 900, q: 0.8, length: 0.22, attack: 0.02, volume: 0.09 });
  snap(ctx, at + 1.04, 0.16);
}

/** Plays a card sound, `delay` seconds from now (WebAudio keeps the timing exact). */
export function cardSound(kind: CardSound, opts: { delay?: number; count?: number } = {}): void {
  if (kind === 'win' || kind === 'lose' || kind === 'alert' || kind === 'crown') {
    if (opts.delay) window.setTimeout(() => playSound(kind), opts.delay * 1000);
    else playSound(kind);
    return;
  }
  const ctx = context();
  if (!ctx) return;
  const at = ctx.currentTime + 0.01 + (opts.delay ?? 0);
  switch (kind) {
    case 'shuffle':
      riffle(ctx, at);
      break;
    case 'deal':
      flick(ctx, at, 0.11);
      break;
    case 'throw':
      flick(ctx, at, 0.16);
      snap(ctx, at + 0.36, 0.18);
      break;
    case 'slide':
      burst(ctx, at, { freq: 800, sweep: 2400, q: 0.7, length: 0.16, attack: 0.03, volume: 0.13 });
      break;
    case 'snap':
      snap(ctx, at, 0.2);
      break;
    case 'flip':
      burst(ctx, at, { freq: 1100, sweep: 3800, q: 1, length: 0.06, volume: 0.1 });
      burst(ctx, at + 0.05, { freq: 2600, q: 2, length: 0.02, volume: 0.07 });
      break;
    case 'pick':
      burst(ctx, at, { freq: 3400, q: 2, length: 0.025, volume: 0.07 });
      break;
    case 'lay':
      for (let i = 0; i < Math.max(1, Math.min(5, opts.count ?? 3)); i++) snap(ctx, at + i * 0.075, 0.17 - i * 0.015);
      break;
    case 'turn':
      bell(ctx, at, 784, 0.5, 0.06);
      bell(ctx, at + 0.13, 1175, 0.7, 0.05);
      break;
    case 'pop': {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, at);
      osc.frequency.exponentialRampToValueAtTime(920, at + 0.07);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.07, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.12);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.14);
      break;
    }
  }
}

const touchScreen = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/** A short buzz on phones, only after the player has touched the page (browsers refuse it before). */
export function buzz(pattern: number | number[]): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function' || !touchScreen()) return;
  const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (activation && !activation.hasBeenActive) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Not allowed here: no buzz.
  }
}
