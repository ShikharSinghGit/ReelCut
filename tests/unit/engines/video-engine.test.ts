import { describe, expect, it } from 'vitest';
import { AppError, DEFAULT_MEDIA_LIMITS, type MediaMetadata } from '@reelai/shared-types';
import {
  checkProbedMetadata,
  normalizeFrameRate,
  pickMaxExportResolution,
  precheckFile,
  probeMedia,
  sniffContainer,
} from '@reelai/video-engine';
import { bytesWithHeader, createWav } from '../../fixtures/wav';

const ftyp = (brand: string) => bytesWithHeader([0, 0, 0, 0x20, ...[...`ftyp${brand}`].map((c) => c.charCodeAt(0))]);

describe('sniffContainer', () => {
  it.each([
    ['isom', 'mp4', 'video'],
    ['mp42', 'mp4', 'video'],
    ['qt  ', 'mov', 'video'],
    ['M4A ', 'm4a', 'audio'],
  ])('reads ftyp brand %s as %s', (brand, container, kind) => {
    expect(sniffContainer(ftyp(brand))).toMatchObject({ container, likelyKind: kind });
  });

  it('separates WebM from Matroska by doc type', () => {
    const ebml = [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84];
    const webm = bytesWithHeader([...ebml, ...[...'webm'].map((c) => c.charCodeAt(0))]);
    const mkv = bytesWithHeader([...ebml, ...[...'matroska'].map((c) => c.charCodeAt(0))]);
    expect(sniffContainer(webm)?.container).toBe('webm');
    expect(sniffContainer(mkv)?.container).toBe('matroska');
  });

  it('recognises audio containers', () => {
    expect(sniffContainer(createWav({ seconds: 0.01 }).subarray(0, 64))?.container).toBe('wav');
    expect(sniffContainer(bytesWithHeader('ID3\x04'))?.container).toBe('mp3');
    expect(sniffContainer(bytesWithHeader([0xff, 0xfb, 0x90, 0x64]))?.container).toBe('mp3');
    expect(sniffContainer(bytesWithHeader([0xff, 0xf1, 0x50, 0x80]))?.container).toBe('aac');
    expect(sniffContainer(bytesWithHeader('OggS'))?.container).toBe('ogg');
    expect(sniffContainer(bytesWithHeader('fLaC'))?.container).toBe('flac');
  });

  it('rejects non-media bytes regardless of name', () => {
    expect(sniffContainer(bytesWithHeader('<html><script>alert(1)</script>'))).toBeNull();
    expect(sniffContainer(bytesWithHeader([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // PNG
    expect(sniffContainer(new Uint8Array(4))).toBeNull();
  });
});

describe('probeMedia', () => {
  it('reads duration, sample rate and channels from a WAV file', async () => {
    const wav = new Blob([createWav({ seconds: 2, sampleRate: 48_000, channels: 2 })]);
    const metadata = await probeMedia(wav);
    expect(metadata.kind).toBe('audio');
    if (metadata.kind !== 'audio') return;
    expect(metadata.container).toBe('wav');
    expect(metadata.durationSec).toBeCloseTo(2, 2);
    expect(metadata.sampleRate).toBe(48_000);
    expect(metadata.channels).toBe(2);
  });

  it('reports progress stages', async () => {
    const stages: string[] = [];
    await probeMedia(new Blob([createWav({ seconds: 0.5 })]), { onProgress: (p) => stages.push(p.stage) });
    expect(stages[0]).toBe('Reading header');
    expect(stages.at(-1)).toBe('Done');
  });

  it('rejects unsupported and truncated files with stable codes', async () => {
    await expect(probeMedia(new Blob(['just some text, not a video at all']))).rejects.toMatchObject({ code: 'unsupported-format' });
    const truncated = createWav({ seconds: 1 }).subarray(0, 20);
    await expect(probeMedia(new Blob([truncated]))).rejects.toBeInstanceOf(AppError);
  });

  it('stops before reading when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(probeMedia(new Blob([createWav()]), { signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('normalizeFrameRate', () => {
  it('snaps measured NTSC rates and keeps unusual rates', () => {
    expect(normalizeFrameRate(29.97003)).toBe(29.97);
    expect(normalizeFrameRate(30.0001)).toBe(30);
    expect(normalizeFrameRate(12.5)).toBe(12.5);
  });
});

describe('validation', () => {
  const file = (bytes: Uint8Array, name: string) => new File([bytes], name);

  it('rejects files over the size limit before reading them', async () => {
    const limits = { ...DEFAULT_MEDIA_LIMITS, maxAudioBytes: 100 };
    await expect(precheckFile(file(createWav({ seconds: 0.1 }), 'a.wav'), 'audio', limits)).rejects.toMatchObject({ code: 'file-too-large' });
  });

  it('rejects empty files and disguised files', async () => {
    await expect(precheckFile(file(new Uint8Array(), 'empty.mp4'), 'video', DEFAULT_MEDIA_LIMITS)).rejects.toMatchObject({ code: 'corrupt-media' });
    await expect(precheckFile(file(bytesWithHeader('#!/bin/sh\nrm -rf /'), 'clip.mp4'), 'video', DEFAULT_MEDIA_LIMITS)).rejects.toMatchObject({ code: 'unsupported-format' });
  });

  const audio: MediaMetadata = { kind: 'audio', container: 'mp3', durationSec: 10, codec: 'mp3', sampleRate: 44_100, channels: 2, bitrate: null };
  const video: MediaMetadata = {
    kind: 'video', container: 'mp4', durationSec: 10, width: 1920, height: 1080, rotation: 0, fps: 30,
    codec: 'avc', bitrate: null, decodable: true, audio: null,
  };

  it('requires a video track for clips and an audio track for music', () => {
    expect(() => checkProbedMetadata('song.mp3', audio, 'video', DEFAULT_MEDIA_LIMITS)).toThrow(/no video track/);
    expect(() => checkProbedMetadata('silent.mp4', video, 'audio', DEFAULT_MEDIA_LIMITS)).toThrow(/no audio track/);
    expect(() => checkProbedMetadata('song.mp3', audio, 'audio', DEFAULT_MEDIA_LIMITS)).not.toThrow();
  });

  it('enforces duration limits', () => {
    const long = { ...video, durationSec: DEFAULT_MEDIA_LIMITS.maxVideoDurationSec + 1 };
    expect(() => checkProbedMetadata('long.mp4', long, 'video', DEFAULT_MEDIA_LIMITS)).toThrow(AppError);
  });
});

describe('pickMaxExportResolution', () => {
  it('offers 4K only with a hardware encoder that supports it', () => {
    expect(pickMaxExportResolution({}, 8)).toBe('1080p');
    expect(pickMaxExportResolution({ '2160p': true }, 8)).toBe('2160p');
    expect(pickMaxExportResolution({ '1440p': true, '2160p': false }, null)).toBe('1440p');
  });

  it('caps software export on low-memory devices', () => {
    expect(pickMaxExportResolution({}, 2)).toBe('720p');
  });
});
