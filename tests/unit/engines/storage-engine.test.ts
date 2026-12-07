import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AUDIO_ANALYZER_VERSION,
  VIDEO_ANALYZER_VERSION,
  type AudioAnalysis,
  type VideoAnalysis,
  DEFAULT_PROJECT_SETTINGS,
  identityTransform,
  constant,
  type MediaClip,
  type MediaId,
  type MediaMetadata,
  type ClipId,
  type ExportId,
  type ExportRecord,
  type TrackId,
} from '@reelai/shared-types';
import {
  deserializeProject,
  IdbBlobStore,
  MAX_SNAPSHOTS_PER_PROJECT,
  guardOpen,
  openReelDb,
  ProjectRepository,
  serializeProject,
  type BlobStore,
} from '@reelai/storage-engine';

const videoMeta: MediaMetadata = {
  kind: 'video', container: 'mp4', durationSec: 12, width: 1920, height: 1080, rotation: 0, fps: 30,
  codec: 'avc', bitrate: 8_000_000, decodable: true, audio: null,
};
const audioMeta: MediaMetadata = { kind: 'audio', container: 'mp3', durationSec: 90, codec: 'mp3', sampleRate: 44_100, channels: 2, bitrate: 320_000 };

let dbCounter = 0;
let clock = 1_000;
let repo: ProjectRepository;
let blobs: BlobStore;
let db: Awaited<ReturnType<typeof openReelDb>>;

beforeEach(async () => {
  dbCounter += 1;
  clock = 1_000;
  db = await openReelDb(`test-${dbCounter}`);
  blobs = new IdbBlobStore(db);
  repo = new ProjectRepository(db, blobs, () => (clock += 10));
});

const file = (name: string, bytes = 32) => new File([new Uint8Array(bytes).fill(7)], name, { lastModified: 42 });

async function addVideo(projectId: Parameters<ProjectRepository['getProject']>[0], name = 'clip.mp4', withThumb = true) {
  return repo.addMedia({ projectId, role: 'video', file: file(name), metadata: videoMeta, mimeType: 'video/mp4', thumbnail: withThumb ? new Blob(['jpg']) : null });
}

describe('ProjectRepository', () => {
  it('creates projects and lists them newest first', async () => {
    const a = await repo.createProject('First', DEFAULT_PROJECT_SETTINGS);
    const b = await repo.createProject('  Second  ', DEFAULT_PROJECT_SETTINGS);
    expect(b.name).toBe('Second');
    expect((await repo.listProjects()).map((p) => p.id)).toEqual([b.id, a.id]);
  });

  it('rejects blank names', async () => {
    await expect(repo.createProject('   ', DEFAULT_PROJECT_SETTINGS)).rejects.toMatchObject({ code: 'invalid-project' });
  });

  it('increments the revision on save and refuses stale saves', async () => {
    const project = await repo.createProject('P', DEFAULT_PROJECT_SETTINGS);
    const saved = await repo.saveProject({ ...project, name: 'P2' });
    expect(saved.revision).toBe(project.revision + 1);
    expect(saved.updatedAt).toBeGreaterThan(project.updatedAt);
    // A second tab still holding the original revision must not overwrite.
    await expect(repo.saveProject({ ...project, name: 'stale' })).rejects.toMatchObject({ code: 'conflict' });
    expect((await repo.getProject(project.id)).name).toBe('P2');
  });

  it('keeps a bounded snapshot history and restores from it', async () => {
    let project = await repo.createProject('History', DEFAULT_PROJECT_SETTINGS);
    for (let i = 0; i < MAX_SNAPSHOTS_PER_PROJECT + 5; i++) {
      project = await repo.saveProject({ ...project, name: `v${i}` }, { snapshot: true });
    }
    const snapshots = await repo.listSnapshots(project.id);
    expect(snapshots).toHaveLength(MAX_SNAPSHOTS_PER_PROJECT);
    expect(snapshots[0]!.revision).toBe(project.revision);

    const oldest = snapshots.at(-1)!;
    const restored = await repo.restoreSnapshot(project.id, oldest.revision);
    expect(restored.name).toBe('v5');
    expect(restored.revision).toBe(project.revision + 1);
  });

  it('keeps the current media list when restoring an older version', async () => {
    const project = await repo.createProject('Media history', DEFAULT_PROJECT_SETTINGS);
    const before = await repo.updateProject(project.id, (p) => p, { snapshot: true });
    const clip = await addVideo(project.id);
    const restored = await repo.restoreSnapshot(project.id, before.revision);
    expect(restored.videoIds).toEqual([clip.id]);
  });

  it('adds video and music, and replacing music deletes the old track', async () => {
    const project = await repo.createProject('Media', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    const song1 = await repo.addMedia({ projectId: project.id, role: 'audio', file: file('a.mp3'), metadata: audioMeta, mimeType: 'audio/mpeg', thumbnail: null });
    const song2 = await repo.addMedia({ projectId: project.id, role: 'audio', file: file('b.mp3'), metadata: audioMeta, mimeType: 'audio/mpeg', thumbnail: null });

    const stored = await repo.getProject(project.id);
    expect(stored.videoIds).toEqual([clip.id]);
    expect(stored.coverMediaId).toBe(clip.id);
    expect(stored.musicId).toBe(song2.id);
    expect(await blobs.has(song1.id)).toBe(false);
    expect((await repo.listMedia(project.id)).map((m) => m.id)).toEqual([clip.id, song2.id]);
    expect(await repo.getThumbnail(clip.thumbnailKey!)).not.toBeNull();
  });

  it('removes media and picks a new cover', async () => {
    const project = await repo.createProject('Cover', DEFAULT_PROJECT_SETTINGS);
    const first = await addVideo(project.id, 'one.mp4');
    const second = await addVideo(project.id, 'two.mp4');
    await repo.removeMedia(first.id);
    const stored = await repo.getProject(project.id);
    expect(stored.videoIds).toEqual([second.id]);
    expect(stored.coverMediaId).toBe(second.id);
    expect(await blobs.has(first.id)).toBe(false);
  });

  it('deletes a project with all of its media, thumbnails and snapshots', async () => {
    const project = await repo.createProject('Gone', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    await repo.updateProject(project.id, (p) => p, { snapshot: true });
    await repo.deleteProject(project.id);
    await expect(repo.getProject(project.id)).rejects.toMatchObject({ code: 'not-found' });
    expect(await repo.listMedia(project.id)).toEqual([]);
    expect(await repo.listSnapshots(project.id)).toEqual([]);
    expect(await blobs.has(clip.id)).toBe(false);
    expect(await repo.getThumbnail(clip.id)).toBeNull();
  });

  it('detects evicted media and relinks only a matching file', async () => {
    const project = await repo.createProject('Evicted', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    expect((await repo.validateMediaReferences(project.id)).missing).toEqual([]);

    await blobs.delete(clip.id);
    const report = await repo.validateMediaReferences(project.id);
    expect(report.missing.map((m) => m.id)).toEqual([clip.id]);

    await expect(repo.relinkMedia(clip.id, file('clip.mp4', 99))).rejects.toMatchObject({ code: 'invalid-project' });
    await repo.relinkMedia(clip.id, file('renamed.mp4'));
    expect((await repo.validateMediaReferences(project.id)).missing).toEqual([]);
  });

  it('rolls back stored bytes when the project is gone', async () => {
    const project = await repo.createProject('Race', DEFAULT_PROJECT_SETTINGS);
    await repo.deleteProject(project.id);
    await expect(addVideo(project.id)).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('analyses', () => {
  const audio = (mediaId: MediaId, analyzerVersion = AUDIO_ANALYZER_VERSION) =>
    ({ mediaId, analyzerVersion, durationSec: 1, bpm: 120, beats: [], curves: { rms: { hopSec: 0.02, values: new Float32Array([0.1, 0.2]) } } }) as unknown as AudioAnalysis;
  const video = (mediaId: MediaId) =>
    ({ mediaId, analyzerVersion: VIDEO_ANALYZER_VERSION, durationSec: 1, scenes: [], segments: [] }) as unknown as VideoAnalysis;

  it('stores analyses with typed arrays intact', async () => {
    const project = await repo.createProject('A', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    await repo.putAudioAnalysis(audio(clip.id));
    await repo.putVideoAnalysis(video(clip.id));
    const stored = await repo.getAudioAnalysis(clip.id);
    expect(stored!.curves.rms.values).toBeInstanceOf(Float32Array);
    expect(Array.from(stored!.curves.rms.values)).toEqual([Math.fround(0.1), Math.fround(0.2)]);
    expect(await repo.getVideoAnalysis(clip.id)).not.toBeNull();
  });

  it('treats results from an older analyser version as missing', async () => {
    const project = await repo.createProject('Old', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    await repo.putAudioAnalysis(audio(clip.id, AUDIO_ANALYZER_VERSION - 1));
    expect(await repo.getAudioAnalysis(clip.id)).toBeNull();
  });

  it('drops a result whose media was deleted while it was computing', async () => {
    const project = await repo.createProject('Race', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    await repo.removeMedia(clip.id);
    await repo.putVideoAnalysis(video(clip.id));
    expect(await repo.getVideoAnalysis(clip.id)).toBeNull();
  });

  it('deletes analyses with their media and with their project', async () => {
    const project = await repo.createProject('Cascade', DEFAULT_PROJECT_SETTINGS);
    const a = await addVideo(project.id, 'a.mp4');
    const b = await addVideo(project.id, 'b.mp4');
    await repo.putVideoAnalysis(video(a.id));
    await repo.putVideoAnalysis(video(b.id));
    await repo.removeMedia(a.id);
    expect(await repo.getVideoAnalysis(a.id)).toBeNull();
    await repo.deleteProject(project.id);
    expect(await repo.getVideoAnalysis(b.id)).toBeNull();
  });
});

describe('schema upgrades', () => {
  it('upgrades a version 1 database and keeps its projects', async () => {
    const name = `upgrade-${Math.random()}`;
    const v1 = await openReelDb(name, 1);
    expect([...v1.objectStoreNames]).not.toContain('audioAnalyses');
    const oldRepo = new ProjectRepository(v1, new IdbBlobStore(v1));
    const project = await oldRepo.createProject('Made in v1', DEFAULT_PROJECT_SETTINGS);
    v1.close();

    const v2 = await openReelDb(name);
    expect([...v2.objectStoreNames]).toEqual(expect.arrayContaining(['audioAnalyses', 'videoAnalyses']));
    const newRepo = new ProjectRepository(v2, new IdbBlobStore(v2));
    expect((await newRepo.getProject(project.id)).name).toBe('Made in v1');
  });

  it('lets a newer tab upgrade while an older connection is open', async () => {
    const name = `blocking-${Math.random()}`;
    const old = await openReelDb(name, 1);
    const upgraded = await openReelDb(name, 2);
    expect(upgraded.version).toBe(2);
    await expect(old.get('projects', 'x' as never)).rejects.toThrow();
  });
});

describe('project schema migrations', () => {
  it('reads a schema 1 project written by an older app version', async () => {
    const name = `schema1-${Math.random()}`;
    const db = await openReelDb(name);
    const legacy = {
      schemaVersion: 1, id: 'p-old', name: 'Old', createdAt: 1, updatedAt: 1, revision: 3, settings: DEFAULT_PROJECT_SETTINGS,
      videoIds: [], musicId: null, coverMediaId: null, timeline: { tracks: [], markers: [] },
    };
    await db.put('projects', legacy as never);
    const r = new ProjectRepository(db, new IdbBlobStore(db));
    const project = await r.getProject('p-old' as never);
    expect(project.schemaVersion).toBe(2);
    expect(project.aiEdit).toBeNull();
    expect((await r.listProjects())[0]!.name).toBe('Old');
    // Saving writes it back at the current schema.
    await r.saveProject({ ...project, name: 'Old, saved' });
    expect((await db.get('projects', 'p-old' as never))!.schemaVersion).toBe(2);
  });

  it('imports a schema 1 project file', () => {
    const file = {
      format: 'reelai-studio-project', version: 1, exportedAt: 0, media: [],
      project: { schemaVersion: 1, id: 'p', name: 'Legacy', createdAt: 1, updatedAt: 1, revision: 1, settings: DEFAULT_PROJECT_SETTINGS, videoIds: [], musicId: null, coverMediaId: null, timeline: { tracks: [], markers: [] } },
    };
    expect(deserializeProject(JSON.stringify(file)).project).toMatchObject({ schemaVersion: 2, aiEdit: null, name: 'Legacy (imported)' });
  });

  it('remaps media ids inside the AI edit on import, and drops entries for missing media', async () => {
    const project = await repo.createProject('AI', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    const current = await repo.getProject(project.id);
    const decision = {
      id: 'd1', clipId: 'c1', start: 0, end: 2, mediaId: clip.id, sourceStart: 1, sourceEnd: 3, speed: 1, score: 0.8, reason: 'r', status: 'accepted',
      alternatives: [{ mediaId: clip.id, sourceStart: 4, sourceEnd: 6, speed: 1, score: 0.7, reason: 'alt' }, { mediaId: 'gone', sourceStart: 0, sourceEnd: 1, speed: 1, score: 0.1, reason: 'x' }],
    };
    const withAi = {
      ...current,
      aiEdit: {
        plannerVersion: 1, seed: 7, musicMediaId: null, musicStart: 0, durationSec: 2, generatedAt: 0, warnings: [], preferences: { qualityBias: 1 },
        decisions: [decision], excludedSegments: [{ mediaId: clip.id, start: 8, end: 9 }, { mediaId: 'gone', start: 0, end: 1 }],
      },
    } as unknown as typeof current;
    const imported = deserializeProject(serializeProject(withAi, await repo.listMedia(project.id)));
    const newId = imported.media[0]!.id;
    const ai = imported.project.aiEdit!;
    expect(ai.decisions[0]!.mediaId).toBe(newId);
    expect(ai.decisions[0]!.alternatives.map((a) => a.mediaId)).toEqual([newId]);
    expect(ai.excludedSegments).toEqual([{ mediaId: newId, start: 8, end: 9 }]);
  });
});

describe('project files', () => {
  it('round-trips with fresh ids and remapped media references', async () => {
    const project = await repo.createProject('Trip', DEFAULT_PROJECT_SETTINGS);
    const clip = await addVideo(project.id);
    const current = await repo.getProject(project.id);
    const mediaClip: MediaClip = {
      id: 'c1' as ClipId, kind: 'media', mediaId: clip.id, start: 0, duration: 2, sourceStart: 1, sourceEnd: 3, speed: 1,
      reversed: false, volume: constant(1), muted: false, transform: identityTransform(), blendMode: 'normal',
      effects: [], transitionIn: null, aiDecisionId: null,
    };
    const withTimeline = {
      ...current,
      timeline: { tracks: [{ id: 't1' as TrackId, kind: 'video' as const, name: 'V1', hidden: false, locked: false, muted: false, clips: [mediaClip] }], markers: [] },
    };
    const json = serializeProject(withTimeline, await repo.listMedia(project.id));

    const imported = deserializeProject(json);
    expect(imported.project.id).not.toBe(project.id);
    expect(imported.project.name).toBe('Trip (imported)');
    const newMediaId = imported.media[0]!.id;
    expect(newMediaId).not.toBe(clip.id);
    expect(imported.project.videoIds).toEqual([newMediaId]);
    expect((imported.project.timeline.tracks[0]!.clips[0] as MediaClip).mediaId).toBe(newMediaId);

    // Imported media has no bytes yet, so it shows up as missing until relinked.
    await repo.putImportedProject(imported.project, imported.media);
    expect((await repo.validateMediaReferences(imported.project.id)).missing).toHaveLength(1);
  });

  it('rejects malformed, foreign and future files', () => {
    expect(() => deserializeProject('not json')).toThrow(/not a ReelAI Studio project/);
    expect(() => deserializeProject(JSON.stringify({ format: 'other' }))).toThrow(/not a ReelAI Studio project/);
    const future = { format: 'reelai-studio-project', version: 1, exportedAt: 0, project: { schemaVersion: 99 }, media: [] };
    expect(() => deserializeProject(JSON.stringify(future))).toThrow(/newer version/);
  });

  it('rejects out-of-range settings', async () => {
    const project = await repo.createProject('Bad', DEFAULT_PROJECT_SETTINGS);
    const bad = { ...project, settings: { ...project.settings, fps: 29 } };
    expect(() => deserializeProject(serializeProject(bad, []))).toThrow(/settings\.fps/);
  });

  it('rejects timelines that reference unknown media', async () => {
    const project = await repo.createProject('Dangling', DEFAULT_PROJECT_SETTINGS);
    const bad = {
      ...project,
      timeline: {
        tracks: [{ id: 't' as TrackId, kind: 'video' as const, name: 'V', hidden: false, locked: false, muted: false,
          clips: [{ id: 'c' as ClipId, kind: 'media' as const, mediaId: 'nope' as MediaId, start: 0, duration: 1 } as unknown as MediaClip] }],
        markers: [],
      },
    };
    expect(() => deserializeProject(serializeProject(bad, []))).toThrow(/refers to media/);
  });
});

describe('exports', () => {
  const record = (id: string, projectId: string): ExportRecord => ({
    id: id as ExportId,
    projectId: projectId as ProjectId,
    projectName: 'P',
    createdAt: 1,
    settings: { engine: 'webcodecs', container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', resolution: '720p', fps: 30, quality: 'draft', videoBitrate: 1e6, audioBitrate: 96e3, audioSampleRate: 48_000 },
    sizeBytes: 3,
    durationSec: 1,
    blobKey: null,
    fileName: 'p.mp4',
    mimeType: 'video/mp4',
    renderSec: 1,
    verification: null,
  });

  it('keeps a copy when asked, and deleting removes the record and the copy', async () => {
    const project = await repo.createProject('P', DEFAULT_PROJECT_SETTINGS);
    const saved = await repo.addExport(record('e1', project.id), new Blob(['abc'], { type: 'video/mp4' }));
    expect(saved.blobKey).toBe('export-e1');
    expect(await (await repo.getExportFile(saved))!.text()).toBe('abc');
    expect(await repo.listExports()).toHaveLength(1);
    await repo.deleteExport(saved.id);
    expect(await repo.listExports()).toHaveLength(0);
    expect(await blobs.has('export-e1')).toBe(false);
  });

  it('records the export without a copy when the copy cannot be stored, and reports why', async () => {
    const project = await repo.createProject('P', DEFAULT_PROJECT_SETTINGS);
    const full: BlobStore = {
      location: blobs.location,
      put: async () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
      get: (k) => blobs.get(k),
      has: (k) => blobs.has(k),
      delete: (k) => blobs.delete(k),
    };
    const r = new ProjectRepository(db, full);
    await expect(r.addExport(record('e2', project.id), new Blob(['x']))).rejects.toMatchObject({ code: 'storage-quota' });
    expect((await r.listExports())[0]).toMatchObject({ id: 'e2', blobKey: null });
  });

  it('deleting a project deletes its exports', async () => {
    const project = await repo.createProject('P', DEFAULT_PROJECT_SETTINGS);
    await repo.addExport(record('e3', project.id), null);
    await repo.deleteProject(project.id);
    expect(await repo.listExports()).toHaveLength(0);
  });
});

describe('opening storage', () => {
  it('fails with a clear message instead of hanging when another tab blocks the upgrade', async () => {
    // An old tab: a version-1 connection that ignores requests to close.
    const old: IDBDatabase = await new Promise((resolve) => {
      const q = indexedDB.open('blocked-test', 1);
      q.onsuccess = () => resolve(q.result);
    });
    await expect(openReelDb('blocked-test', 2)).rejects.toMatchObject({ code: 'storage-unavailable', message: expect.stringMatching(/another tab/) });
    old.close();
  });

  it('times out with advice when the browser never answers, and closes a late connection', async () => {
    let late: (db: { close(): void }) => void = () => undefined;
    const pending = new Promise<{ close(): void }>((r) => (late = r));
    await expect(guardOpen(() => pending, 30)).rejects.toMatchObject({ code: 'storage-unavailable', message: expect.stringMatching(/did not open in time/) });
    let closed = false;
    late({ close: () => (closed = true) });
    await Promise.resolve();
    expect(closed).toBe(true);
  });
});
