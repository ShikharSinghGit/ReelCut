import { AppError } from '@reelai/shared-types';
import type { FrameDetections, Word } from '@reelai/ml-engine';
import type { MlReply, MlRequest } from '@/workers/ml.worker';

export interface MlProgress {
  stage: 'download' | 'work';
  fraction: number;
  detail: string;
}

type Op = MlRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

/**
 * One long-lived worker holding loaded models, so a second caption run does
 * not reload the model. Dispose it when the editor closes to free its memory.
 */
export class MlClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: MlReply) => void; reject: (e: Error) => void; progress?: (p: MlProgress) => void }>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('../../workers/ml.worker.ts', import.meta.url), { type: 'module', name: 'ml' });
    w.onmessage = (e: MessageEvent<MlReply>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      if (e.data.type === 'progress') return p.progress?.({ stage: e.data.stage, fraction: e.data.fraction, detail: e.data.detail });
      this.pending.delete(e.data.id);
      if (e.data.type === 'error') p.reject(new AppError('unknown', friendly(e.data.message)));
      else p.resolve(e.data);
    };
    w.onerror = (e) => {
      e.preventDefault();
      this.fail(new AppError('unknown', 'The AI worker stopped unexpectedly. The device may be low on memory.'));
    };
    this.worker = w;
    return w;
  }

  private fail(error: Error) {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private call(op: Op, progress?: (p: MlProgress) => void, transfer: Transferable[] = [], signal?: AbortSignal): Promise<MlReply> {
    const worker = this.ensure();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new AppError('cancelled', 'Cancelled.'));
      // Inference cannot be interrupted mid-step, so cancelling ends the worker.
      signal?.addEventListener('abort', () => this.fail(new AppError('cancelled', 'Cancelled.')), { once: true });
      this.pending.set(id, { resolve, reject, progress });
      worker.postMessage({ ...op, id } as MlRequest, transfer);
    });
  }

  async load(modelId: string, progress?: (p: MlProgress) => void, signal?: AbortSignal): Promise<void> {
    await this.call({ op: 'load', modelId }, progress, [], signal);
  }

  async transcribe(modelId: string, audio: Float32Array, language: string | null, progress?: (p: MlProgress) => void, signal?: AbortSignal): Promise<Word[]> {
    const r = await this.call({ op: 'transcribe', modelId, audio, language }, progress, [audio.buffer], signal);
    return r.type === 'result' ? (r.words ?? []) : [];
  }

  async detect(modelId: string, frames: { time: number; bitmap: ImageBitmap }[], progress?: (p: MlProgress) => void, signal?: AbortSignal): Promise<FrameDetections[]> {
    const r = await this.call({ op: 'detect', modelId, frames }, progress, frames.map((f) => f.bitmap), signal);
    return r.type === 'result' ? (r.frames ?? []) : [];
  }

  dispose(): void {
    this.fail(new AppError('cancelled', 'Closed.'));
  }
}

function friendly(message: string): string {
  if (/fetch|network|Failed to load|404|403/i.test(message)) return `The model could not be downloaded (${message}). Check the connection and try again.`;
  return message;
}
