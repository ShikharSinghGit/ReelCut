import { AppError, throwIfAborted, type MediaMetadata } from '@reelai/shared-types';
import type { ProbeRequest, ProbeResponse } from './probe-protocol';

interface Job {
  id: number;
  file: Blob;
  signal: AbortSignal | undefined;
  resolve: (metadata: MediaMetadata) => void;
  reject: (error: unknown) => void;
}

interface Slot {
  worker: Worker;
  job: Job | null;
  /** Set once the worker has replied, which proves its script loaded. */
  alive: boolean;
}

/**
 * Probes media in a small pool of workers so the UI never waits on file
 * parsing. Jobs queue past the pool size and can be cancelled while queued or
 * running. Without Worker support it falls back to the main thread; probing
 * reads only headers, so that stays short.
 */
export class ProbeClient {
  private readonly slots: Slot[] = [];
  private readonly queue: Job[] = [];
  private nextId = 1;
  private workerFailed = false;

  constructor(private readonly poolSize: number) {}

  probe(file: Blob, signal?: AbortSignal): Promise<MediaMetadata> {
    throwIfAborted(signal);
    if (this.workerFailed || typeof Worker === 'undefined') return this.probeOnMainThread(file, signal);
    return new Promise<MediaMetadata>((resolve, reject) => {
      const job: Job = { id: this.nextId++, file, signal, resolve, reject };
      signal?.addEventListener('abort', () => this.cancel(job), { once: true });
      this.queue.push(job);
      this.pump();
    });
  }

  dispose(): void {
    for (const slot of this.slots) slot.worker.terminate();
    this.slots.length = 0;
    for (const job of this.queue.splice(0)) job.reject(new AppError('cancelled', 'Probing was cancelled.'));
  }

  private async probeOnMainThread(file: Blob, signal?: AbortSignal): Promise<MediaMetadata> {
    const { probeMedia } = await import('@reelai/video-engine');
    return probeMedia(file, { signal });
  }

  private cancel(job: Job): void {
    const queued = this.queue.indexOf(job);
    if (queued >= 0) this.queue.splice(queued, 1);
    const slot = this.slots.find((s) => s.job === job);
    if (slot) {
      slot.worker.postMessage({ type: 'cancel', jobId: job.id } satisfies ProbeRequest);
      slot.job = null;
      this.pump();
    }
    job.reject(new AppError('cancelled', 'Probing was cancelled.'));
  }

  private createSlot(): Slot | null {
    try {
      const worker = new Worker(new URL('../workers/media-probe.worker.ts', import.meta.url), { type: 'module', name: 'media-probe' });
      const slot: Slot = { worker, job: null, alive: false };
      worker.addEventListener('message', (event: MessageEvent<ProbeResponse>) => this.onMessage(slot, event.data));
      worker.addEventListener('error', () => this.onWorkerCrash(slot));
      this.slots.push(slot);
      return slot;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private pump(): void {
    while (this.queue.length > 0) {
      const slot = this.slots.find((s) => s.job === null) ?? (this.slots.length < this.poolSize ? this.createSlot() : null);
      if (!slot) {
        if (this.workerFailed) {
          for (const job of this.queue.splice(0)) this.probeOnMainThread(job.file, job.signal).then(job.resolve, job.reject);
        }
        return;
      }
      const job = this.queue.shift()!;
      slot.job = job;
      slot.worker.postMessage({ type: 'probe', jobId: job.id, file: job.file } satisfies ProbeRequest);
    }
  }

  private onMessage(slot: Slot, message: ProbeResponse): void {
    slot.alive = true;
    const job = slot.job;
    // Results for cancelled jobs arrive after the slot moved on. Ignore them.
    if (!job || job.id !== message.jobId) return;
    slot.job = null;
    if (message.type === 'result') job.resolve(message.metadata);
    else job.reject(new AppError(message.code, message.message));
    this.pump();
  }

  private onWorkerCrash(slot: Slot): void {
    slot.worker.terminate();
    this.slots.splice(this.slots.indexOf(slot), 1);
    const job = slot.job;
    if (!slot.alive) {
      // The script never ran, so workers do not work here (blocked script, unsupported bundle).
      // Fall back to the main thread for this job and every later one, instead of failing them.
      this.workerFailed = true;
      if (job) this.probeOnMainThread(job.file, job.signal).then(job.resolve, job.reject);
    } else {
      job?.reject(new AppError('corrupt-media', 'The media analyser stopped unexpectedly while reading this file.'));
    }
    this.pump();
  }
}

let client: ProbeClient | null = null;

export function getProbeClient(): ProbeClient {
  const cores = typeof navigator === 'undefined' ? 2 : navigator.hardwareConcurrency || 2;
  client ??= new ProbeClient(Math.max(1, Math.min(3, cores - 1)));
  return client;
}
