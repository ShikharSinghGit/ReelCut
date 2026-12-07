/// <reference lib="webworker" />
import { analysisTransferables, analyzeAudio, analyzeAudioFile } from '@reelai/audio-engine';
import { toAppError, type AudioAnalysis } from '@reelai/shared-types';
import type { AudioAnalysisRequest } from '@/lib/analysis-protocol';
import { progressReporter, type WorkerReply } from '@/lib/worker-job';

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener('message', async (event: MessageEvent<AudioAnalysisRequest>) => {
  const request = event.data;
  const onProgress = progressReporter((reply) => self.postMessage(reply));
  try {
    const analysis =
      request.kind === 'file'
        ? await analyzeAudioFile(request.file, request.mediaId, { onProgress })
        : analyzeAudio(request.pcm, request.sampleRate, request.mediaId, { onProgress });
    // Curves move to the main thread without copying.
    self.postMessage({ type: 'result', result: analysis } satisfies WorkerReply<AudioAnalysis>, analysisTransferables(analysis));
  } catch (error) {
    const appError = toAppError(error);
    self.postMessage({ type: 'error', code: appError.code, message: appError.message } satisfies WorkerReply<AudioAnalysis>);
  }
});
