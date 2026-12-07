import {
  AppError,
  formatBytes,
  formatDuration,
  type MediaKind,
  type MediaLimits,
  type MediaMetadata,
} from '@reelai/shared-types';
import { SNIFF_BYTES, sniffContainer, type SniffResult } from './sniff';

/**
 * Checks done before probing: size, and that the bytes are a real media container.
 * The expected kind is what the user is importing (a clip or a music track).
 */
export async function precheckFile(file: File, expected: MediaKind, limits: MediaLimits): Promise<SniffResult> {
  if (file.size === 0) throw new AppError('corrupt-media', `"${file.name}" is empty.`);
  const maxBytes = expected === 'video' ? limits.maxVideoBytes : limits.maxAudioBytes;
  if (file.size > maxBytes) {
    throw new AppError(
      'file-too-large',
      `"${file.name}" is ${formatBytes(file.size)}. The limit for ${expected} files is ${formatBytes(maxBytes)}.`,
    );
  }
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const sniffed = sniffContainer(head);
  if (!sniffed) throw new AppError('unsupported-format', `"${file.name}" is not a supported video or audio file.`);
  return sniffed;
}

/** Checks done after probing: the stream kind matches and the duration is within limits. */
export function checkProbedMetadata(name: string, metadata: MediaMetadata, expected: MediaKind, limits: MediaLimits): void {
  if (expected === 'video' && metadata.kind !== 'video') {
    throw new AppError('unsupported-format', `"${name}" has no video track. Add it as music instead.`);
  }
  // A video file is accepted as music only when it has an audio stream to use.
  if (expected === 'audio' && metadata.kind === 'video' && !metadata.audio) {
    throw new AppError('unsupported-format', `"${name}" has no audio track.`);
  }
  const maxDuration = expected === 'video' ? limits.maxVideoDurationSec : limits.maxAudioDurationSec;
  if (metadata.durationSec > maxDuration) {
    throw new AppError(
      'duration-too-long',
      `"${name}" is ${formatDuration(metadata.durationSec)} long. The limit is ${formatDuration(maxDuration)}.`,
    );
  }
}
