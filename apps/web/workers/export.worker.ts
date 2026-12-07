/// <reference lib="webworker" />
import { renderWithWebCodecs } from '@reelai/export-engine';
import { toAppError } from '@reelai/shared-types';
import { probeMedia } from '@reelai/video-engine';
import { encodeStage, type ExportRequest, type ExportResult } from '@/lib/export/protocol';
import { progressReporter, type WorkerReply } from '@/lib/worker-job';

declare const self: DedicatedWorkerGlobalScope;

/** Streams writes from mediabunny into an OPFS file, so long exports never sit in memory. */
async function opfsWritable(name: string): Promise<{ writable: FileSystemWritableFileStream; file: () => Promise<File> }> {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('export-tmp', { create: true });
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  return { writable, file: () => handle.getFile() };
}

self.onmessage = async (event: MessageEvent<ExportRequest>) => {
  const post = (reply: WorkerReply<ExportResult>) => self.postMessage(reply);
  const report = progressReporter(post);
  const req = event.data;
  try {
    let sink: Awaited<ReturnType<typeof opfsWritable>> | null = null;
    if (req.opfsName) {
      try {
        sink = await opfsWritable(req.opfsName);
      } catch {
        sink = null;
      }
    }
    const result = await renderWithWebCodecs({
      timeline: req.timeline,
      settings: req.settings,
      width: req.width,
      height: req.height,
      media: new Map(req.media.map((m) => [m.id, { blob: m.blob, name: m.name, durationSec: m.durationSec }])),
      writable: sink?.writable as unknown as WritableStream | undefined,
      onProgress: (p) => report({ fraction: p.fraction, stage: encodeStage(p.phase, p.framesDone, p.framesTotal) }),
    });
    if (sink) await sink.writable.close().catch(() => undefined);
    const file = sink ? await sink.file() : new Blob([result.buffer!], { type: result.mimeType });
    let probed = null;
    try {
      probed = await probeMedia(file);
    } catch {
      probed = null;
    }
    post({ type: 'result', result: { file, mimeType: result.mimeType, durationSec: result.durationSec, frames: result.frames, hasAudio: result.hasAudio, warnings: result.warnings, probed } });
  } catch (error) {
    const e = toAppError(error);
    post({ type: 'error', code: e.code, message: e.message });
  }
};
