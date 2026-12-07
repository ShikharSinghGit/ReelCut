import {
  AppError,
  throwIfAborted,
  toAppError,
  type MediaKind,
  type MediaLimits,
  type MediaMetadata,
  type ProjectId,
} from '@reelai/shared-types';
import type { ProjectRepository } from '@reelai/storage-engine';
import { checkProbedMetadata, precheckFile } from '@reelai/video-engine';

export interface ImportDeps {
  limits: MediaLimits;
  probe: (file: File, signal: AbortSignal) => Promise<MediaMetadata>;
  thumbnail: (file: File, metadata: MediaMetadata, signal: AbortSignal) => Promise<Blob>;
}

export interface ProcessedMedia {
  metadata: MediaMetadata;
  mimeType: string;
  thumbnail: Blob | null;
  /** A problem that does not block the import, such as no preview in this browser. */
  warning: string | null;
}

export type ImportStage = 'checking' | 'probing' | 'thumbnail';

/**
 * Validates and reads one file. Steps run cheapest first, so a bad file fails
 * before any heavy work: size and magic bytes, then container probe (in a
 * worker), then limits, then a poster frame. A thumbnail failure is only a warning.
 */
export async function processMediaFile(
  file: File,
  role: MediaKind,
  deps: ImportDeps,
  signal: AbortSignal,
  onStage: (stage: ImportStage) => void = () => undefined,
): Promise<ProcessedMedia> {
  onStage('checking');
  const sniffed = await precheckFile(file, role, deps.limits);
  throwIfAborted(signal);

  onStage('probing');
  const metadata = await deps.probe(file, signal);
  checkProbedMetadata(file.name, metadata, role, deps.limits);
  throwIfAborted(signal);

  let thumbnail: Blob | null = null;
  let warning: string | null = null;
  if (metadata.kind === 'video' && role === 'video') {
    onStage('thumbnail');
    try {
      thumbnail = await deps.thumbnail(file, metadata, signal);
    } catch (error) {
      const appError = toAppError(error);
      if (appError.code === 'cancelled') throw appError;
      warning = `${metadata.codec ?? 'This codec'} cannot be previewed in this browser. It can still be used for export.`;
    }
  }
  return { metadata, mimeType: sniffed.mimeType, thumbnail, warning };
}

export interface ReadyMedia extends ProcessedMedia {
  file: File;
  role: MediaKind;
}

export interface CreateResult {
  projectId: ProjectId;
  failures: { name: string; message: string }[];
}

/**
 * Creates the project, then copies each file into storage. One file failing
 * (usually quota) does not undo the project. The failures are reported so
 * the user can free space and add those files again.
 */
export async function createProjectWithMedia(
  repo: Pick<ProjectRepository, 'createProject' | 'addMedia'>,
  name: string,
  settings: Parameters<ProjectRepository['createProject']>[1],
  media: ReadyMedia[],
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<CreateResult> {
  const project = await repo.createProject(name, settings);
  const failures: CreateResult['failures'] = [];
  onProgress(0, media.length);
  for (const [index, item] of media.entries()) {
    try {
      await repo.addMedia({
        projectId: project.id,
        role: item.role,
        file: item.file,
        metadata: item.metadata,
        mimeType: item.mimeType,
        thumbnail: item.thumbnail,
      });
    } catch (error) {
      const appError = toAppError(error);
      failures.push({ name: item.file.name, message: appError.message });
      // With storage full, the remaining files would fail the same way.
      if (appError.code === 'storage-quota') {
        for (const rest of media.slice(index + 1)) failures.push({ name: rest.file.name, message: appError.message });
        break;
      }
    }
    onProgress(index + 1, media.length);
  }
  return { projectId: project.id, failures };
}

export function describeError(error: unknown): string {
  return error instanceof AppError ? error.message : toAppError(error).message;
}
