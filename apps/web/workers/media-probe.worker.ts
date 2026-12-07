/// <reference lib="webworker" />
import { toAppError } from '@reelai/shared-types';
import { probeMedia } from '@reelai/video-engine';
import type { ProbeRequest, ProbeResponse } from '@/lib/probe-protocol';

declare const self: DedicatedWorkerGlobalScope;

const jobs = new Map<number, AbortController>();

self.addEventListener('message', (event: MessageEvent<ProbeRequest>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    jobs.get(message.jobId)?.abort();
    return;
  }
  const controller = new AbortController();
  jobs.set(message.jobId, controller);
  probeMedia(message.file, { signal: controller.signal })
    .then((metadata) => self.postMessage({ type: 'result', jobId: message.jobId, metadata } satisfies ProbeResponse))
    .catch((error: unknown) => {
      const appError = toAppError(error);
      self.postMessage({ type: 'error', jobId: message.jobId, code: appError.code, message: appError.message } satisfies ProbeResponse);
    })
    .finally(() => jobs.delete(message.jobId));
});
