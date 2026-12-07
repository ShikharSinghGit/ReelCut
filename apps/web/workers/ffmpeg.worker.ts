/// <reference lib="webworker" />

/**
 * Hosts the FFmpeg.wasm core (single-threaded, so no cross-origin isolation
 * is needed). The page drives it with a small file-system and exec protocol;
 * the command lines come from @reelai/export-engine.
 */

declare const self: DedicatedWorkerGlobalScope;

interface Core {
  FS: {
    writeFile(name: string, data: Uint8Array | string): void;
    readFile(name: string): Uint8Array;
    unlink(name: string): void;
  };
  exec(...args: string[]): number;
  reset(): void;
  setLogger(logger: (entry: { type: string; message: string }) => void): void;
  setProgress(handler: (p: { progress: number; time: number }) => void): void;
}

export type FfmpegRequest =
  | { id: number; op: 'load'; base: string }
  | { id: number; op: 'write'; name: string; data: Uint8Array | string }
  | { id: number; op: 'exec'; args: string[] }
  | { id: number; op: 'read'; name: string }
  | { id: number; op: 'delete'; names: string[] };

export type FfmpegReply = { id: number; ok: true; data?: Uint8Array; code?: number; log?: string[] } | { id: number; ok: false; message: string };

let core: Core | null = null;
const log: string[] = [];

async function load(base: string): Promise<void> {
  if (core) return;
  const url = `${base}/ffmpeg-core.js`;
  const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as { default: (opts: object) => Promise<Core> };
  core = await mod.default({ locateFile: (file: string) => `${base}/${file}` });
  core.setLogger(({ message }) => {
    log.push(message);
    if (log.length > 80) log.shift();
  });
}

self.onmessage = async (event: MessageEvent<FfmpegRequest>) => {
  const req = event.data;
  const reply = (r: FfmpegReply, transfer: Transferable[] = []) => self.postMessage(r, transfer);
  try {
    if (req.op === 'load') {
      await load(req.base);
      return reply({ id: req.id, ok: true });
    }
    if (!core) throw new Error('FFmpeg is not loaded.');
    switch (req.op) {
      case 'write':
        core.FS.writeFile(req.name, req.data);
        return reply({ id: req.id, ok: true });
      case 'exec': {
        log.length = 0;
        const code = core.exec(...req.args);
        core.reset();
        return reply({ id: req.id, ok: true, code, log: [...log] });
      }
      case 'read': {
        const data = core.FS.readFile(req.name);
        return reply({ id: req.id, ok: true, data }, [data.buffer]);
      }
      case 'delete':
        for (const name of req.names) {
          try {
            core.FS.unlink(name);
          } catch {
            // Already gone.
          }
        }
        return reply({ id: req.id, ok: true });
    }
  } catch (error) {
    reply({ id: req.id, ok: false, message: error instanceof Error ? error.message : String(error) });
  }
};
