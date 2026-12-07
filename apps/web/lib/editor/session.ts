import type { MediaAsset, MediaKind, MediaMetadata, Project, ProjectCover, Timeline } from '@reelai/shared-types';
import { getServices } from '../services';

/**
 * The editor's connection to storage. It saves against the revision it last
 * saw, so a change made elsewhere (another tab) raises a conflict instead of
 * being overwritten. Every write from the editor page goes through here for
 * the same reason.
 */
export class EditorSession {
  constructor(
    private base: Project,
    private readonly onSaved: (project: Project) => void,
  ) {}

  get project(): Project {
    return this.base;
  }

  /** Writes run one at a time: each saves against the revision the previous one produced. */
  private queue: Promise<unknown> = Promise.resolve();
  private run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  saveTimeline = (timeline: Timeline, edits: number): Promise<void> => this.run(() => this.writeTimeline(timeline, edits));

  private async writeTimeline(timeline: Timeline, edits: number): Promise<void> {
    const { repo } = await getServices();
    const ai = this.base.aiEdit;
    this.base = await repo.saveProject({
      ...this.base,
      timeline,
      // Counted so the AI assistant can warn before rebuilding a hand-edited track.
      aiEdit: ai ? { ...ai, manualEdits: (ai.manualEdits ?? 0) + edits } : null,
    });
    this.onSaved(this.base);
  }

  /**
   * Adds a file to the project during an editing session, as an extra audio
   * item (a voiceover) that does not replace the music. Adding media bumps the
   * stored revision, so the session adopts it to keep saving without a conflict.
   */
  addMedia(input: { role: MediaKind; file: File; metadata: MediaMetadata; mimeType: string; thumbnail: Blob | null }): Promise<MediaAsset> {
    return this.run(() => this.writeMedia(input));
  }

  private async writeMedia(input: { role: MediaKind; file: File; metadata: MediaMetadata; mimeType: string; thumbnail: Blob | null }): Promise<MediaAsset> {
    const { repo } = await getServices();
    const asset = await repo.addMedia({ projectId: this.base.id, ...input, attach: 'extra' });
    const stored = await repo.getProject(this.base.id);
    // Keep this session's timeline and AI state; take the stored media lists and revision.
    this.base = { ...this.base, videoIds: stored.videoIds, musicId: stored.musicId, coverMediaId: stored.coverMediaId, revision: stored.revision, updatedAt: stored.updatedAt };
    this.onSaved(this.base);
    return asset;
  }

  /** Saves a custom cover image and its settings, replacing the previous cover. Null removes it. */
  saveCover(image: Blob | null, meta: Omit<ProjectCover, 'thumbnailKey'> | null): Promise<Project> {
    return this.run(() => this.writeCover(image, meta));
  }

  private async writeCover(image: Blob | null, meta: Omit<ProjectCover, 'thumbnailKey'> | null): Promise<Project> {
    const { repo } = await getServices();
    const old = this.base.cover?.thumbnailKey ?? null;
    let cover: ProjectCover | null = null;
    if (image && meta) {
      // A new key each time, so cached thumbnails of the old cover are not shown.
      const key = `cover-${this.base.id}-${Date.now().toString(36)}`;
      await repo.putThumbnail(key, image);
      cover = { ...meta, thumbnailKey: key };
    }
    this.base = await repo.saveProject({ ...this.base, cover });
    if (old && old !== cover?.thumbnailKey) await repo.deleteThumbnail(old).catch(() => undefined);
    this.onSaved(this.base);
    return this.base;
  }

  saveVersion(label: string | null): Promise<Project> {
    return this.run(async () => {
      const { repo } = await getServices();
      this.base = await repo.saveProject(this.base, { snapshot: true, snapshotLabel: label });
      this.onSaved(this.base);
      return this.base;
    });
  }
}
