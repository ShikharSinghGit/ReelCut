import type { MediaId, ProjectId } from './ids';
import type { EditDecision, PlannerPreferences, SourceRange } from './engines';
import type { Timeline } from './timeline';

export const ASPECT_RATIOS = ['9:16', '16:9', '1:1', '4:5', '4:3'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

/** Resolution presets are named after the short edge, so 1080p in 9:16 is 1080x1920. */
export const RESOLUTION_PRESETS = ['720p', '1080p', '1440p', '2160p'] as const;
export type ResolutionPreset = (typeof RESOLUTION_PRESETS)[number];

export const FRAME_RATES = [24, 25, 30, 50, 60] as const;
export type FrameRate = (typeof FRAME_RATES)[number];

export const EDITING_STYLES = ['cinematic', 'travel', 'action', 'portrait', 'smooth'] as const;
export type EditingStyle = (typeof EDITING_STYLES)[number];

export const AUTOMATION_LEVELS = ['manual', 'assisted', 'automatic'] as const;
export type AutomationLevel = (typeof AUTOMATION_LEVELS)[number];

export interface ProjectSettings {
  aspectRatio: AspectRatio;
  resolution: ResolutionPreset;
  fps: FrameRate;
  /** Desired length of the generated edit. */
  targetDurationSec: number;
  editingStyle: EditingStyle;
  /** 0 to 1: how strongly AI-chosen effects and cuts are applied. */
  aiIntensity: number;
  automationLevel: AutomationLevel;
}

export const CURRENT_PROJECT_SCHEMA_VERSION = 2;

/** The AI planner's state for a project: what it decided and why, kept for review and regeneration. */
export interface AiEditState {
  plannerVersion: number;
  seed: number;
  musicMediaId: MediaId | null;
  musicStart: number;
  durationSec: number;
  decisions: EditDecision[];
  excludedSegments: SourceRange[];
  preferences: PlannerPreferences;
  warnings: string[];
  generatedAt: number;
  /**
   * Manual edits made in the editor since the AI last built the timeline.
   * AI operations rebuild the AI track, so the assistant warns when this is
   * above 0. Optional: absent in edits saved before Phase 4.
   */
  manualEdits?: number;
}

/** A custom cover (thumbnail) made in the editor: a frame of the edit with an optional title. */
export interface ProjectCover {
  /** Timeline time of the frame. */
  time: number;
  title: string | null;
  /** Text preset used for the title. */
  titlePresetId: string | null;
  /** Key of the rendered JPEG in the thumbnails store. */
  thumbnailKey: string;
}

export interface Project {
  schemaVersion: typeof CURRENT_PROJECT_SCHEMA_VERSION;
  id: ProjectId;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Incremented on every save. Used for version history and conflict detection. */
  revision: number;
  settings: ProjectSettings;
  /** Video media, in import order. */
  videoIds: MediaId[];
  /** Background music. Null until the user adds a track. */
  musicId: MediaId | null;
  /** Media used for the project card thumbnail. */
  coverMediaId: MediaId | null;
  timeline: Timeline;
  /** Added in schema 2. Null until the user generates an AI edit. */
  aiEdit: AiEditState | null;
  /** Custom cover. Absent in projects saved before covers existed. */
  cover?: ProjectCover | null;
}

export interface ProjectSummary {
  id: ProjectId;
  name: string;
  updatedAt: number;
  createdAt: number;
  settings: ProjectSettings;
  videoCount: number;
  hasMusic: boolean;
  coverMediaId: MediaId | null;
  /** Thumbnail key of the custom cover, when there is one. */
  coverThumbnailKey?: string | null;
}

export interface ProjectSnapshot {
  projectId: ProjectId;
  revision: number;
  savedAt: number;
  label: string | null;
  project: Project;
}

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  aspectRatio: '9:16',
  resolution: '1080p',
  fps: 30,
  targetDurationSec: 30,
  editingStyle: 'cinematic',
  aiIntensity: 0.6,
  automationLevel: 'assisted',
};
