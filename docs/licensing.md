# Licensing

ReelAI Studio's own code is MIT-licensed. Every dependency is free and open source. No paid service, SDK or API is used.

## Runtime dependencies shipped to the browser

| Package | License | Notes |
| --- | --- | --- |
| next, react, react-dom | MIT | |
| zustand, @tanstack/react-query, motion | MIT | |
| radix-ui (primitives) | MIT | |
| class-variance-authority | Apache-2.0 | |
| clsx, tailwind-merge, tailwindcss | MIT | |
| lucide-react | ISC | |
| idb | ISC | |
| zod | MIT | |
| **mediabunny** | **MPL-2.0** | File-level copyleft. Using it unmodified places no obligation on our code. If its source files are modified, those files must be published under MPL-2.0. |
| geist (fonts) | SIL OFL 1.1 | Bundled locally, so no font CDN request. The OFL allows bundling; fonts may not be sold on their own. |
| meyda | MIT | Audio feature extraction (Phase 2). Its FFT and DCT dependencies (fftjs, dct) are MIT. Its CLI-only dependencies are not bundled for the browser. |

Regenerate the full list with `pnpm licenses list --prod`. Phase 4 added no third-party dependencies; Phase 5 added only @ffmpeg/core (above). The inventory after Phase 2 (Dec 2026): 165 MIT, 9 Apache-2.0, 8 ISC, 1 BSD-3-Clause, 1 0BSD, 1 MPL-2.0, 1 OFL, 1 CC-BY-4.0 (caniuse-lite, build data only), 1 LGPL-3.0 (see below).

## Server and build only (not shipped to users)

| Package | License | Notes |
| --- | --- | --- |
| sharp and @img/sharp-libvips-* | Apache-2.0 / **LGPL-3.0-or-later** | Pulled in by Next.js for server-side image optimisation. Dynamically linked, never sent to browsers. The app does not use `next/image` with remote images. |
| typescript, eslint, vitest, playwright | Apache-2.0 / MIT | Development only |

## FFmpeg.wasm (added in Phase 5)

| Package | License | Notes |
| --- | --- | --- |
| **@ffmpeg/core** 0.12.10 (single-threaded) | **GPL-2.0-or-later** (built with libx264) | Used only by the compatibility export engine. It is not bundled into our JavaScript: `apps/web/scripts/copy-ffmpeg-core.mjs` copies `ffmpeg-core.js` and `ffmpeg-core.wasm` into `public/ffmpeg/` at build time (not committed), and a worker loads them from the app's own origin. Distributing that binary is GPL distribution: ship the GPL text with deployments and point to the corresponding FFmpeg and ffmpeg.wasm source (github.com/ffmpegwasm/ffmpeg.wasm, tag v0.12.10). A closed-source fork would need an LGPL build without x264, which means no H.264 in the compatibility engine. |

The `@ffmpeg/ffmpeg` wrapper is not used; the app drives the core directly from its own worker.

## On-device AI (added in Phase 6)

| Package or asset | License | Notes |
| --- | --- | --- |
| @huggingface/transformers 4.3 (Transformers.js) | Apache-2.0 | Runs the models in a worker. |
| onnxruntime-web (its dependency) | MIT | The WebAssembly runtime (`ort-wasm-simd-threaded.asyncify.*`) is copied into `public/ort/` at build time and served by the app, not from jsDelivr. |
| Whisper Tiny (English) and Whisper Base, timestamped ONNX exports (`onnx-community/whisper-*_timestamped`) | Apache-2.0 per the model cards; weights by OpenAI | Downloaded from Hugging Face only after the user agrees in a dialog that shows size, licence and source. |
| YOLOS Tiny (`Xenova/yolos-tiny`, from `hustvl/yolos-tiny`) | Apache-2.0 | Same consent flow. COCO classes; not a face detector. |
| Geist Sans, Mono, Serif and Pixel variable fonts | SIL OFL 1.1 | Copied to `public/fonts/` and loaded with `FontFace`, so text renders identically in the preview and in export workers. |
| Stickers | Original | Vector artwork drawn in code (`packages/render-engine/src/stickers.ts`); no image files. |

Model licences were checked on their Hugging Face cards in December 2026. Before adding a model, check its card: some are CC-BY-NC or research-only, and those must not be offered.

whisper.cpp was considered and not used: Transformers.js was chosen on 2026-12-06 (simpler integration, consent-gated downloads).

## Content policy

- Filter presets, effects, transitions and their shaders were written for this project as combinations of shared grading primitives. No third-party LUTs, presets or shader packs are bundled, and no preset is named after a commercial film stock or product.
- No Adobe, CapCut or other proprietary LUTs, presets, templates, stickers, fonts or music are bundled or imitated by file. Filters are built from parameterised primitives (curves, HSL, matrices, noise, convolution) with original parameter values.
- Templates are original settings presets drawn with CSS gradients, not copied artwork.
- Users supply their own music. The UI reminds them to use tracks they have rights to. No music is bundled.
- Any future bundled asset (LUT, sticker, sound effect) must be CC0 or original, and its source and license must be recorded in `docs/assets.md` before merge.

## Privacy

- Media is processed and stored on the device only. The CSP's `connect-src 'self'` blocks requests to third parties.
- On-device AI models are downloaded only after the user agrees, per model, in a dialog showing size, licence and source. Hugging Face sees the request (IP address, model name), as with any download; no media, audio or transcript is ever sent. Models can be deleted from Studio Home.
- `connect-src` allows `'self'` plus `huggingface.co`, `*.huggingface.co` and `*.hf.co` (its download CDN), for model files only. The app has no code that sends user data to those hosts.
