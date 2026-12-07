import {
  AppError,
  createId,
  type MediaAsset,
  type MediaId,
  type Project,
} from '@reelai/shared-types';
import { z } from 'zod';
import { migrateProject, parseMediaAsset } from './schema';

export const PROJECT_FILE_FORMAT = 'reelai-studio-project';
export const PROJECT_FILE_VERSION = 1;
/** Project files hold JSON only, never media, so they stay small. */
export const MAX_PROJECT_FILE_BYTES = 10 * 1024 * 1024;

export interface ProjectFile {
  format: typeof PROJECT_FILE_FORMAT;
  version: typeof PROJECT_FILE_VERSION;
  exportedAt: number;
  project: Project;
  media: MediaAsset[];
}

/**
 * Serialises a project for backup or for moving to another browser. Media
 * bytes are not included: after import, each clip is re-linked to its
 * original file, matched by size.
 */
export function serializeProject(project: Project, media: MediaAsset[], now = Date.now()): string {
  const file: ProjectFile = { format: PROJECT_FILE_FORMAT, version: PROJECT_FILE_VERSION, exportedAt: now, project, media };
  return JSON.stringify(file, null, 2);
}

const envelopeSchema = z.object({
  format: z.literal(PROJECT_FILE_FORMAT),
  version: z.literal(PROJECT_FILE_VERSION),
  exportedAt: z.number(),
  project: z.unknown(),
  media: z.array(z.unknown()).max(500),
});

/**
 * Parses and validates a project file, then gives the project and its media
 * fresh ids so an import never overwrites an existing project. Media ids are
 * remapped everywhere they are referenced, including inside timeline clips.
 */
export function deserializeProject(json: string, now = Date.now()): { project: Project; media: MediaAsset[] } {
  if (json.length > MAX_PROJECT_FILE_BYTES) throw new AppError('invalid-project', 'The project file is too large.');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new AppError('invalid-project', 'The file is not a ReelAI Studio project.');
  }
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) throw new AppError('invalid-project', 'The file is not a ReelAI Studio project.');

  const source = migrateProject(envelope.data.project);
  const sourceMedia = envelope.data.media.map(parseMediaAsset);
  const projectId = createId<'ProjectId'>();
  const idMap = new Map<string, MediaId>(sourceMedia.map((m) => [m.id, createId<'MediaId'>()]));
  const remap = (id: MediaId | null): MediaId | null => (id === null ? null : (idMap.get(id) ?? null));

  const media = sourceMedia
    .filter((m) => m.projectId === source.id)
    .map((m): MediaAsset => ({ ...m, id: idMap.get(m.id)!, projectId, thumbnailKey: null }));

  const timeline = structuredClone(source.timeline);
  for (const track of timeline.tracks) {
    for (const clip of track.clips) {
      if (clip.kind === 'media') {
        const mapped = idMap.get(clip.mediaId);
        if (!mapped) throw new AppError('invalid-project', 'The project refers to media that is not in the file.');
        clip.mediaId = mapped;
      }
    }
  }

  // AI decisions and rejected footage refer to media by id too. Entries for media missing from the file are dropped.
  const aiEdit = source.aiEdit
    ? {
        ...source.aiEdit,
        musicMediaId: remap(source.aiEdit.musicMediaId),
        decisions: source.aiEdit.decisions.flatMap((d) => {
          const mediaId = idMap.get(d.mediaId);
          if (!mediaId) return [];
          const alternatives = d.alternatives.flatMap((a) => {
            const alt = idMap.get(a.mediaId);
            return alt ? [{ ...a, mediaId: alt }] : [];
          });
          return [{ ...d, mediaId, alternatives }];
        }),
        excludedSegments: source.aiEdit.excludedSegments.flatMap((r) => {
          const mediaId = idMap.get(r.mediaId);
          return mediaId ? [{ ...r, mediaId }] : [];
        }),
      }
    : null;

  const project: Project = {
    ...source,
    aiEdit,
    id: projectId,
    name: `${source.name} (imported)`.slice(0, 120),
    createdAt: now,
    updatedAt: now,
    revision: 1,
    videoIds: source.videoIds.map(remap).filter((id): id is MediaId => id !== null),
    musicId: remap(source.musicId),
    coverMediaId: remap(source.coverMediaId),
    timeline,
  };
  return { project, media };
}
