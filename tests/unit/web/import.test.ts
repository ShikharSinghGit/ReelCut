import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError, DEFAULT_MEDIA_LIMITS, DEFAULT_PROJECT_SETTINGS, type MediaMetadata } from '@reelai/shared-types';
import { createProjectWithMedia, processMediaFile, type ImportDeps, type ReadyMedia } from '@/lib/import-pipeline';
import { configureImportDeps, isBusy, readyMedia, useImportStore } from '@/stores/import-store';
import { createWav } from '../../fixtures/wav';

const video: MediaMetadata = {
  kind: 'video', container: 'mp4', durationSec: 5, width: 1280, height: 720, rotation: 0, fps: 30,
  codec: 'avc', bitrate: null, decodable: true, audio: null,
};
const audio: MediaMetadata = { kind: 'audio', container: 'wav', durationSec: 5, codec: 'pcm-s16', sampleRate: 44_100, channels: 2, bitrate: null };

// Real container bytes, so the magic-byte precheck passes. The probe is faked per test.
const mediaFile = (name: string) => new File([createWav({ seconds: 0.05 })], name);

function deps(overrides: Partial<ImportDeps> = {}): ImportDeps {
  return {
    limits: DEFAULT_MEDIA_LIMITS,
    probe: async (file) => (file.name.endsWith('.wav') ? audio : video),
    thumbnail: async () => new Blob(['jpg']),
    ...overrides,
  };
}

const settle = () => vi.waitFor(() => expect(isBusy(useImportStore.getState().items)).toBe(false));

afterEach(() => useImportStore.getState().reset());

describe('processMediaFile', () => {
  it('turns a failed thumbnail into a warning, not an error', async () => {
    const result = await processMediaFile(mediaFile('a.mp4'), 'video', deps({ thumbnail: () => Promise.reject(new Error('no decoder')) }), new AbortController().signal);
    expect(result.thumbnail).toBeNull();
    expect(result.warning).toMatch(/cannot be previewed/);
  });

  it('propagates cancellation from any stage', async () => {
    const controller = new AbortController();
    const probe = async () => {
      controller.abort();
      return video;
    };
    await expect(processMediaFile(mediaFile('a.mp4'), 'video', deps({ probe }), controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('rejects audio-only files offered as clips', async () => {
    await expect(processMediaFile(mediaFile('song.wav'), 'video', deps(), new AbortController().signal)).rejects.toThrow(/no video track/);
  });
});

describe('import store', () => {
  it('processes files and exposes them as ready media', async () => {
    configureImportDeps(deps());
    useImportStore.getState().add([mediaFile('a.mp4'), mediaFile('b.mp4'), mediaFile('c.mp4')], 'video');
    await settle();
    const ready = readyMedia(useImportStore.getState().items);
    expect(ready.map((m) => m.file.name)).toEqual(['a.mp4', 'b.mp4', 'c.mp4']);
    expect(ready.every((m) => m.thumbnail !== null)).toBe(true);
  });

  it('never runs more than two probes at once', async () => {
    let active = 0;
    let peak = 0;
    configureImportDeps(deps({
      probe: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return video;
      },
    }));
    useImportStore.getState().add(Array.from({ length: 6 }, (_, i) => mediaFile(`${i}.mp4`)), 'video');
    await settle();
    expect(peak).toBe(2);
  });

  it('keeps only the newest music file', async () => {
    configureImportDeps(deps());
    useImportStore.getState().add([mediaFile('one.wav')], 'audio');
    useImportStore.getState().add([mediaFile('two.wav'), mediaFile('three.wav')], 'audio');
    await settle();
    expect(useImportStore.getState().items.map((i) => i.file.name)).toEqual(['two.wav']);
  });

  it('enforces the per-project clip limit', async () => {
    configureImportDeps(deps({ limits: { ...DEFAULT_MEDIA_LIMITS, maxVideosPerProject: 2 } }));
    useImportStore.getState().add([mediaFile('a.mp4'), mediaFile('b.mp4'), mediaFile('c.mp4')], 'video');
    await settle();
    const items = useImportStore.getState().items;
    expect(items.filter((i) => i.status === 'ready')).toHaveLength(2);
    expect(items[2]).toMatchObject({ status: 'error', error: expect.stringMatching(/up to 2 clips/) });
    useImportStore.getState().retry(items[2]!.id);
    expect(useImportStore.getState().items[2]!.status).toBe('error');
  });

  it('aborts in-flight work when an item is removed', async () => {
    let seen: AbortSignal | null = null;
    configureImportDeps(deps({
      probe: (_file, signal) => {
        seen = signal;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new AppError('cancelled', 'x'))));
      },
    }));
    useImportStore.getState().add([mediaFile('slow.mp4')], 'video');
    await vi.waitFor(() => expect(seen).not.toBeNull());
    useImportStore.getState().remove(useImportStore.getState().items[0]!.id);
    expect(seen!.aborted).toBe(true);
    expect(useImportStore.getState().items).toEqual([]);
  });

  it('reports errors and allows retry', async () => {
    let fail = true;
    configureImportDeps(deps({ probe: async () => { if (fail) throw new AppError('corrupt-media', 'Broken file.'); return video; } }));
    useImportStore.getState().add([mediaFile('x.mp4')], 'video');
    await settle();
    expect(useImportStore.getState().items[0]).toMatchObject({ status: 'error', error: 'Broken file.' });
    fail = false;
    useImportStore.getState().retry(useImportStore.getState().items[0]!.id);
    await settle();
    expect(useImportStore.getState().items[0]!.status).toBe('ready');
  });
});

describe('createProjectWithMedia', () => {
  const ready = (name: string): ReadyMedia => ({ file: mediaFile(name), role: 'video', metadata: video, mimeType: 'video/mp4', thumbnail: null, warning: null });

  it('keeps the project when storage fills up, and lists every file not saved', async () => {
    const added: string[] = [];
    const repo = {
      createProject: vi.fn(async () => ({ id: 'p1' }) as never),
      addMedia: vi.fn(async ({ file }: { file: File }) => {
        if (file.name === 'b.mp4') throw new AppError('storage-quota', 'Full.');
        added.push(file.name);
        return {} as never;
      }),
    };
    const result = await createProjectWithMedia(repo, 'P', DEFAULT_PROJECT_SETTINGS, [ready('a.mp4'), ready('b.mp4'), ready('c.mp4')]);
    expect(result.projectId).toBe('p1');
    expect(added).toEqual(['a.mp4']);
    expect(result.failures.map((f) => f.name)).toEqual(['b.mp4', 'c.mp4']);
    expect(repo.addMedia).toHaveBeenCalledTimes(2);
  });
});
