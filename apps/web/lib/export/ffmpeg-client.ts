import { AppError } from '@reelai/shared-types';
import type { FfmpegReply, FfmpegRequest } from '@/workers/ffmpeg.worker';

type Pending = { resolve: (r: FfmpegReply & { ok: true }) => void; reject: (e: Error) => void };
type Op = FfmpegRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

/** Promise-based client for the FFmpeg worker. Terminating it frees the whole wasm heap. */
export class FfmpegClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private dead: Error | null = null;

  constructor() {
    this.worker = new Worker(new URL('../../workers/ffmpeg.worker.ts', import.meta.url), { type: 'module', name: 'ffmpeg' });
    this.worker.onmessage = (e: MessageEvent<FfmpegReply>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) p.resolve(e.data);
      else p.reject(new AppError('unknown', `FFmpeg: ${e.data.message}`));
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.fail(new AppError('unknown', 'FFmpeg stopped unexpectedly. The browser may have run out of memory; try a lower resolution.'));
    };
  }

  private fail(error: Error) {
    this.dead = error;
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }

  private call(op: Op, transfer: Transferable[] = []): Promise<FfmpegReply & { ok: true }> {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...op, id } as FfmpegRequest, transfer);
    });
  }

  async load(base: string): Promise<void> {
    await this.call({ op: 'load', base });
  }

  async write(name: string, data: Uint8Array | string): Promise<void> {
    await this.call({ op: 'write', name, data }, typeof data === 'string' ? [] : [data.buffer]);
  }

  /** Runs FFmpeg; throws with the end of its log if it fails. */
  async exec(args: string[]): Promise<void> {
    const r = await this.call({ op: 'exec', args });
    if (r.code !== 0) throw new AppError('unknown', `FFmpeg failed (code ${r.code}). ${(r.log ?? []).slice(-3).join(' ')}`.trim());
  }

  async read(name: string): Promise<Uint8Array> {
    const r = await this.call({ op: 'read', name });
    return r.data!;
  }

  async remove(names: string[]): Promise<void> {
    await this.call({ op: 'delete', names });
  }

  terminate(): void {
    this.worker.terminate();
    this.fail(new AppError('cancelled', 'Export cancelled.'));
  }
}
