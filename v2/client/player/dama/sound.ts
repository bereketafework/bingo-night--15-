// Dama sounds, synthesised with WebAudio so there is nothing to download.
export type DamaSound = 'move' | 'capture' | 'crown' | 'win' | 'lose' | 'draw' | 'alert';

let audio: AudioContext | null = null;
/** The page's one audio context (Karta's card sounds share it). */
export function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audio) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audio = new Ctor();
  }
  if (audio.state === 'suspended') audio.resume().catch(() => {});
  return audio;
}

/** A short wooden knock: a falling tone plus a filtered click. */
function knock(ctx: AudioContext, at: number, pitch: number, volume: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(pitch, at);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.4, at + 0.08);
  gain.gain.setValueAtTime(volume, at);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.11);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.12);

  const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.03), ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const noiseGain = ctx.createGain();
  source.buffer = noise;
  filter.type = 'bandpass';
  filter.frequency.value = pitch * 4;
  noiseGain.gain.value = volume * 0.8;
  source.connect(filter).connect(noiseGain).connect(ctx.destination);
  source.start(at);
}

function tone(ctx: AudioContext, at: number, frequency: number, duration: number, volume = 0.12) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(frequency, at);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(volume, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + duration + 0.02);
}

export function playSound(kind: DamaSound): void {
  const ctx = context();
  if (!ctx) return;
  const now = ctx.currentTime + 0.01;
  switch (kind) {
    case 'move':
      knock(ctx, now, 420, 0.22);
      break;
    case 'capture':
      knock(ctx, now, 520, 0.25);
      knock(ctx, now + 0.075, 680, 0.22);
      break;
    case 'crown':
      tone(ctx, now, 784, 0.3);
      tone(ctx, now + 0.12, 1175, 0.45);
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(ctx, now + i * 0.11, f, 0.4));
      break;
    case 'lose':
      [392, 330, 262].forEach((f, i) => tone(ctx, now + i * 0.16, f, 0.45, 0.1));
      break;
    case 'draw':
      tone(ctx, now, 587, 0.3);
      tone(ctx, now + 0.18, 587, 0.35);
      break;
    case 'alert':
      tone(ctx, now, 880, 0.25, 0.08);
      break;
  }
}
