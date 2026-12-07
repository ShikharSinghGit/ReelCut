const TABLE_RES = 256;

/**
 * Streaming downsampler: windowed-sinc low-pass plus fractional resampling.
 * Input arrives in chunks of any size, and memory stays at about two filter
 * lengths of history plus the output. Upsampling also works, with no anti-alias
 * benefit.
 */
export class StreamingResampler {
  private readonly step: number;
  private readonly cutoff: number;
  private readonly halfTaps: number;
  private history = new Float32Array(0);
  /** Absolute input index of history[0]. */
  private historyStart = 0;
  /** Absolute input position of the next output sample. */
  private position = 0;
  private readonly chunks: Float32Array[] = [];
  private outputLength = 0;
  private inputLength = 0;
  /** Kernel sampled every 1/TABLE_RES input samples. Interpolating it avoids trig in the inner loop. */
  private readonly table: Float32Array;

  constructor(
    readonly inputRate: number,
    readonly outputRate: number,
    halfTaps = 10,
  ) {
    if (!(inputRate > 0) || !(outputRate > 0)) throw new RangeError('Sample rates must be positive.');
    this.step = inputRate / outputRate;
    // Cut slightly below the output Nyquist to leave room for the window's transition band.
    this.cutoff = Math.min(1, outputRate / inputRate) * 0.94;
    this.halfTaps = Math.ceil(halfTaps / Math.min(1, this.cutoff));
    this.table = new Float32Array(this.halfTaps * TABLE_RES + 2);
    for (let i = 0; i < this.table.length; i++) this.table[i] = this.exactKernel(i / TABLE_RES);
  }

  push(input: Float32Array): void {
    this.inputLength += input.length;
    const merged = new Float32Array(this.history.length + input.length);
    merged.set(this.history);
    merged.set(input, this.history.length);
    this.history = merged;
    this.emit(false);
  }

  /** Flushes the tail. Returns the full resampled signal. */
  finish(): Float32Array {
    this.emit(true);
    const out = new Float32Array(this.outputLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks.length = 0;
    return out;
  }

  private kernel(t: number): number {
    const x = Math.abs(t) * TABLE_RES;
    const i = Math.floor(x);
    if (i >= this.table.length - 1) return 0;
    const a = this.table[i]!;
    return a + (this.table[i + 1]! - a) * (x - i);
  }

  private exactKernel(t: number): number {
    if (t >= this.halfTaps) return 0;
    if (t === 0) return this.cutoff;
    const x = Math.PI * t;
    const sinc = Math.sin(this.cutoff * x) / x;
    // Blackman window over [-halfTaps, halfTaps].
    const w = 0.42 + 0.5 * Math.cos((Math.PI * t) / this.halfTaps) + 0.08 * Math.cos((2 * Math.PI * t) / this.halfTaps);
    return sinc * w;
  }

  private emit(final: boolean): void {
    const end = this.historyStart + this.history.length;
    // Exact output length, so accumulated floating-point error cannot add a sample.
    const total = Math.ceil((this.inputLength * this.outputRate) / this.inputRate - 1e-9);
    const out: number[] = [];
    while (this.outputLength + out.length < total) {
      const center = this.position;
      if (!final && center + this.halfTaps >= end) break;
      const lo = Math.max(this.historyStart, Math.ceil(center - this.halfTaps));
      const hi = Math.min(end - 1, Math.floor(center + this.halfTaps));
      let acc = 0;
      for (let k = lo; k <= hi; k++) acc += this.history[k - this.historyStart]! * this.kernel(center - k);
      out.push(acc);
      this.position += this.step;
    }
    if (out.length) {
      this.chunks.push(Float32Array.from(out));
      this.outputLength += out.length;
    }
    // Keep only the samples future outputs can still reach.
    const keepFrom = Math.max(this.historyStart, Math.floor(this.position - this.halfTaps) - 1);
    if (keepFrom > this.historyStart) {
      this.history = this.history.slice(keepFrom - this.historyStart);
      this.historyStart = keepFrom;
    }
  }
}

export function resample(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (inputRate === outputRate) return input.slice();
  const r = new StreamingResampler(inputRate, outputRate);
  r.push(input);
  return r.finish();
}
