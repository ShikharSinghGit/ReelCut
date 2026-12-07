/**
 * Synthetic music for analyser tests. Each generator returns mono PCM at the
 * given rate, with exactly known beat times, so expected values are exact.
 */

export interface Synth {
  sampleRate: number;
  seconds: number;
}

/** Deterministic pseudo-random noise, so tests are reproducible. */
function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x80000000 - 1;
  };
}

/** Kick drum: a 55 Hz sine with a fast pitch and amplitude decay. All of its energy is in the bass band. */
export function addKick(out: Float32Array, sampleRate: number, time: number, gain = 0.9): void {
  const start = Math.round(time * sampleRate);
  const length = Math.round(0.18 * sampleRate);
  let phase = 0;
  for (let i = 0; i < length && start + i < out.length; i++) {
    const t = i / sampleRate;
    phase += (2 * Math.PI * (55 + 90 * Math.exp(-t * 40))) / sampleRate;
    out[start + i]! += gain * Math.sin(phase) * Math.exp(-t * 18);
  }
}

/** Hi-hat: short high-passed noise. Its energy is in the high band, with no bass. */
export function addHat(out: Float32Array, sampleRate: number, time: number, gain = 0.25, seed = 1): void {
  const rand = noise(seed + Math.round(time * 1000));
  const start = Math.round(time * sampleRate);
  const length = Math.round(0.04 * sampleRate);
  let prev = 0;
  for (let i = 0; i < length && start + i < out.length; i++) {
    const n = rand();
    out[start + i]! += gain * (n - prev) * Math.exp(-(i / sampleRate) * 90);
    prev = n;
  }
}

/** Soft sustained chord (A3, C#4, E4), for quiet passages with no beats. */
export function addPad(out: Float32Array, sampleRate: number, from: number, to: number, gain = 0.05): void {
  for (let i = Math.round(from * sampleRate); i < Math.min(out.length, Math.round(to * sampleRate)); i++) {
    const t = i / sampleRate;
    out[i]! += gain * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.18 * t) + Math.sin(2 * Math.PI * 329.63 * t)) / 3;
  }
}

export function beatTimes(bpm: number, from: number, to: number): number[] {
  const times: number[] = [];
  for (let t = from; t < to - 1e-9; t += 60 / bpm) times.push(Math.round(t * 1e6) / 1e6);
  return times;
}

/** Four-on-the-floor loop: a kick on every beat and a hat on every off-beat. */
export function drumLoop({ sampleRate, seconds }: Synth, bpm: number, from = 0, to = seconds): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  for (const t of beatTimes(bpm, from, to)) {
    addKick(out, sampleRate, t);
    addHat(out, sampleRate, t + 30 / bpm);
  }
  return out;
}

/** A quiet pad intro, then a drum loop that "drops" at dropAt. Beat times inside the drop are exact. */
export function quietThenDrop({ sampleRate, seconds }: Synth, bpm: number, dropAt: number): Float32Array {
  const out = drumLoop({ sampleRate, seconds }, bpm, dropAt, seconds);
  addPad(out, sampleRate, 0, seconds);
  return out;
}

/** Encodes mono float PCM as a 16-bit WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i]!)) * 0x7fff, true);
  return new Uint8Array(buffer);
}
