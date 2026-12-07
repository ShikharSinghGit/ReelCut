import type { MediaId } from '@reelai/shared-types';

export type AudioAnalysisRequest =
  | { kind: 'file'; mediaId: MediaId; file: Blob }
  /** Already decoded on the main thread (Web Audio fallback). */
  | { kind: 'pcm'; mediaId: MediaId; pcm: Float32Array; sampleRate: number };

export interface VideoAnalysisRequest {
  mediaId: MediaId;
  file: Blob;
}
