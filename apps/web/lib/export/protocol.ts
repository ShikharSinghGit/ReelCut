import type { ExportSettings, MediaId, MediaMetadata, Timeline } from '@reelai/shared-types';
import type { ExportPhase } from '@reelai/export-engine';

export interface ExportRequest {
  timeline: Timeline;
  settings: ExportSettings;
  width: number;
  height: number;
  media: { id: MediaId; blob: Blob; name: string; durationSec: number }[];
  /** Name of a temporary OPFS file to stream the output into, or null to build it in memory. */
  opfsName: string | null;
}

export interface ExportResult {
  file: Blob;
  mimeType: string;
  durationSec: number;
  frames: number;
  hasAudio: boolean;
  warnings: string[];
  /** The output read back by the probe, or null if it could not be read. */
  probed: MediaMetadata | null;
}

/** Progress `stage` strings carry the phase and frame counts as "phase:done:total". */
export function encodeStage(phase: ExportPhase, done: number, total: number): string {
  return `${phase}:${done}:${total}`;
}

export function decodeStage(stage: string): { phase: ExportPhase; done: number; total: number } {
  const [phase, done, total] = stage.split(':');
  return { phase: (phase as ExportPhase) || 'preparing', done: Number(done) || 0, total: Number(total) || 0 };
}
