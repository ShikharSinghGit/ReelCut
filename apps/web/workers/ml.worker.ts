/// <reference lib="webworker" />
import { env, pipeline, RawImage } from '@huggingface/transformers';
import { dropRepeats, mergeWindows, modelInfo, windows, wordsFromChunks, type AsrChunk, type Detection, type FrameDetections, type Word } from '@reelai/ml-engine';

/**
 * Runs on-device models with Transformers.js (ONNX Runtime Web, WebAssembly).
 * The runtime's wasm is served by the app (public/ort), never a CDN. Model
 * files come from Hugging Face, are cached by the browser, and are only
 * requested after the page has the user's consent. No media or audio is sent
 * anywhere: inference happens here.
 */

declare const self: DedicatedWorkerGlobalScope;

env.allowLocalModels = false;
env.useBrowserCache = true;
// The runtime is served from this origin, so the HTTP cache covers it. Its
// wasm cache would re-import the runtime from a blob: URL, which the CSP
// (rightly) does not allow for scripts.
env.useWasmCache = false;
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number } };
if (onnx.wasm) {
  onnx.wasm.wasmPaths = { mjs: '/ort/ort-wasm-simd-threaded.asyncify.mjs', wasm: '/ort/ort-wasm-simd-threaded.asyncify.wasm' };
  // Threads need cross-origin isolation, which the app does not enable.
  onnx.wasm.numThreads = 1;
}

export type MlRequest =
  | { id: number; op: 'load'; modelId: string }
  | { id: number; op: 'transcribe'; modelId: string; audio: Float32Array; language: string | null }
  | { id: number; op: 'detect'; modelId: string; frames: { time: number; bitmap: ImageBitmap }[] };

export type MlReply =
  | { id: number; type: 'progress'; stage: 'download' | 'work'; fraction: number; detail: string }
  | { id: number; type: 'result'; words?: Word[]; frames?: FrameDetections[] }
  | { id: number; type: 'error'; message: string };

type Pipe = (input: unknown, options?: Record<string, unknown>) => Promise<unknown>;
const pipes = new Map<string, Promise<Pipe>>();

function load(modelId: string, onProgress: (fraction: number, detail: string) => void): Promise<Pipe> {
  let p = pipes.get(modelId);
  if (!p) {
    const info = modelInfo(modelId);
    const files = new Map<string, { loaded: number; total: number }>();
    p = pipeline(info.task === 'speech' ? 'automatic-speech-recognition' : 'object-detection', info.repo, {
      dtype: info.dtype as never,
      device: 'wasm',
      progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status !== 'progress' || !e.file) return;
        files.set(e.file, { loaded: e.loaded ?? 0, total: e.total ?? 0 });
        let loaded = 0;
        let total = 0;
        for (const f of files.values()) {
          loaded += f.loaded;
          total += f.total;
        }
        onProgress(total ? loaded / total : 0, `${(loaded / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`);
      },
    }) as unknown as Promise<Pipe>;
    p.catch(() => pipes.delete(modelId));
    pipes.set(modelId, p);
  }
  return p;
}

const SAMPLE_RATE = 16_000;

async function transcribe(pipe: Pipe, audio: Float32Array, language: string | null, multilingual: boolean, progress: (f: number) => void): Promise<Word[]> {
  const duration = audio.length / SAMPLE_RATE;
  const plan = windows(duration);
  const parts: { start: number; end: number; words: Word[] }[] = [];
  for (const [i, w] of plan.entries()) {
    const slice = audio.subarray(Math.floor(w.start * SAMPLE_RATE), Math.ceil(w.end * SAMPLE_RATE));
    const out = (await pipe(slice, {
      return_timestamps: 'word',
      ...(multilingual ? { task: 'transcribe', ...(language ? { language } : {}) } : {}),
    })) as { chunks?: AsrChunk[] };
    parts.push({ ...w, words: wordsFromChunks(out.chunks ?? [], w.start) });
    progress((i + 1) / plan.length);
  }
  return dropRepeats(mergeWindows(parts));
}

async function detect(pipe: Pipe, frames: { time: number; bitmap: ImageBitmap }[], progress: (f: number) => void): Promise<FrameDetections[]> {
  const out: FrameDetections[] = [];
  for (const [i, f] of frames.entries()) {
    const canvas = new OffscreenCanvas(f.bitmap.width, f.bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(f.bitmap, 0, 0);
    f.bitmap.close();
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const image = new RawImage(data, width, height, 4);
    const found = (await pipe(image, { threshold: 0.5, percentage: true })) as Detection[];
    out.push({ time: f.time, detections: found.map((d) => ({ label: d.label, score: d.score, box: d.box })) });
    progress((i + 1) / frames.length);
  }
  return out;
}

self.onmessage = async (event: MessageEvent<MlRequest>) => {
  const req = event.data;
  const post = (r: MlReply) => self.postMessage(r);
  try {
    const pipe = await load(req.modelId, (fraction, detail) => post({ id: req.id, type: 'progress', stage: 'download', fraction, detail }));
    if (req.op === 'load') return post({ id: req.id, type: 'result' });
    const work = (fraction: number) => post({ id: req.id, type: 'progress', stage: 'work', fraction, detail: '' });
    if (req.op === 'transcribe') return post({ id: req.id, type: 'result', words: await transcribe(pipe, req.audio, req.language, modelInfo(req.modelId).multilingual, work) });
    return post({ id: req.id, type: 'result', frames: await detect(pipe, req.frames, work) });
  } catch (error) {
    post({ id: req.id, type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
