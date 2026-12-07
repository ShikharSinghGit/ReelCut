# Architecture

ReelAI Studio is a local-first video editor that runs in the browser. Media is read, analysed, stored and rendered on the user's device. There is no backend, no paid API and no upload.

## Principles

1. **Engines hold the logic, React holds the UI.** Every engine is a framework-free package with typed interfaces and its own tests. ESLint blocks React and Next imports inside `packages/`.
2. **Heavy work leaves the main thread.** Anything that can take more than about 50 ms runs in a Web Worker, reports progress, and accepts an `AbortSignal`.
3. **Non-destructive.** Source files are copied into browser storage once and never modified. Edits are a JSON timeline that references media by id.
4. **Detect, never assume.** WebCodecs, OPFS, cross-origin isolation, hardware encoders and memory are detected at runtime. The UI offers only what the device can do.
5. **Deterministic before generative.** The AI editor is a rule-based planner over measured signals (beats, energy, motion, sharpness). Optional ML models can improve it but are never required.

## Repository layout

```
apps/web                    Next.js 16 app (App Router, client-rendered editor)
  app/                      routes: / (dashboard), /projects/new, /projects/[projectId], /projects/[projectId]/edit, /projects/[projectId]/export
  components/ui, shell      design system primitives and app chrome
  features/                 dashboard, project-wizard, project-overview, analysis, ai-edit, editor, templates
  hooks/                    TanStack Query hooks, object URL lifecycle, hotkeys
  stores/                   Zustand stores (import queue, analysis queue, editor session, toasts)
  workers/                  Web Worker entry points
  lib/                      services, worker clients, import pipeline, editor player, autosave and session
packages/
  shared-types              domain model and engine contracts (no runtime deps)
  storage-engine            IndexedDB + OPFS persistence, versioning, import/export
  video-engine              sniffing, probing, validation, thumbnails, capabilities, frame analysis
  audio-engine              decode + resample, Meyda features, tempo, beats, events, sections
  ai-engine                 deterministic planner, review operations, effects rules, timeline builder and merge
  animation-engine          easing curves and keyframe evaluation, slicing and scaling
  effects-library           grade primitives (GLSL + CPU mirror), 106 filter presets, effects, transitions
  timeline-engine           pure timeline edits, undo history, snapping, repair of untrusted timelines
  render-engine             frame description, audible clips, WebGL2 and Canvas2D compositors
  export-engine             export settings and capability gating, frame plan, audio mixer, WebCodecs renderer, FFmpeg command lines, verification
  ml-engine                 model registry, transcript merging, caption grouping, subject tracking, reframe keyframes (pure; inference runs in workers/ml.worker.ts)
tests/
  unit/engines, unit/web    Vitest (node and jsdom projects)
  e2e                       Playwright against a production build
  fixtures                  generated fixtures (WAV synthesiser). No binary media in git
docs/
```

## Runtime view

```
┌──────────────────────── Main thread ───────────────────────────┐
│  React UI ── TanStack Query ── ProjectRepository (IndexedDB)   │
│     │              ▲                    │                      │
│     │ Zustand      │ invalidate         ▼                      │
│     ▼ import queue │              BlobStore ── OPFS / IDB      │
│  processMediaFile ─┘                                           │
│     │  precheck (64 bytes) → probe → limits → thumbnail        │
│     │                         │              (<video> element) │
└─────┼─────────────────────────┼────────────────────────────────┘
      │ postMessage(File)       ▼
┌─────┴───────── Worker pool (1–3) ──────────────────────────────┐
│  media-probe.worker → mediabunny demuxer (headers + packets)   │
└────────────────────────────────────────────────────────────────┘
```

Files cross into workers as `File` handles (structured clone of a reference), so the bytes are not copied. Probing reads the container header and a sample of about 120 packets, never whole files.

Analysis (Phase 2) uses one fresh worker per job (`lib/worker-job.ts`), terminated when the job ends, so decoder memory is released immediately and a cancel stops it mid-computation. The queue (`stores/analysis-store.ts`) runs at most one audio and one video job at a time. Results are stored in IndexedDB (`audioAnalyses`, `videoAnalyses`, schema v2), keyed by media id and invalidated by `analyzerVersion`. Fallbacks when WebCodecs is missing: Web Audio decoding on the main thread, with analysis still in the worker; `<video>`-element frame sampling for video. Both are covered by an e2e project that removes WebCodecs from the page and its workers.

The AI planner (Phase 3) runs in a worker too (`workers/planner.worker.ts`). `lib/ai-edit.ts` loads the latest project and analyses, runs one operation, and saves the result as a new project version labelled with the operation. Version history therefore doubles as undo for AI changes. Since Phase 4 the AI section's preview is the editor's renderer.

The editor (Phase 4) holds the timeline in a per-page Zustand store (`stores/editor-store.ts`). Every change is a pure function from `timeline-engine`, recorded in a `History` for undo and redo and autosaved through `EditorSession`, which saves against the revision it last saw. `TimelinePlayer` (`lib/editor/player.ts`, framework-free) drives a pool of hidden media elements per track. Each frame it asks `render-engine` what is visible and composites it with WebGL2, or Canvas2D where WebGL2 is unavailable. The preview, the timeline playhead, the inspector and the shot list share one `PlaybackClock`, which updates the DOM directly instead of React state.

```
 Inspector / Library / Timeline (React)
        │ apply(label, edit)              ▲ timeline
        ▼                                 │
 editor-store ── History ── timeline-engine (pure edits)
        │ schedule                        │
        ▼                                 ▼
 Autosaver ── EditorSession ── repo   TimelinePlayer ── render-engine.describeFrame
                                          │ media elements      │ layers
                                          ▼                     ▼
                                     <video>/<audio> ──► WebGL2 / Canvas2D compositor ──► <canvas>
```

## Domain model (`@reelai/shared-types`)

| Type | Purpose |
| --- | --- |
| `Project` | Settings, ordered video ids, music id, cover, `Timeline`, `aiEdit` (schema 2), `revision` for optimistic concurrency, `schemaVersion` for migrations |
| `AiEditState` / `EditDecision` | The planner's decisions (slot, source range, speed, score, reason, status, alternatives), rejected footage, seed, music window, warnings, and `manualEdits` (hand edits since the AI last built the timeline) |
| `PlannerInput` / `LockedShot` | Everything the planner reads. Locked shots are kept exactly, and the planner fills the gaps around them |
| `MediaAsset` | Immutable record of an imported file: kind, probed `MediaMetadata`, where its bytes are (`opfs` or `indexeddb`), thumbnail key |
| `Timeline` | Tracks (video, audio, text, overlay, effect) holding clips. Clips carry transforms, keyframes, effect instances (including filters and adjustments) and transitions. A track can be `magnetic` (packed, no gaps). Plain JSON, suitable for undo snapshots and worker transfer |
| `AudioAnalysis`, `VideoAnalysis` | Phase 2 outputs. They separate tempo (BPM), spectral energy bands and pitch (chroma) on purpose |
| `EditPlanner`, `AudioAnalyzer`, `VideoAnalyzer`, `Renderer`, `MediaProbe` | Engine contracts. Each takes `JobOptions` (`signal`, `onProgress`) |
| `DeviceCapabilities` | WebCodecs, OPFS, isolation, memory, per-resolution H.264 and HEVC encoder support |
| `AppError` | Errors with a stable `code` the UI maps to messages (`storage-quota`, `conflict`, `unsupported-format`, …) |

## Storage

- **IndexedDB** (`idb`) holds the stores `projects`, `media`, `thumbnails`, `snapshots`, `exports`, plus a `blobs` fallback. Schema upgrades are append-only steps in `openReelDb`.
- **OPFS** holds media bytes, written by streaming `blob.stream().pipeTo(writable)`, so large files never sit in memory. The store is chosen at runtime with a real probe write. Browsers that expose OPFS without main-thread `createWritable` fall back to IndexedDB blobs.
- **Optimistic concurrency.** `saveProject` refuses a save whose `revision` is stale and raises `conflict`, so two tabs cannot silently overwrite each other.
- **Versioning.** Saves can store a snapshot, keeping up to 20 per project. Restoring creates a new revision, so a restore can itself be undone. Snapshots version the edit (name, settings, timeline), not the media library.
- **Eviction recovery.** `validateMediaReferences` runs when a project opens. Missing bytes are listed, and `relinkMedia` accepts the original file, matched by size.
- **Project schema migrations.** `upgradeStoredProject` applies append-only steps (v1 → v2 adds `aiEdit`) on every read, so projects, snapshots and exported files from older versions keep working. Imports are then fully validated with Zod, and media ids inside the AI edit are remapped.
- **Portability.** Project files (`.reelai.json`) contain JSON only. Import validates them with Zod, migrates the schema, deep-checks every clip, keyframe and effect with `repairTimeline` (bad values replaced, prototype keys dropped, overlaps removed), rejects references to unknown media, and gives the project and every media reference (including inside timeline clips) fresh ids.

## Security

- Uploads are identified by magic bytes. The file name and MIME type are ignored. Size and duration limits apply before and after probing.
- User files are never executed or rendered as HTML. ESLint forbids `dangerouslySetInnerHTML`.
- The CSP allows only same-origin scripts, plus `blob:` for media, images and workers. `connect-src` allows `'self'` and Hugging Face's model hosts, which are used only for consented model downloads; the app has no route for sending media anywhere.
- Text from imported projects is drawn on canvas, never as HTML. Text colours are checked to be hex or rgb() values before use.
- Object URLs are reference-counted (`useObjectUrl`) and revoked after use.

## Architecture decisions

All four were approved on 2026-12-06.

| Decision | Approved | Alternative | Trade-off |
| --- | --- | --- | --- |
| Demux and probe library | **mediabunny** (MPL-2.0) | mp4box.js (BSD, MP4 only) plus a separate WebM parser | One library covers MP4, MOV, WebM, MKV, MP3, WAV, OGG, FLAC and ADTS, works in workers and Node, and provides WebCodecs frame sinks for Phase 2. MPL-2.0 is file-level copyleft: unmodified use is fine; edits to its own files must be shared. |
| Rendering path (Phase 5, built) | **Hybrid**: WebCodecs encode plus mediabunny mux when a hardware encoder exists; FFmpeg.wasm otherwise and for complex filter graphs | FFmpeg.wasm only, as the brief specifies | FFmpeg.wasm is a software encoder in a 32-bit heap: often 0.2–1× realtime at 1080p, and 4K usually runs out of memory. WebCodecs is many times faster where available. Both paths read the same timeline. |
| App hosting model | Next.js server (`next start`) or any Node host; all data is client-side | Static export (`output: 'export'`) | Static export needs query-string routes (`/project?id=`) instead of `/projects/[id]`. Easy to switch now. |
| Preview compositor (Phase 4) | WebGL2 shader chain on a canvas, with Canvas2D fallback | WebGPU first | WebGPU is not available everywhere. The filter and effect primitives are written once as GLSL and reused by the WebCodecs export path. |

## Browser compatibility risks

| Capability | Used for | Risk | Fallback |
| --- | --- | --- | --- |
| OPFS `createWritable` | Media storage | Missing or main-thread restricted in some Safari versions | IndexedDB blobs (tested) |
| WebCodecs | Frame-accurate decode and fast encode | Missing in older browsers; codec support varies | `<video>` element seeking for analysis; FFmpeg.wasm for export |
| `SharedArrayBuffer` | Multithreaded FFmpeg.wasm | Requires COOP and COEP headers (see performance.md) | Single-threaded FFmpeg core |
| `navigator.deviceMemory` | Adaptive limits | Chromium only | Conservative defaults |
| HEVC encode | H.265 export | Rare in browsers | Option hidden |
| WebGL2 | Preview compositor | Unavailable on some old or locked-down devices; context can be lost under memory pressure | Canvas2D compositor with simplified effects (tested); a lost context is restored and re-initialised |
| `MediaRecorder` VP8 | E2E fixtures only | n/a | n/a |
| Mobile browsers | Full timeline | Small screens, memory limits, background tab kills | Below 1024 px the editor stacks the preview over one panel at a time (timeline, library or inspector). Touch drag works through pointer events, but precise trimming on phones is limited |

## Export (Phase 5)

```
Export Studio ── detectEncoderSupport ── exportChoices (only what this browser can encode)
      │ runExport (lib/export/run-export.ts)
      ├─ WebCodecs engine ── export.worker ── renderWithWebCodecs
      │      mediabunny decode (per clip, sequential) → render-engine on OffscreenCanvas
      │      → CanvasSource (VideoEncoder) + mixed audio (AudioEncoder) → mediabunny mux → OPFS temp file
      └─ FFmpeg engine ── page: TimelinePlayer.renderAt (exact seek) → JPEG
             → ffmpeg.worker (self-hosted core): x264 in 2 s segments → concat + AAC → MP4
      ↓
 verify: probe (mediabunny) + play in a hidden <video> → checkOutput → ExportRecord (+ kept copy in the blob store)
```

Both engines draw frames with `render-engine`, so an export matches the preview. Audio for both is mixed by `export-engine`'s `mixAudio` from the same gain rules as the preview's `audibleAt`. Temporary render files live in OPFS under `export-tmp/` and are cleared when an export starts, when its copy is stored, and when the page is left.

## On-device AI (Phase 6)

```
Editor AI tab ── consent dialog (per model; size, licence, source) ── MlClient
   │                                                         │ postMessage (audio / ImageBitmaps)
   │                                                         ▼
   │                                   workers/ml.worker.ts: Transformers.js + ONNX Runtime (wasm from /ort)
   │                                     Whisper (word timestamps)   YOLOS-tiny (object detection)
   │                                                         │ words / detections
   ▼                                                         ▼
 captions: mixAudio @16 kHz → transcribe in 30 s windows → mergeWindows → groupCaptions → text clips on the Captions track
 reframe:  2 fps frames → detect → trackSubject → smoothPath → reframeKeyframes → transform keyframes
           (basic mode: the motion-based subject from the clip analysis, no model)
```

Models are cached in the browser's Cache Storage (`transformers-cache`) and loaded in one worker per editor session, which ends when the editor closes. Text clips are drawn by `render-engine/src/text.ts` with Canvas2D, both in the Canvas2D compositor and into a texture for WebGL2, so captions look the same in the preview and in both export engines.
