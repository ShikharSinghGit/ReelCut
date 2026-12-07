import type { MediaId, ProjectId } from './ids';

export type MediaKind = 'video' | 'audio';

/** Container formats recognised by magic-byte sniffing. */
export type ContainerFormat = 'mp4' | 'mov' | 'webm' | 'matroska' | 'mp3' | 'wav' | 'ogg' | 'flac' | 'aac' | 'm4a';

export interface AudioStreamInfo {
  codec: string | null;
  sampleRate: number;
  channels: number;
}

export interface VideoMetadata {
  kind: 'video';
  container: ContainerFormat;
  durationSec: number;
  /** Display dimensions, with rotation applied. */
  width: number;
  height: number;
  /** Clockwise rotation from container metadata, in degrees. */
  rotation: 0 | 90 | 180 | 270;
  /** Average frame rate. Null when the container does not let us determine it. */
  fps: number | null;
  codec: string | null;
  /** Average bitrate in bits per second, if known. */
  bitrate: number | null;
  /** Whether the browser can decode this file for preview. */
  decodable: boolean;
  audio: AudioStreamInfo | null;
}

export interface AudioMetadata {
  kind: 'audio';
  container: ContainerFormat;
  durationSec: number;
  codec: string | null;
  sampleRate: number;
  channels: number;
  bitrate: number | null;
}

export type MediaMetadata = VideoMetadata | AudioMetadata;

/** Where the original bytes of a media asset are kept. */
export type BlobLocation = 'opfs' | 'indexeddb';

/**
 * A media asset imported into a project. The source bytes are stored
 * separately (OPFS or IndexedDB) and are never modified.
 */
export interface MediaAsset {
  id: MediaId;
  projectId: ProjectId;
  kind: MediaKind;
  /** Original file name, shown in the UI and used for re-linking. */
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** File.lastModified of the original, used to match files when re-linking. */
  lastModified: number;
  importedAt: number;
  metadata: MediaMetadata;
  blobLocation: BlobLocation;
  /** Key of the poster thumbnail in the thumbnail store, if one was generated. */
  thumbnailKey: string | null;
}

export interface MediaLimits {
  maxVideoBytes: number;
  maxAudioBytes: number;
  maxVideoDurationSec: number;
  maxAudioDurationSec: number;
  maxVideosPerProject: number;
}

export const DEFAULT_MEDIA_LIMITS: MediaLimits = {
  // FFmpeg.wasm keeps files in a wasm32 heap, so very large sources cannot be rendered in the browser.
  maxVideoBytes: 2 * 1024 ** 3,
  maxAudioBytes: 300 * 1024 ** 2,
  maxVideoDurationSec: 30 * 60,
  maxAudioDurationSec: 20 * 60,
  maxVideosPerProject: 50,
};
