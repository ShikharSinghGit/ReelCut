import { repairTimeline } from '@reelai/timeline-engine';
import { z } from 'zod';
import {
  AppError,
  ASPECT_RATIOS,
  AUTOMATION_LEVELS,
  CURRENT_PROJECT_SCHEMA_VERSION,
  EDITING_STYLES,
  FRAME_RATES,
  RESOLUTION_PRESETS,
  type MediaAsset,
  type Project,
  type ProjectSettings,
} from '@reelai/shared-types';

/**
 * Runtime schemas for data that crosses a trust boundary: imported project
 * files and records written by older versions of the app. Data this app has
 * just created is already typed, so it is not re-parsed.
 */

const finite = z.number().refine(Number.isFinite, 'must be a finite number');
const id = z.string().min(1).max(128);

export const projectSettingsSchema = z.object({
  aspectRatio: z.enum(ASPECT_RATIOS),
  resolution: z.enum(RESOLUTION_PRESETS),
  fps: z.union(FRAME_RATES.map((f) => z.literal(f)) as [z.ZodLiteral<24>, ...z.ZodLiteral<(typeof FRAME_RATES)[number]>[]]),
  targetDurationSec: finite.min(3).max(600),
  editingStyle: z.enum(EDITING_STYLES),
  aiIntensity: finite.min(0).max(1),
  automationLevel: z.enum(AUTOMATION_LEVELS),
});

/** Tracks are checked structurally here. Deep clip validation belongs to the timeline engine. */
const timelineSchema = z.object({
  tracks: z.array(
    z.looseObject({
      id,
      kind: z.enum(['video', 'audio', 'text', 'overlay', 'effect']),
      name: z.string().max(200),
      hidden: z.boolean(),
      locked: z.boolean(),
      muted: z.boolean(),
      clips: z.array(z.looseObject({ id, kind: z.enum(['media', 'text', 'sticker', 'adjustment']), start: finite.min(0), duration: finite.positive() })),
    }),
  ),
  markers: z.array(z.object({ time: finite.min(0), kind: z.enum(['beat', 'strong-beat', 'bass-drop', 'section', 'user']), label: z.string().nullable() })),
});

export const projectSchema = z.object({
  schemaVersion: z.literal(CURRENT_PROJECT_SCHEMA_VERSION),
  id,
  name: z.string().trim().min(1).max(120),
  createdAt: finite,
  updatedAt: finite,
  revision: z.number().int().min(0),
  settings: projectSettingsSchema,
  videoIds: z.array(id),
  musicId: id.nullable(),
  coverMediaId: id.nullable(),
  timeline: timelineSchema,
  aiEdit: z
    .looseObject({
      plannerVersion: z.number().int(),
      seed: z.number().int(),
      musicMediaId: id.nullable(),
      musicStart: finite.min(0),
      durationSec: finite.min(0),
      decisions: z.array(
        z.looseObject({
          id,
          clipId: id,
          mediaId: id,
          start: finite.min(0),
          end: finite.min(0),
          sourceStart: finite.min(0),
          sourceEnd: finite.min(0),
          speed: finite.positive(),
          status: z.enum(['proposed', 'accepted']),
          reason: z.string().max(1000),
          alternatives: z.array(z.looseObject({ mediaId: id, sourceStart: finite.min(0), sourceEnd: finite.min(0) })).max(20),
        }),
      ).max(2000),
      excludedSegments: z.array(z.object({ mediaId: id, start: finite.min(0), end: finite.min(0) })).max(5000),
      warnings: z.array(z.string().max(500)).max(50),
    })
    .nullable(),
  cover: z
    .object({ time: finite.min(0), title: z.string().max(200).nullable(), titlePresetId: z.string().max(64).nullable(), thumbnailKey: z.string().min(1).max(200) })
    .nullable()
    .optional(),
});

const containerSchema = z.enum(['mp4', 'mov', 'webm', 'matroska', 'mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a']);

const metadataSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('video'),
    container: containerSchema,
    durationSec: finite.positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    fps: finite.positive().nullable(),
    codec: z.string().nullable(),
    bitrate: finite.nullable(),
    decodable: z.boolean(),
    audio: z.object({ codec: z.string().nullable(), sampleRate: finite, channels: z.number().int() }).nullable(),
  }),
  z.object({
    kind: z.literal('audio'),
    container: containerSchema,
    durationSec: finite.positive(),
    codec: z.string().nullable(),
    sampleRate: finite,
    channels: z.number().int(),
    bitrate: finite.nullable(),
  }),
]);

export const mediaAssetSchema = z.object({
  id,
  projectId: id,
  kind: z.enum(['video', 'audio']),
  name: z.string().min(1).max(512),
  mimeType: z.string().max(128),
  sizeBytes: z.number().int().nonnegative(),
  lastModified: finite,
  importedAt: finite,
  metadata: metadataSchema,
  blobLocation: z.enum(['opfs', 'indexeddb']),
  thumbnailKey: z.string().nullable(),
});

function describe(error: z.ZodError): string {
  const first = error.issues[0];
  return first ? `${first.path.join('.') || 'root'}: ${first.message}` : 'unknown error';
}

export function parseProject(raw: unknown): Project {
  const result = projectSchema.safeParse(raw);
  if (!result.success) throw new AppError('invalid-project', `Project data is invalid (${describe(result.error)}).`);
  return result.data as unknown as Project;
}

export function parseMediaAsset(raw: unknown): MediaAsset {
  const result = mediaAssetSchema.safeParse(raw);
  if (!result.success) throw new AppError('invalid-project', `Media record is invalid (${describe(result.error)}).`);
  return result.data as unknown as MediaAsset;
}

export function parseProjectSettings(raw: unknown): ProjectSettings {
  const result = projectSettingsSchema.safeParse(raw);
  if (!result.success) throw new AppError('invalid-project', `Project settings are invalid (${describe(result.error)}).`);
  return result.data as ProjectSettings;
}

type RawProject = Record<string, unknown> & { schemaVersion: number };

/**
 * Upgrade steps. STEPS[n] turns a schema-n project into schema n+1. Steps are
 * append-only and never edited, so any old project, stored snapshot or
 * exported file can be brought forward.
 */
const STEPS: Record<number, (p: RawProject) => RawProject> = {
  // v2 adds the AI edit state.
  1: (p) => ({ ...p, schemaVersion: 2, aiEdit: null }),
};

/**
 * Brings a project record we wrote ourselves up to the current schema, without
 * re-validating it (that is for untrusted input). Used on every read from
 * IndexedDB, so projects saved by older app versions keep working.
 */
export function upgradeStoredProject(raw: unknown): Project {
  if (typeof raw !== 'object' || raw === null) throw new AppError('invalid-project', 'Project data is not an object.');
  let project = raw as RawProject;
  if (typeof project.schemaVersion !== 'number') throw new AppError('invalid-project', 'Project data has no schema version.');
  if (project.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw new AppError('invalid-project', 'This project was made with a newer version of ReelAI Studio.');
  }
  while (project.schemaVersion < CURRENT_PROJECT_SCHEMA_VERSION) {
    const step = STEPS[project.schemaVersion];
    if (!step) throw new AppError('invalid-project', `No upgrade path from project schema ${project.schemaVersion}.`);
    project = step(project);
  }
  return project as unknown as Project;
}

/**
 * Upgrades and fully validates an untrusted project (an imported file). Zod
 * checks the outer shape; the timeline engine then checks every clip,
 * keyframe and effect and replaces bad values. References to unknown media
 * are left for the importer, which rejects the file.
 */
export function migrateProject(raw: unknown): Project {
  const project = parseProject(upgradeStoredProject(raw));
  return { ...project, timeline: repairTimeline(project.timeline, null).timeline };
}
