import type { AppErrorCode, MediaMetadata } from '@reelai/shared-types';

export type ProbeRequest = { type: 'probe'; jobId: number; file: Blob } | { type: 'cancel'; jobId: number };

export type ProbeResponse =
  | { type: 'result'; jobId: number; metadata: MediaMetadata }
  | { type: 'error'; jobId: number; code: AppErrorCode; message: string };
