import { analyzeAudio } from '@reelai/audio-engine';
import {
  DEFAULT_PLANNER_PREFERENCES,
  DEFAULT_PROJECT_SETTINGS,
  VIDEO_ANALYZER_VERSION,
  type AudioAnalysis,
  type MediaAsset,
  type MediaId,
  type PlannerInput,
  type ProjectId,
  type ProjectSettings,
  type VideoAnalysis,
  type VideoSegment,
} from '@reelai/shared-types';
import { drumLoop, quietThenDrop } from './audio';

export interface SceneSpec {
  length: number;
  sharpness?: number;
  motion?: number;
  camera?: number;
  brightness?: number;
}

/** A clip with exactly controlled analysis: scenes of given lengths and metrics, split into ~2 s segments. */
export function makeClip(id: string, scenes: SceneSpec[], fps = 30): { asset: MediaAsset; analysis: VideoAnalysis } {
  const durationSec = scenes.reduce((a, s) => a + s.length, 0);
  const segments: VideoSegment[] = [];
  const cuts: number[] = [];
  let t = 0;
  for (const [i, s] of scenes.entries()) {
    if (i > 0) cuts.push(t);
    const pieces = Math.max(1, Math.round(s.length / 2));
    for (let p = 0; p < pieces; p++) {
      segments.push({
        start: t + (s.length * p) / pieces,
        end: t + (s.length * (p + 1)) / pieces,
        motion: s.motion ?? 0.3,
        cameraMotion: s.camera ?? 0.1,
        sharpness: s.sharpness ?? 0.8,
        brightness: s.brightness ?? 0.5,
        subject: { x: 0.5, y: 0.5 },
        hasFace: null,
        sceneLabel: null,
      });
    }
    t += s.length;
  }
  const asset: MediaAsset = {
    id: id as MediaId, projectId: 'p' as ProjectId, kind: 'video', name: `${id}.mp4`, mimeType: 'video/mp4', sizeBytes: 1, lastModified: 0, importedAt: 0,
    metadata: { kind: 'video', container: 'mp4', durationSec, width: 1920, height: 1080, rotation: 0, fps, codec: 'avc', bitrate: null, decodable: true, audio: null },
    blobLocation: 'opfs', thumbnailKey: null,
  };
  return { asset, analysis: { mediaId: asset.id, analyzerVersion: VIDEO_ANALYZER_VERSION, sampleRate: 4, durationSec, decoder: 'webcodecs', scenes: cuts.map((time) => ({ time, confidence: 1 })), segments } };
}

/** Several clips of evenly good footage: n clips × k scenes × len seconds. */
export function footage(n: number, k = 3, len = 6, spec: Omit<SceneSpec, 'length'> = {}) {
  return Array.from({ length: n }, (_, i) => makeClip(`clip${i}`, Array.from({ length: k }, () => ({ length: len, ...spec }))));
}

const SR = 22_050;
const cache = new Map<string, AudioAnalysis>();
/** Real analyser output for synthetic songs, cached across tests. */
export function song(kind: 'loop' | 'drop', bpm = 120, seconds = 40, dropAt = 12): AudioAnalysis {
  const key = `${kind}-${bpm}-${seconds}-${dropAt}`;
  if (!cache.has(key)) {
    const pcm = kind === 'loop' ? drumLoop({ sampleRate: SR, seconds }, bpm) : quietThenDrop({ sampleRate: SR, seconds }, bpm, dropAt);
    cache.set(key, analyzeAudio(pcm, SR, 'music' as MediaId));
  }
  return cache.get(key)!;
}

export function plannerInput(videos: { asset: MediaAsset; analysis: VideoAnalysis }[], music: AudioAnalysis | null, settings: Partial<ProjectSettings> = {}): PlannerInput {
  return {
    settings: { ...DEFAULT_PROJECT_SETTINGS, ...settings },
    music,
    videos,
    excludedSegments: [],
    locked: [],
    musicStart: null,
    durationSec: null,
    preferences: DEFAULT_PLANNER_PREFERENCES,
    seed: 42,
  };
}
