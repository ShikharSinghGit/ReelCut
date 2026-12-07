import { checkOutput, type ExportPhase } from '@reelai/export-engine';
import {
  AppError,
  createId,
  outputDimensions,
  toAppError,
  type ExportId,
  type ExportRecord,
  type ExportSettings,
  type MediaAsset,
  type MediaId,
  type MediaMetadata,
  type Project,
} from '@reelai/shared-types';
import { repairTimeline, timelineDuration } from '@reelai/timeline-engine';
import { probeMedia } from '@reelai/video-engine';
import { safeFilename } from '../download';
import { getServices } from '../services';
import { runWorkerJob } from '../worker-job';
import { renderWithFfmpeg } from './ffmpeg-export';
import { decodeStage, type ExportRequest, type ExportResult } from './protocol';
import { checkPlayback } from './verify-playback';

export interface ExportProgressState {
  phase: ExportPhase | 'verifying' | 'saving';
  fraction: number;
  framesDone: number;
  framesTotal: number;
}

export interface ExportOutcome {
  record: ExportRecord;
  /** The file, for download and the result player. */
  file: Blob;
  warnings: string[];
  /** Set when the copy could not be kept in browser storage. */
  storageWarning: string | null;
}

const TEMP_DIR = 'export-tmp';

/** Removes temporary render files left by earlier exports (finished, cancelled or crashed). */
export async function clearExportTemp(): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(TEMP_DIR, { recursive: true });
  } catch {
    // Nothing to clear, or OPFS is unavailable.
  }
}

async function opfsUsable(): Promise<boolean> {
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

const exportWorker = () => new Worker(new URL('../../workers/export.worker.ts', import.meta.url), { type: 'module', name: 'export' });

/**
 * Renders a project, reads the file back to verify it, and records it.
 * The timeline is re-checked first; media missing from storage stops the
 * export with a message naming the clip.
 */
export async function runExport({
  project,
  media,
  settings,
  keepCopy,
  signal,
  onProgress,
}: {
  project: Project;
  media: readonly MediaAsset[];
  settings: ExportSettings;
  keepCopy: boolean;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgressState) => void;
}): Promise<ExportOutcome> {
  const report = onProgress ?? (() => undefined);
  const { repo } = await getServices();
  const byId = new Map(media.map((m) => [m.id as string, m]));
  const { timeline } = repairTimeline(project.timeline, new Set(byId.keys()));
  const durationSec = timelineDuration(timeline);
  if (durationSec <= 0) throw new AppError('invalid-edit', 'The timeline is empty. Add clips in the editor before exporting.');
  const { width, height } = outputDimensions(project.settings.aspectRatio, settings.resolution);

  const used = new Set<MediaId>();
  for (const t of timeline.tracks) for (const c of t.clips) if (c.kind === 'media') used.add(c.mediaId);
  const files: { asset: MediaAsset; blob: Blob }[] = [];
  for (const id of used) {
    const asset = byId.get(id)!;
    const blob = await repo.getMediaBlob(id);
    if (!blob) throw new AppError('not-found', `"${asset.name}" is missing from browser storage. Re-link it on the project page, then export again.`);
    files.push({ asset, blob });
  }

  await clearExportTemp();
  const started = performance.now();
  let file: Blob;
  let mimeType: string;
  let hasAudio: boolean;
  let warnings: string[];
  let probed: MediaMetadata | null = null;
  if (settings.engine === 'webcodecs') {
    const request: ExportRequest = {
      timeline,
      settings,
      width,
      height,
      media: files.map(({ asset, blob }) => ({ id: asset.id, blob, name: asset.name, durationSec: asset.metadata.durationSec })),
      opfsName: (await opfsUsable()) ? `${createId()}.${settings.container}` : null,
    };
    const result = await runWorkerJob<ExportRequest, ExportResult>({
      create: exportWorker,
      request,
      signal,
      label: 'Export',
      onProgress: (p) => {
        const { phase, done, total } = decodeStage(p.stage);
        report({ phase, fraction: p.fraction ?? 0, framesDone: done, framesTotal: total });
      },
    });
    ({ file, mimeType, hasAudio, warnings, probed } = result);
  } else {
    const result = await renderWithFfmpeg({
      timeline,
      settings,
      width,
      height,
      media: files,
      signal,
      onProgress: (p) => report({ phase: p.phase, fraction: p.fraction, framesDone: p.done, framesTotal: p.total }),
    });
    file = result.file;
    mimeType = 'video/mp4';
    hasAudio = result.hasAudio;
    warnings = result.warnings;
    probed = await probeMedia(file).catch(() => null);
  }
  const renderSec = (performance.now() - started) / 1000;

  report({ phase: 'verifying', fraction: 1, framesDone: 0, framesTotal: 0 });
  const playable = await checkPlayback(file, durationSec);
  const verification = checkOutput(probed, { settings, width, height, durationSec, hasAudio }, playable);

  report({ phase: 'saving', fraction: 1, framesDone: 0, framesTotal: 0 });
  const record: ExportRecord = {
    id: createId<'ExportId'>() as ExportId,
    projectId: project.id,
    projectName: project.name,
    createdAt: Date.now(),
    settings,
    sizeBytes: file.size,
    durationSec,
    blobKey: null,
    fileName: safeFilename(`${project.name} ${settings.resolution}`, settings.container),
    mimeType,
    renderSec,
    verification,
  };
  let saved = record;
  let storageWarning: string | null = null;
  try {
    saved = await repo.addExport(record, keepCopy ? file : null);
    if (saved.blobKey) {
      // Serve downloads from the kept copy and drop the temporary render file.
      file = (await repo.getExportFile(saved)) ?? file;
      await clearExportTemp();
    }
  } catch (error) {
    storageWarning = `The video could not be kept in browser storage (${toAppError(error).message}). Download it now; it is lost when you leave this page.`;
  }
  return { record: saved, file, warnings, storageWarning };
}
