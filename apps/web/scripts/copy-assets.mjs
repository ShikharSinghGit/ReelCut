// Copies runtime assets from node_modules into public/, so the app serves
// everything from its own origin (no CDN). Runs before `next dev` and
// `next build`; the copies are not committed. Licences: docs/licensing.md.
//   public/ffmpeg  FFmpeg.wasm core (GPL-2.0-or-later), compatibility export engine
//   public/ort     ONNX Runtime Web (MIT), used by Transformers.js for on-device AI
//   public/fonts   Geist Sans, Mono, Serif and Pixel (SIL OFL 1.1), for text drawn on canvas
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pub = path.join(import.meta.dirname, '..', 'public');

// Packages export only their entry points, so resolve an entry and walk from there.
const ffmpeg = path.join(path.dirname(require.resolve('@ffmpeg/core')), '..', 'esm');
const transformers = path.dirname(require.resolve('@huggingface/transformers'));
const ortRequire = createRequire(path.join(transformers, 'package.json'));
const ort = path.dirname(ortRequire.resolve('onnxruntime-web'));
const geist = path.join(path.dirname(require.resolve('geist/font/sans')), 'fonts');

const jobs = [
  [ffmpeg, 'ffmpeg', ['ffmpeg-core.js', 'ffmpeg-core.wasm']],
  [ort, 'ort', ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']],
  [path.join(geist, 'geist-sans'), 'fonts', ['Geist-Variable.woff2']],
  [path.join(geist, 'geist-mono'), 'fonts', ['GeistMono-Variable.woff2']],
  [path.join(geist, 'geist-serif'), 'fonts', ['GeistSerifVF.woff2']],
  [path.join(geist, 'geist-pixel'), 'fonts', ['GeistPixelVF.woff2']],
];

for (const [from, dir, files] of jobs) {
  const to = path.join(pub, dir);
  await mkdir(to, { recursive: true });
  for (const file of files) {
    const src = path.join(from, file);
    const dest = path.join(to, file);
    const [a, b] = await Promise.all([stat(src), stat(dest).catch(() => null)]);
    if (b && b.size === a.size && b.mtimeMs >= a.mtimeMs) continue;
    await copyFile(src, dest);
  }
}
console.log('Runtime assets ready in public/ (ffmpeg, ort, fonts)');
