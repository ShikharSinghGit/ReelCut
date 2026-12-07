import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError, type MediaId } from '@reelai/shared-types';
import { runWorkerJob } from '@/lib/worker-job';
import { configureAnalysisDeps, useAnalysisStore, type AnalysisDeps } from '@/stores/analysis-store';

const m = (id: string) => id as MediaId;
const settle = () => vi.waitFor(() => expect(Object.values(useAnalysisStore.getState().jobs).every((j) => j.status !== 'queued' && j.status !== 'running')).toBe(true));

afterEach(() => {
  useAnalysisStore.getState().cancelAll();
  useAnalysisStore.setState({ jobs: {} });
});

describe('analysis queue', () => {
  it('runs one audio and one video job at a time', async () => {
    const active = { audio: 0, video: 0 };
    const peak = { audio: 0, video: 0 };
    const done = vi.fn();
    configureAnalysisDeps({
      run: async (kind) => {
        active[kind] += 1;
        peak[kind] = Math.max(peak[kind], active[kind]);
        await new Promise((r) => setTimeout(r, 5));
        active[kind] -= 1;
      },
      onDone: done,
    });
    useAnalysisStore.getState().enqueue([
      { mediaId: m('song'), kind: 'audio' },
      ...['a', 'b', 'c'].map((id) => ({ mediaId: m(id), kind: 'video' as const })),
    ]);
    await settle();
    expect(peak).toEqual({ audio: 1, video: 1 });
    expect(done).toHaveBeenCalledTimes(4);
    expect(Object.values(useAnalysisStore.getState().jobs).every((j) => j.status === 'done')).toBe(true);
  });

  it('does not queue the same media twice while it is pending', async () => {
    const run = vi.fn<AnalysisDeps['run']>(() => new Promise((r) => setTimeout(r, 5)));
    configureAnalysisDeps({ run, onDone: () => undefined });
    const { enqueue } = useAnalysisStore.getState();
    enqueue([{ mediaId: m('a'), kind: 'video' }]);
    enqueue([{ mediaId: m('a'), kind: 'video' }]);
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('passes force through and records progress', async () => {
    const seen: boolean[] = [];
    configureAnalysisDeps({
      run: async (_kind, _id, { force, onProgress }) => {
        seen.push(force);
        onProgress({ fraction: 0.5, stage: 'Halfway' });
        await new Promise((r) => setTimeout(r, 20));
      },
      onDone: () => undefined,
    });
    useAnalysisStore.getState().enqueue([{ mediaId: m('a'), kind: 'video', force: true }]);
    await vi.waitFor(() => expect(useAnalysisStore.getState().jobs[m('a')]).toMatchObject({ fraction: 0.5, stage: 'Halfway' }));
    await settle();
    expect(seen).toEqual([true]);
  });

  it('cancelling aborts the running job and removes it', async () => {
    let signal: AbortSignal | null = null;
    configureAnalysisDeps({
      run: (_k, _id, options) =>
        new Promise((_, reject) => {
          signal = options.signal;
          options.signal.addEventListener('abort', () => reject(new AppError('cancelled', 'x')));
        }),
      onDone: () => undefined,
    });
    useAnalysisStore.getState().enqueue([{ mediaId: m('a'), kind: 'audio' }]);
    await vi.waitFor(() => expect(signal).not.toBeNull());
    useAnalysisStore.getState().cancel(m('a'));
    expect(signal!.aborted).toBe(true);
    expect(useAnalysisStore.getState().jobs[m('a')]).toBeUndefined();
  });

  it('keeps the error message for failed jobs, and a retry runs again', async () => {
    let fail = true;
    configureAnalysisDeps({
      run: async () => {
        if (fail) throw new AppError('not-found', 'The media file is missing.');
      },
      onDone: () => undefined,
    });
    useAnalysisStore.getState().enqueue([{ mediaId: m('a'), kind: 'video' }]);
    await settle();
    expect(useAnalysisStore.getState().jobs[m('a')]).toMatchObject({ status: 'error', error: 'The media file is missing.' });
    fail = false;
    useAnalysisStore.getState().enqueue([{ mediaId: m('a'), kind: 'video' }]);
    await settle();
    expect(useAnalysisStore.getState().jobs[m('a')]!.status).toBe('done');
  });
});

class FakeWorker extends EventTarget {
  terminated = false;
  posted: unknown[] = [];
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

describe('runWorkerJob', () => {
  it('forwards progress, resolves with the result and terminates the worker', async () => {
    const worker = new FakeWorker();
    const progress = vi.fn();
    const job = runWorkerJob<string, number>({ create: () => worker as unknown as Worker, request: 'go', onProgress: progress });
    expect(worker.posted).toEqual(['go']);
    worker.reply({ type: 'progress', progress: { fraction: 0.3, stage: 'x' } });
    worker.reply({ type: 'result', result: 42 });
    await expect(job).resolves.toBe(42);
    expect(progress).toHaveBeenCalledWith({ fraction: 0.3, stage: 'x' });
    expect(worker.terminated).toBe(true);
  });

  it('rebuilds AppErrors from error replies, keeping the code', async () => {
    const worker = new FakeWorker();
    const job = runWorkerJob({ create: () => worker as unknown as Worker, request: null });
    worker.reply({ type: 'error', code: 'not-decodable', message: 'No decoder.' });
    await expect(job).rejects.toMatchObject({ code: 'not-decodable', message: 'No decoder.' });
    expect(worker.terminated).toBe(true);
  });

  it('kills the worker immediately on cancel', async () => {
    const worker = new FakeWorker();
    const controller = new AbortController();
    const job = runWorkerJob({ create: () => worker as unknown as Worker, request: null, signal: controller.signal });
    controller.abort();
    await expect(job).rejects.toMatchObject({ code: 'cancelled' });
    expect(worker.terminated).toBe(true);
  });

  it('reports a crashed worker', async () => {
    const worker = new FakeWorker();
    const job = runWorkerJob({ create: () => worker as unknown as Worker, request: null });
    worker.dispatchEvent(new Event('error'));
    await expect(job).rejects.toThrow(/stopped unexpectedly/);
  });
});
