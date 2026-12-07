/// <reference lib="webworker" />
import { toAppError, type VideoAnalysis } from '@reelai/shared-types';
import { analyzeVideoFile } from '@reelai/video-engine';
import type { VideoAnalysisRequest } from '@/lib/analysis-protocol';
import { progressReporter, type WorkerReply } from '@/lib/worker-job';

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener('message', async (event: MessageEvent<VideoAnalysisRequest>) => {
  const { file, mediaId } = event.data;
  const onProgress = progressReporter((reply) => self.postMessage(reply));
  try {
    const analysis = await analyzeVideoFile(file, mediaId, { onProgress });
    self.postMessage({ type: 'result', result: analysis } satisfies WorkerReply<VideoAnalysis>);
  } catch (error) {
    const appError = toAppError(error);
    self.postMessage({ type: 'error', code: appError.code, message: appError.message } satisfies WorkerReply<VideoAnalysis>);
  }
});
