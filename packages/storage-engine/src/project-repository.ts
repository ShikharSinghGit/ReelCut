import {
  AppError,
  AUDIO_ANALYZER_VERSION,
  VIDEO_ANALYZER_VERSION,
  type AudioAnalysis,
  type VideoAnalysis,
  createEmptyTimeline,
  createId,
  CURRENT_PROJECT_SCHEMA_VERSION,
  toAppError,
  type ExportId,
  type ExportRecord,
  type MediaAsset,
  type MediaId,
  type MediaKind,
  type MediaMetadata,
  type Project,
  type ProjectId,
  type ProjectSettings,
  type ProjectSnapshot,
  type ProjectSummary,
} from '@reelai/shared-types';
import type { BlobStore } from './blob-store';
import type { ReelDb } from './db';
import { upgradeStoredProject } from './schema';

export const MAX_SNAPSHOTS_PER_PROJECT = 20;

export interface AddMediaInput {
  projectId: ProjectId;
  /** The role in the project, which can differ from the file kind (a video file used as music). */
  role: MediaKind;
  file: File;
  metadata: MediaMetadata;
  mimeType: string;
  thumbnail: Blob | null;
  /**
   * For audio: 'music' (default) makes it the project's music track, replacing
   * the old one; 'extra' keeps it as an additional audio item, such as a
   * voiceover, and leaves the music alone.
   */
  attach?: 'music' | 'extra';
}

export interface MediaReferenceReport {
  /** Media records whose bytes are no longer in storage. */
  missing: MediaAsset[];
  /** Ids in the project that have no media record at all. */
  danglingIds: MediaId[];
}

export interface SaveOptions {
  /** Stores a restorable snapshot of the saved state. */
  snapshot?: boolean;
  snapshotLabel?: string | null;
}

/** Aborts a transaction without leaving its done promise as an unhandled rejection. */
function abort(tx: { done: Promise<void>; abort(): void }): void {
  tx.done.catch(() => undefined);
  tx.abort();
}

export function summarize(project: Project): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    createdAt: project.createdAt,
    settings: project.settings,
    videoCount: project.videoIds.length,
    hasMusic: project.musicId !== null,
    coverMediaId: project.coverMediaId,
    coverThumbnailKey: project.cover?.thumbnailKey ?? null,
  };
}

/**
 * All persistence for projects and their media. Project JSON lives in
 * IndexedDB. Media bytes live in the BlobStore and are never modified once
 * written. Saves use optimistic concurrency: a save made from a stale
 * revision fails with 'conflict' rather than overwriting another tab's work.
 */
export class ProjectRepository {
  constructor(
    private readonly db: ReelDb,
    readonly blobs: BlobStore,
    private readonly now: () => number = Date.now,
  ) {}

  async listProjects(): Promise<ProjectSummary[]> {
    const projects = await this.db.getAllFromIndex('projects', 'by-updated');
    return projects.reverse().map((p) => summarize(upgradeStoredProject(p)));
  }

  async getProject(id: ProjectId): Promise<Project> {
    const project = await this.db.get('projects', id);
    if (!project) throw new AppError('not-found', 'This project no longer exists.');
    return upgradeStoredProject(project);
  }

  async createProject(name: string, settings: ProjectSettings): Promise<Project> {
    const trimmed = name.trim();
    if (!trimmed) throw new AppError('invalid-project', 'A project needs a name.');
    const time = this.now();
    const project: Project = {
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      id: createId<'ProjectId'>(),
      name: trimmed.slice(0, 120),
      createdAt: time,
      updatedAt: time,
      revision: 1,
      settings,
      videoIds: [],
      musicId: null,
      coverMediaId: null,
      timeline: createEmptyTimeline(),
      aiEdit: null,
    };
    await this.db.add('projects', project);
    return project;
  }

  /**
   * Saves a project that was loaded at project.revision. Returns the stored
   * project with the next revision.
   */
  async saveProject(project: Project, options: SaveOptions = {}): Promise<Project> {
    const tx = this.db.transaction(['projects', 'snapshots'], 'readwrite');
    const current = await tx.objectStore('projects').get(project.id);
    if (!current) {
      abort(tx);
      throw new AppError('not-found', 'This project no longer exists.');
    }
    if (current.revision !== project.revision) {
      abort(tx);
      throw new AppError('conflict', 'This project was changed in another tab. Reload it to continue.');
    }
    const saved: Project = { ...project, revision: current.revision + 1, updatedAt: this.now() };
    await tx.objectStore('projects').put(saved);
    if (options.snapshot) {
      const snapshots = tx.objectStore('snapshots');
      await snapshots.put({
        projectId: saved.id,
        revision: saved.revision,
        savedAt: saved.updatedAt,
        label: options.snapshotLabel ?? null,
        project: saved,
      });
      const keys = await snapshots.index('by-project').getAllKeys(saved.id);
      const excess = keys.length - MAX_SNAPSHOTS_PER_PROJECT;
      // Keys sort by [projectId, revision], so the oldest come first.
      for (const key of keys.slice(0, Math.max(0, excess))) await snapshots.delete(key);
    }
    await tx.done;
    return saved;
  }

  /** Applies a change to the latest stored revision, for small edits such as renaming. */
  async updateProject(id: ProjectId, change: (project: Project) => Project, options?: SaveOptions): Promise<Project> {
    return this.saveProject(change(await this.getProject(id)), options);
  }

  async renameProject(id: ProjectId, name: string): Promise<Project> {
    const trimmed = name.trim();
    if (!trimmed) throw new AppError('invalid-project', 'A project needs a name.');
    return this.updateProject(id, (p) => ({ ...p, name: trimmed.slice(0, 120) }));
  }

  async listSnapshots(id: ProjectId): Promise<Omit<ProjectSnapshot, 'project'>[]> {
    const snapshots = await this.db.getAllFromIndex('snapshots', 'by-project', id);
    return snapshots.reverse().map(({ project: _project, ...meta }) => meta);
  }

  /**
   * Restores a snapshot as a new revision. History is kept, so a restore can
   * itself be undone. Snapshots version the edit (name, settings, timeline),
   * not the media library: media deleted since then has no bytes to bring back,
   * so the current media list is kept.
   */
  async restoreSnapshot(id: ProjectId, revision: number): Promise<Project> {
    const snapshot = await this.db.get('snapshots', [id, revision]);
    if (!snapshot) throw new AppError('not-found', 'That version is no longer available.');
    const current = await this.getProject(id);
    return this.saveProject(
      {
        ...upgradeStoredProject(snapshot.project),
        revision: current.revision,
        createdAt: current.createdAt,
        videoIds: current.videoIds,
        musicId: current.musicId,
        coverMediaId: current.coverMediaId,
      },
      { snapshot: true, snapshotLabel: `Restored revision ${revision}` },
    );
  }

  async deleteProject(id: ProjectId): Promise<void> {
    const media = await this.db.getAllFromIndex('media', 'by-project', id);
    const coverKey = ((await this.db.get('projects', id)) as Project | undefined)?.cover?.thumbnailKey ?? null;
    // Remove bytes first: if this fails, the records still point at them and the delete can be retried.
    for (const asset of media) await this.blobs.delete(asset.id);
    const tx = this.db.transaction(['projects', 'media', 'thumbnails', 'snapshots', 'exports', 'audioAnalyses', 'videoAnalyses'], 'readwrite');
    for (const asset of media) {
      await tx.objectStore('media').delete(asset.id);
      await tx.objectStore('audioAnalyses').delete(asset.id);
      await tx.objectStore('videoAnalyses').delete(asset.id);
      if (asset.thumbnailKey) await tx.objectStore('thumbnails').delete(asset.thumbnailKey);
    }
    if (coverKey) await tx.objectStore('thumbnails').delete(coverKey);
    for (const key of await tx.objectStore('snapshots').index('by-project').getAllKeys(id)) {
      await tx.objectStore('snapshots').delete(key);
    }
    for (const key of await tx.objectStore('exports').index('by-project').getAllKeys(id)) {
      await tx.objectStore('exports').delete(key);
    }
    await tx.objectStore('projects').delete(id);
    await tx.done;
  }

  async listMedia(projectId: ProjectId): Promise<MediaAsset[]> {
    const media = await this.db.getAllFromIndex('media', 'by-project', projectId);
    return media.sort((a, b) => a.importedAt - b.importedAt);
  }

  async getMedia(id: MediaId): Promise<MediaAsset> {
    const asset = await this.db.get('media', id);
    if (!asset) throw new AppError('not-found', 'This media item no longer exists.');
    return asset;
  }

  /** The original file bytes, or null if storage was evicted. */
  getMediaBlob(id: MediaId): Promise<Blob | null> {
    return this.blobs.get(id);
  }

  async getThumbnail(key: string): Promise<Blob | null> {
    return (await this.db.get('thumbnails', key)) ?? null;
  }

  /** Stores an image under a key, such as a project's custom cover. */
  async putThumbnail(key: string, image: Blob): Promise<void> {
    await this.db.put('thumbnails', image, key);
  }

  async deleteThumbnail(key: string): Promise<void> {
    await this.db.delete('thumbnails', key);
  }

  /**
   * Copies a file into storage and attaches it to the project. Bytes are written
   * before the record, so a failed write leaves no record behind.
   */
  async addMedia(input: AddMediaInput): Promise<MediaAsset> {
    const { projectId, role, file, metadata, mimeType, thumbnail } = input;
    await this.getProject(projectId);
    const id = createId<'MediaId'>();
    try {
      await this.blobs.put(id, file);
    } catch (error) {
      const appError = toAppError(error);
      if (appError.code === 'storage-quota') {
        throw new AppError('storage-quota', `Not enough browser storage to keep "${file.name}". Free space by deleting old projects.`, { cause: error });
      }
      throw appError;
    }
    const asset: MediaAsset = {
      id,
      projectId,
      kind: role,
      name: file.name,
      mimeType,
      sizeBytes: file.size,
      lastModified: file.lastModified,
      importedAt: this.now(),
      metadata,
      blobLocation: this.blobs.location,
      thumbnailKey: thumbnail ? id : null,
    };
    try {
      const tx = this.db.transaction(['projects', 'media', 'thumbnails'], 'readwrite');
      const project = await tx.objectStore('projects').get(projectId);
      if (!project) {
        abort(tx);
        throw new AppError('not-found', 'This project no longer exists.');
      }
      await tx.objectStore('media').add(asset);
      if (thumbnail) await tx.objectStore('thumbnails').put(thumbnail, id);
      const asMusic = role === 'audio' && input.attach !== 'extra';
      const replacedMusic = asMusic ? project.musicId : null;
      const updated: Project = {
        ...project,
        videoIds: role === 'video' ? [...project.videoIds, id] : project.videoIds,
        musicId: asMusic ? id : project.musicId,
        coverMediaId: project.coverMediaId ?? (role === 'video' && thumbnail ? id : null),
        revision: project.revision + 1,
        updatedAt: this.now(),
      };
      await tx.objectStore('projects').put(updated);
      await tx.done;
      if (replacedMusic) await this.deleteMediaRecord(replacedMusic);
      return asset;
    } catch (error) {
      await this.blobs.delete(id).catch(() => undefined);
      throw toAppError(error);
    }
  }

  /** Removes a media item from its project and deletes its stored bytes. */
  async removeMedia(id: MediaId): Promise<void> {
    const asset = await this.getMedia(id);
    const tx = this.db.transaction(['projects'], 'readwrite');
    const project = await tx.objectStore('projects').get(asset.projectId);
    if (project) {
      const videoIds = project.videoIds.filter((v) => v !== id);
      await tx.objectStore('projects').put({
        ...project,
        videoIds,
        musicId: project.musicId === id ? null : project.musicId,
        coverMediaId: project.coverMediaId === id ? (videoIds[0] ?? null) : project.coverMediaId,
        revision: project.revision + 1,
        updatedAt: this.now(),
      });
    }
    await tx.done;
    await this.deleteMediaRecord(id);
  }

  private async deleteMediaRecord(id: MediaId): Promise<void> {
    const asset = await this.db.get('media', id);
    await this.blobs.delete(id);
    const tx = this.db.transaction(['media', 'thumbnails', 'audioAnalyses', 'videoAnalyses'], 'readwrite');
    await tx.objectStore('media').delete(id);
    await tx.objectStore('audioAnalyses').delete(id);
    await tx.objectStore('videoAnalyses').delete(id);
    if (asset?.thumbnailKey) await tx.objectStore('thumbnails').delete(asset.thumbnailKey);
    await tx.done;
  }

  /**
   * Finds media whose bytes are gone. Browsers may evict site data under
   * storage pressure, so this runs whenever a project is opened.
   */
  async validateMediaReferences(projectId: ProjectId): Promise<MediaReferenceReport> {
    const project = await this.getProject(projectId);
    const media = await this.listMedia(projectId);
    const known = new Set(media.map((m) => m.id));
    const referenced = [...project.videoIds, ...(project.musicId ? [project.musicId] : [])];
    const missing: MediaAsset[] = [];
    for (const asset of media) {
      if (!(await this.blobs.has(asset.id))) missing.push(asset);
    }
    return { missing, danglingIds: referenced.filter((id) => !known.has(id)) };
  }

  /**
   * Re-attaches a file to a media record whose bytes are missing. The file must
   * match the original size, so a different clip is not swapped in by mistake.
   */
  async relinkMedia(id: MediaId, file: File): Promise<MediaAsset> {
    const asset = await this.getMedia(id);
    if (file.size !== asset.sizeBytes) {
      throw new AppError('invalid-project', `"${file.name}" does not match the original "${asset.name}" (different file size).`);
    }
    await this.blobs.put(id, file);
    const updated: MediaAsset = { ...asset, blobLocation: this.blobs.location };
    await this.db.put('media', updated);
    return updated;
  }

  /** Stored analysis for a media item, or null if missing or made by an older analyser version. */
  async getAudioAnalysis(mediaId: MediaId): Promise<AudioAnalysis | null> {
    const analysis = await this.db.get('audioAnalyses', mediaId);
    return analysis && analysis.analyzerVersion === AUDIO_ANALYZER_VERSION ? analysis : null;
  }

  async getVideoAnalysis(mediaId: MediaId): Promise<VideoAnalysis | null> {
    const analysis = await this.db.get('videoAnalyses', mediaId);
    return analysis && analysis.analyzerVersion === VIDEO_ANALYZER_VERSION ? analysis : null;
  }

  /** Saves an analysis, unless its media was deleted while the analysis ran. */
  async putAudioAnalysis(analysis: AudioAnalysis): Promise<void> {
    const tx = this.db.transaction(['media', 'audioAnalyses'], 'readwrite');
    if (await tx.objectStore('media').getKey(analysis.mediaId)) await tx.objectStore('audioAnalyses').put(analysis);
    await tx.done;
  }

  async putVideoAnalysis(analysis: VideoAnalysis): Promise<void> {
    const tx = this.db.transaction(['media', 'videoAnalyses'], 'readwrite');
    if (await tx.objectStore('media').getKey(analysis.mediaId)) await tx.objectStore('videoAnalyses').put(analysis);
    await tx.done;
  }

  /**
   * Records a finished export. With a file, a copy is kept in the blob store
   * so it can be downloaded again; if storing it fails (quota), the record is
   * kept without the copy and the error is rethrown for the caller to report.
   */
  async addExport(record: ExportRecord, file: Blob | null): Promise<ExportRecord> {
    let saved: ExportRecord = { ...record, blobKey: null };
    let failure: unknown = null;
    if (file) {
      const key = `export-${record.id}`;
      try {
        await this.blobs.put(key, file);
        saved = { ...record, blobKey: key };
      } catch (error) {
        failure = error;
      }
    }
    await this.db.put('exports', saved);
    if (failure) throw toAppError(failure);
    return saved;
  }

  async getExportFile(record: ExportRecord): Promise<Blob | null> {
    return record.blobKey ? this.blobs.get(record.blobKey) : null;
  }

  async deleteExport(id: ExportId): Promise<void> {
    const record = await this.db.get('exports', id);
    if (!record) return;
    if (record.blobKey) await this.blobs.delete(record.blobKey);
    await this.db.delete('exports', id);
  }

  async listExports(limit = 20): Promise<ExportRecord[]> {
    const records = await this.db.getAllFromIndex('exports', 'by-created');
    return records.reverse().slice(0, limit);
  }

  /** Writes records produced elsewhere (project import). Records are validated by the caller. */
  async putImportedProject(project: Project, media: MediaAsset[]): Promise<void> {
    const tx = this.db.transaction(['projects', 'media'], 'readwrite');
    await tx.objectStore('projects').add(project);
    for (const asset of media) await tx.objectStore('media').add(asset);
    await tx.done;
  }
}
