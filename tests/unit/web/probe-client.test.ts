import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaMetadata } from '@reelai/shared-types';

const audio: MediaMetadata = { kind: 'audio', container: 'wav', durationSec: 1, codec: null, sampleRate: 44_100, channels: 2, bitrate: null };
vi.mock('@reelai/video-engine', () => ({ probeMedia: vi.fn(async () => audio) }));

class BrokenWorker extends EventTarget {
  static created = 0;
  constructor() {
    super();
    BrokenWorker.created += 1;
    // The script fails to load: an error arrives before any message.
    setTimeout(() => this.dispatchEvent(new Event('error')), 0);
  }
  postMessage() {}
  terminate() {}
}

afterEach(() => vi.unstubAllGlobals());

describe('ProbeClient', () => {
  it('falls back to the main thread when worker scripts cannot load', async () => {
    vi.stubGlobal('Worker', BrokenWorker);
    const { ProbeClient } = await import('@/lib/probe-client');
    const client = new ProbeClient(2);
    await expect(client.probe(new Blob(['a']))).resolves.toEqual(audio);
    // Later jobs go straight to the main thread, without new workers.
    const before = BrokenWorker.created;
    await expect(client.probe(new Blob(['b']))).resolves.toEqual(audio);
    expect(BrokenWorker.created).toBe(before);
  });
});
