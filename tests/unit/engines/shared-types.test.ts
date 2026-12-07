import { describe, expect, it } from 'vitest';
import { AppError, formatBytes, formatDuration, outputDimensions, toAppError } from '@reelai/shared-types';

describe('outputDimensions', () => {
  it.each([
    ['9:16', '1080p', 1080, 1920],
    ['16:9', '1080p', 1920, 1080],
    ['1:1', '720p', 720, 720],
    ['4:5', '1080p', 1080, 1350],
    ['4:3', '1440p', 1920, 1440],
    ['16:9', '2160p', 3840, 2160],
  ] as const)('%s at %s is %ix%i', (aspect, res, w, h) => {
    expect(outputDimensions(aspect, res)).toEqual({ width: w, height: h });
  });

  it('always yields even dimensions', () => {
    for (const aspect of ['9:16', '16:9', '1:1', '4:5', '4:3'] as const) {
      for (const res of ['720p', '1080p', '1440p', '2160p'] as const) {
        const { width, height } = outputDimensions(aspect, res);
        expect(width % 2).toBe(0);
        expect(height % 2).toBe(0);
      }
    }
  });
});

describe('formatting', () => {
  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 3)).toBe('5.0 GB');
    expect(formatBytes(-1)).toBe('-');
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65.4)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(Number.NaN)).toBe('-');
  });
});

describe('toAppError', () => {
  it('maps quota and abort errors to stable codes', () => {
    expect(toAppError(new DOMException('full', 'QuotaExceededError')).code).toBe('storage-quota');
    expect(toAppError(new DOMException('stop', 'AbortError')).code).toBe('cancelled');
    expect(toAppError(new Error('x')).code).toBe('unknown');
    const original = new AppError('not-found', 'gone');
    expect(toAppError(original)).toBe(original);
  });
});
