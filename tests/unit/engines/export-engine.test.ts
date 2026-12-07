import { describe, expect, it } from 'vitest';
import {
  audioSpans,
  buildSettings,
  checkOutput,
  concatList,
  defaultResolution,
  encodeWav,
  estimateSize,
  exportChoices,
  finalArgs,
  frameCount,
  mixAudio,
  planSources,
  segmentArgs,
  videoBitrate,
  type EncoderSupport,
  type Pcm,
} from '@reelai/export-engine';
import { constant, type Clip, type MediaId, type MediaMetadata, type Timeline } from '@reelai/shared-types';
import { appendClip, createMediaClip, createTrack, insertClip, setClipProperty, setClipSpeed, setTransition, updateTrack, type EditContext } from '@reelai/timeline-engine';

const none = { h264: [], hevc: [], vp9: [], av1: [] };
function support(over: Partial<EncoderSupport['webcodecs']> = {}, ffmpeg = true): EncoderSupport {
  return {
    webcodecs: { available: true, video: { ...none, h264: ['720p', '1080p', '1440p', '2160p'] }, audio: { aac: true, opus: true }, ...over },
    ffmpeg: { available: ffmpeg, maxResolution: '1080p' },
  };
}

describe('export choices (capability gating)', () => {
  it('offers only formats the browser can encode, WebCodecs first', () => {
    const choices = exportChoices(support(), true);
    expect(choices.map((c) => c.id)).toEqual(['mp4-h264']);
    expect(choices[0]!.engines.map((e) => e.engine)).toEqual(['webcodecs', 'ffmpeg']);
    expect(choices[0]!.engines[1]!.resolutions).toEqual(['720p', '1080p']);
  });

  it('adds HEVC, VP9 and AV1 only where supported, and only the supported resolutions', () => {
    const choices = exportChoices(support({ video: { h264: ['1080p'], hevc: ['720p', '1080p'], vp9: ['1080p'], av1: [] } }), true);
    expect(choices.map((c) => c.id)).toEqual(['mp4-h264', 'mp4-hevc', 'webm-vp9']);
    expect(choices[1]!.engines).toEqual([{ engine: 'webcodecs', resolutions: ['720p', '1080p'], audioCodec: 'aac' }]);
  });

  it('without WebCodecs leaves only H.264 through FFmpeg', () => {
    const choices = exportChoices(support({ available: false }), true);
    expect(choices).toHaveLength(1);
    expect(choices[0]!.engines.map((e) => e.engine)).toEqual(['ffmpeg']);
  });

  it('falls back to Opus in MP4 without AAC, and drops WebCodecs when there is no audio encoder but the edit has sound', () => {
    expect(exportChoices(support({ audio: { aac: false, opus: true } }), true)[0]!.engines[0]!.audioCodec).toBe('opus');
    const silentEncoders = exportChoices(support({ audio: { aac: false, opus: false } }), true);
    expect(silentEncoders[0]!.engines.map((e) => e.engine)).toEqual(['ffmpeg']);
    // With no sound in the edit, no audio encoder is needed.
    expect(exportChoices(support({ audio: { aac: false, opus: false } }), false)[0]!.engines[0]!.engine).toBe('webcodecs');
  });

  it('offers nothing when neither engine works', () => {
    expect(exportChoices(support({ available: false }, false), true)).toEqual([]);
  });

  it('defaults to the highest resolution up to the project resolution', () => {
    const engine = { engine: 'webcodecs' as const, resolutions: ['720p', '1080p', '2160p'] as const, audioCodec: 'aac' as const };
    expect(defaultResolution({ ...engine, resolutions: [...engine.resolutions] }, '1080p')).toBe('1080p');
    expect(defaultResolution({ ...engine, resolutions: ['1440p', '2160p'] }, '720p')).toBe('1440p');
  });
});

describe('bitrate and size', () => {
  it('scales with pixels, frame rate and quality, and is lower for efficient codecs', () => {
    const hd = videoBitrate(1080, 1920, 30, 'standard', 'h264');
    expect(hd).toBeGreaterThan(3_000_000);
    expect(hd).toBeLessThan(6_000_000);
    expect(videoBitrate(1080, 1920, 60, 'standard', 'h264')).toBeGreaterThan(hd);
    expect(videoBitrate(1080, 1920, 30, 'high', 'h264')).toBeGreaterThan(hd);
    expect(videoBitrate(1080, 1920, 30, 'standard', 'hevc')).toBeLessThan(hd);
    expect(videoBitrate(16, 16, 24, 'draft', 'h264')).toBe(500_000);
  });

  it('builds settings and estimates the file size', () => {
    const [format] = exportChoices(support(), true);
    const s = buildSettings({ format: format!, engine: format!.engines[0]!, resolution: '1080p', fps: 30, quality: 'standard', aspect: '9:16' });
    expect(s).toMatchObject({ engine: 'webcodecs', container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', audioBitrate: 128_000, audioSampleRate: 48_000 });
    const bytes = estimateSize(s, 30, true);
    const raw = ((s.videoBitrate + 128_000) * 30) / 8;
    // The estimate adds about 1 % for container overhead.
    expect(bytes / raw).toBeGreaterThan(1);
    expect(bytes / raw).toBeLessThan(1.02);
    expect(estimateSize(s, 30, false)).toBeLessThan(bytes);
  });
});

let ids = 0;
function ctx(): EditContext {
  return { media: (id) => (id === 'song' ? { kind: 'audio', durationSec: 60 } : { kind: 'video', durationSec: 10 }), newId: () => `id${++ids}` };
}

function edit(): Timeline {
  const c = ctx();
  let tl: Timeline = { tracks: [], markers: [] };
  const v = createTrack(tl, 'video', c, { magnetic: true });
  tl = appendClip(v.timeline, v.trackId, { ...createMediaClip('a' as MediaId, c.media('a' as MediaId)!, c, { duration: 1 }), id: 'A' } as Clip, c);
  tl = appendClip(tl, v.trackId, { ...createMediaClip('b' as MediaId, c.media('b' as MediaId)!, c, { duration: 1, sourceStart: 2 }), id: 'B' } as Clip, c);
  return tl;
}

describe('frame plan', () => {
  it('counts frames so the last starts before the end', () => {
    expect(frameCount(2, 30)).toBe(60);
    expect(frameCount(0, 30)).toBe(1);
  });

  it('lists every source time each clip is sampled at, in order', () => {
    const { frames, sources } = planSources(edit(), 10, { width: 1, height: 1, mediaDuration: () => 10 });
    expect(frames).toBe(20);
    expect(sources.get('A')!.timestamps).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map((t) => expect.closeTo(t, 6)));
    expect(sources.get('B')!.timestamps[0]).toBeCloseTo(2);
    expect(sources.get('B')!).toMatchObject({ firstFrame: 10, lastFrame: 19 });
  });

  it('includes the outgoing clip during a transition', () => {
    const tl = setTransition(edit(), 'B', 'cross-dissolve', 0.4);
    const { sources } = planSources(tl, 10, { width: 1, height: 1, mediaDuration: () => 10 });
    expect(sources.get('A')!.lastFrame).toBe(13);
    expect(sources.get('A')!.timestamps.at(-1)).toBeCloseTo(1.3);
  });
});

/** A source whose samples equal their own source time, so the mix reveals which source time was used. */
function rampPcm(sampleRate = 1000): (id: MediaId, from: number, to: number) => Promise<Pcm> {
  return async (_id, from, to) => {
    const start = Math.max(0, from);
    const n = Math.ceil((to - start) * sampleRate);
    const ch = Float32Array.from({ length: n }, (_, i) => (start + i / sampleRate) / 100);
    return { channels: [ch], sampleRate, start };
  };
}

describe('audio mix', () => {
  it('places each clip at its timeline position and reads the right source time', async () => {
    const { channels } = await mixAudio({ timeline: edit(), sampleRate: 1000, getPcm: rampPcm() });
    expect(channels[0]).toHaveLength(2000);
    expect(channels[0][500]! * 100).toBeCloseTo(0.5, 2);
    expect(channels[0][1500]! * 100).toBeCloseTo(2.5, 2);
    // Mono sources play on both channels.
    expect(channels[1][1500]).toBe(channels[0][1500]);
  });

  it('applies speed, clip volume and mutes', async () => {
    let tl = setClipSpeed(edit(), 'A', 2);
    tl = setClipProperty(tl, 'B', 'volume', 0.5);
    const { channels } = await mixAudio({ timeline: tl, sampleRate: 1000, getPcm: rampPcm() });
    // At 2× speed, 0.25 s into the clip is source time 0.5 s.
    expect(channels[0][250]! * 100).toBeCloseTo(0.5, 2);
    // Clip B now starts at 0.5 s; half volume.
    expect(channels[0][1000]! * 100).toBeCloseTo(0.5 * 2.5, 2);
    const muted = updateTrack(tl, tl.tracks[0]!.id, { muted: true });
    const silent = await mixAudio({ timeline: muted, sampleRate: 1000, getPcm: rampPcm() });
    expect(silent.channels[0].every((v) => v === 0)).toBe(true);
  });

  it('crossfades clips joined by a transition, with gains summing to one', () => {
    const tl = setTransition(edit(), 'B', 'cross-dissolve', 0.4);
    const spans = audioSpans(tl);
    const a = spans.find((s) => s.key === 'A')!;
    const b = spans.find((s) => s.key === 'B')!;
    expect(a.end).toBeCloseTo(1.4);
    for (const t of [1.05, 1.2, 1.35]) expect(a.gain(t) + b.gain(t)).toBeCloseTo(1, 5);
    expect(a.gain(1.5)).toBe(0);
  });

  it('limits the sum to [-1, 1] and survives clips without audio or failed decodes', async () => {
    const c = ctx();
    let tl = edit();
    const a1 = createTrack(tl, 'audio', c);
    tl = insertClip(a1.timeline, a1.trackId, { ...createMediaClip('song' as MediaId, c.media('song' as MediaId)!, c, { duration: 2 }), id: 'S', volume: constant(1) } as Clip, 0, c);
    const loud = async (id: MediaId): Promise<Pcm | null> => {
      if (id === 'b') return null;
      if (id === 'a') throw new Error('bad codec');
      return { channels: [new Float32Array(48_000).fill(0.9), new Float32Array(48_000).fill(-0.9)], sampleRate: 1000, start: 0 };
    };
    const mixed = await mixAudio({ timeline: tl, sampleRate: 1000, getPcm: loud });
    expect(mixed.warnings).toHaveLength(1);
    expect(mixed.channels[0][500]).toBeCloseTo(0.9);
    expect(mixed.channels[1][500]).toBeCloseTo(-0.9);
    const doubled = setClipProperty(tl, 'S', 'volume', 1);
    for (const v of (await mixAudio({ timeline: doubled, sampleRate: 1000, getPcm: async () => ({ channels: [new Float32Array(5000).fill(1)], sampleRate: 1000, start: 0 }) })).channels[0]) {
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });

  it('stops when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(mixAudio({ timeline: edit(), sampleRate: 1000, getPcm: rampPcm(), signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('encodes a valid 16-bit WAV', () => {
    const wav = encodeWav([Float32Array.from([0, 1, -1]), Float32Array.from([0.5, 0, 0])], 48_000);
    const v = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe('RIFF');
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48_000);
    expect(v.getUint32(40, true)).toBe(12);
    expect(v.getInt16(44 + 4, true)).toBe(32767);
    expect(v.getInt16(44 + 8, true)).toBe(-32768);
  });
});

describe('FFmpeg command lines', () => {
  const [format] = exportChoices(support({ available: false }), true);
  const s = buildSettings({ format: format!, engine: format!.engines[0]!, resolution: '720p', fps: 30, quality: 'draft', aspect: '9:16' });

  it('encodes segments with x264 at the chosen bitrate and frame rate', () => {
    const args = segmentArgs(s, 3);
    expect(args).toEqual(expect.arrayContaining(['libx264', '-framerate', '30', '-pix_fmt', 'yuv420p', 'seg0003.mp4']));
    expect(args[args.indexOf('-b:v') + 1]).toBe(`${Math.round(s.videoBitrate / 1000)}k`);
  });

  it('joins segments without re-encoding and adds AAC only when there is audio', () => {
    expect(concatList(2)).toBe("file 'seg0000.mp4'\nfile 'seg0001.mp4'\n");
    const withAudio = finalArgs(s, true, 6);
    expect(withAudio).toEqual(expect.arrayContaining(['-c:v', 'copy', '-c:a', 'aac', 'audio.wav', '+faststart']));
    expect(finalArgs(s, false, 6)).not.toContain('audio.wav');
  });
});

describe('verification', () => {
  const [format] = exportChoices(support(), true);
  const settings = buildSettings({ format: format!, engine: format!.engines[0]!, resolution: '720p', fps: 30, quality: 'draft', aspect: '9:16' });
  const meta = (over: Partial<Extract<MediaMetadata, { kind: 'video' }>> = {}): MediaMetadata => ({
    kind: 'video', container: 'mp4', durationSec: 6.02, width: 720, height: 1280, rotation: 0, fps: 30, codec: 'avc', bitrate: null, decodable: true,
    audio: { codec: 'aac', sampleRate: 48_000, channels: 2 }, ...over,
  });
  const expected = { settings, width: 720, height: 1280, durationSec: 6, hasAudio: true };

  it('passes a matching file', () => {
    const v = checkOutput(meta(), expected, { ok: true, detail: 'ok' });
    expect(v.ok).toBe(true);
    expect(v.checks.map((c) => c.label)).toEqual(['Container', 'Video codec', 'Resolution', 'Length', 'Audio', 'Plays in this browser']);
  });

  it('fails on the wrong size, length, missing audio or playback failure', () => {
    expect(checkOutput(meta({ width: 640 }), expected, null).ok).toBe(false);
    expect(checkOutput(meta({ durationSec: 5 }), expected, null).ok).toBe(false);
    expect(checkOutput(meta({ audio: null }), expected, null).ok).toBe(false);
    expect(checkOutput(meta(), expected, { ok: false, detail: 'no' }).ok).toBe(false);
    expect(checkOutput(null, expected, null)).toMatchObject({ ok: false, probed: null });
  });
});
