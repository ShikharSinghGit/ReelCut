import { AppError, type AppErrorCode, type JobProgress } from '@reelai/shared-types';

/** Messages a job worker sends back. */
export type WorkerReply<T> =
  | { type: 'progress'; progress: JobProgress }
  | { type: 'result'; result: T }
  | { type: 'error'; code: AppErrorCode; message: string };

interface RunOptions<Req> {
  create: () => Worker;
  /** Names the job in error messages, for example "Analysis" or "Export". */
  label?: string;
  request: Req;
  transfer?: Transferable[];
  signal?: AbortSignal;
  onProgress?: (progress: JobProgress) => void;
}

/**
 * Runs one job in a fresh worker and terminates the worker afterwards.
 * Terminating returns all of the job's memory (decoders, frame buffers) to the
 * system right away, and cancelling a job kills the worker immediately, even
 * mid-computation.
 */
export function runWorkerJob<Req, Res>({ create, request, transfer = [], signal, onProgress, label = 'Analysis' }: RunOptions<Req>): Promise<Res> {
  return new Promise<Res>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AppError('cancelled', `${label} was cancelled.`));
      return;
    }
    let worker: Worker;
    try {
      worker = create();
    } catch (error) {
      reject(new AppError('unknown', 'Background workers are unavailable in this browser.', { cause: error }));
      return;
    }
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new AppError('cancelled', `${label} was cancelled.`));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('message', (event: MessageEvent<WorkerReply<Res>>) => {
      const message = event.data;
      if (message.type === 'progress') onProgress?.(message.progress);
      else if (message.type === 'result') {
        finish();
        resolve(message.result);
      } else {
        finish();
        reject(new AppError(message.code, message.message));
      }
    });
    worker.addEventListener('error', (event) => {
      event.preventDefault();
      finish();
      reject(new AppError('unknown', `The ${label.toLowerCase()} worker stopped unexpectedly. The browser may have run out of memory.`));
    });
    worker.postMessage(request, transfer);
  });
}

/** Throttles progress messages from inside a worker to about 10 per second. */
export function progressReporter(post: (reply: WorkerReply<never>) => void, intervalMs = 100): (progress: JobProgress) => void {
  let last = 0;
  return (progress) => {
    const now = performance.now();
    if (now - last < intervalMs && progress.fraction !== 1) return;
    last = now;
    post({ type: 'progress', progress });
  };
}
