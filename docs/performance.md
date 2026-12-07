# Performance

Browser video editing is bounded by the device. ReelAI Studio does not claim to be lag-free on every machine. It keeps the UI responsive by moving work off the main thread, doing less work, and degrading quality before it degrades interactivity.

## What Phase 1 does

| Technique | Where |
| --- | --- |
| Probing in a worker pool sized `min(3, cores − 1)`, with a queue and per-job cancellation | `lib/probe-client.ts`, `workers/media-probe.worker.ts` |
| Header-only probing (about 120 packets) instead of decoding | `video-engine/src/probe.ts` |
| Checks ordered cheapest first: 64-byte magic sniff, then size, before any parsing | `video-engine/src/validate.ts` |
| At most 2 files processed at once in the import queue, so memory stays bounded with 50 clips | `stores/import-store.ts` |
| Streaming writes to OPFS (`pipeTo`); large files never fully in memory | `storage-engine/src/blob-store.ts` |
| One 480 px JPEG thumbnail per clip, cached in IndexedDB and in the TanStack Query cache | `video-engine/src/thumbnail.ts`, `hooks/queries.ts` |
| Reference-counted object URLs shared by every component showing the same Blob | `hooks/use-object-url.ts` |
| Zustand selectors that read single fields, so a progress update re-renders only its own row | `features/project-wizard/*` |
| `File` handles passed to workers by reference, not copied | `ProbeClient.pump` |
| Worker crash detection with automatic main-thread fallback | `ProbeClient.onWorkerCrash` |

Verified by the e2e suite: probing creates a worker, bytes land in OPFS, and deleting a project removes them.

## What Phase 2 adds

| Technique | Where |
| --- | --- |
| One fresh worker per analysis job, terminated at the end: memory is freed immediately and cancel is instant | `lib/worker-job.ts` |
| At most one audio and one video analysis at a time | `stores/analysis-store.ts` |
| Streaming decode + resample to 22.05 kHz mono: a 20-minute song never exists in memory at full rate | `audio-engine/src/decode.ts`, `resample.ts` |
| Resampler kernel precomputed into a table (no trig in the inner loop): 3 minutes of 48 kHz audio in about 0.45 s | `resample.ts` |
| Feature curves transferred zero-copy from the worker | `analysisTransferables` |
| Frame sampling (≤4 fps, ≤600 frames) decoded straight to 160 px canvases. Only the previous frame is kept in memory | `video-engine/src/analyze-video.ts`, `frame-analyzer.ts` |
| Progress messages throttled to about 10 per second | `progressReporter` |
| Waveform drawn once per resize. The playhead and clock move through refs in a rAF loop that runs only while playing, so playback causes no React renders | `features/analysis/waveform-view.tsx` |
| Analyses persisted and versioned, so they are never recomputed unless the algorithm changes | `ProjectRepository.get/putAudioAnalysis` |

## Plan for later phases

Done in Phase 4: playback state outside React, and debounced autosave (0.6 s, with snapshots only on explicit save). See [What Phase 4 adds](#what-phase-4-adds). Still planned:

- **Proxies.** Preview decodes a low-resolution proxy (540p or 720p, chosen by device class). The original is used only for export.
- **Adaptive preview quality.** Frame time is measured. When it exceeds the budget, preview resolution and effect quality drop first (for example, blur kernels shrink). The playback clock is never slowed.
- **Timeline virtualisation.** Clips are DOM elements today, which is fine for hundreds of clips. Very long timelines at high zoom would draw only the visible range.
- **Memory monitoring.** `performance.measureUserAgentSpecificMemory` (when isolated) or `performance.memory` (Chromium) feed the adaptive limits. Decoders and `VideoFrame`s are closed immediately after use.

## Cross-origin isolation (COOP/COEP)

Multithreaded FFmpeg.wasm needs `SharedArrayBuffer`, which needs:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp   # or: credentialless
```

**This is not enabled yet**, deliberately. Before turning it on:

- Every cross-origin subresource (fonts, images, scripts) must send `Cross-Origin-Resource-Policy` or CORS headers, or it will be blocked. Today the app loads nothing cross-origin; fonts are bundled locally.
- `same-origin` COOP breaks `window.opener` links to and from other origins, such as OAuth popups.
- Some hosts (for example GitHub Pages) cannot set custom headers. Deploy on a host that can, such as Vercel, Netlify, Cloudflare Pages or nginx.
- Plan: enable the headers only on the editor and export routes in `next.config.ts`, and check `crossOriginIsolated` at runtime, loading the single-threaded core when false.

## Honest limits

- FFmpeg.wasm encodes in software. Expect roughly 0.2–1× realtime at 1080p on a modern laptop, and 4K export to fail on most devices without WebCodecs. The capability layer hides 4K unless a hardware H.264 encoder reports support.
- Inputs are capped at 2 GB per clip, 30 minutes and 50 clips (`DEFAULT_MEDIA_LIMITS`) to stay inside browser memory limits.
- Mobile browsers may kill background tabs mid-render. Long jobs will checkpoint progress where the format allows.

## What Phase 3 adds

| Technique | Where |
| --- | --- |
| Planner in a worker, so even very large projects never block the UI | `workers/planner.worker.ts` |
| Exact pruning: variety penalties are capped, so candidates that cannot win are dropped before penalties are computed | `ai-engine/src/planner.ts` |
| Window features cached by clip, start and length (slot lengths are beat-quantised, so they repeat) | `PlanCaches` |
| Used footage indexed per clip, and placements indexed per scene | `PlanCaches.usedByMedia`, `placedByScene` |
| Playback position shared through `PlaybackClock` listeners that move DOM nodes, with no React state per frame | `lib/playback-clock.ts` |
| Shot thumbnails from one hidden `<video>` per clip, seeked in sequence, cached and released after 15 s idle | `lib/frame-grabber.ts` |

Measured (Node, laptop): a 50-clip project with about 100 minutes of footage plans in 0.2 s (cinematic, 39 shots) to 1.0 s (action, 125 shots). Typical projects (under 10 clips) plan in a few milliseconds.

## What Phase 4 adds

| Technique | Where |
| --- | --- |
| Compositor drawing buffer sized to the preview's on-screen pixels (times device pixel ratio), capped at the output resolution, so a 4K project previews at screen size | `TimelinePlayer.setViewport` |
| One shader pass per layer, plus one blend pass. Transitions add one mix pass. A typical reel (one track, no transition) is two passes per frame | `render-engine/src/webgl.ts` |
| Three media elements per track (current, outgoing, next preloaded), reused across clips. A clip of the same media reuses the element without reloading | `lib/editor/player.ts` |
| Music is the master clock and is never re-seeked; video drift above 0.25 s is corrected | `TimelinePlayer.masterTime` |
| Paused seeks render only when every needed frame has decoded, and newer seeks replace older ones | `TimelinePlayer.ready`, `requestRender` |
| Edits are pure and share unchanged tracks and clips, so 200 undo steps cost little memory | `timeline-engine` |
| Slider drags merge into one undo step and one autosave | `History.push` with a key, `Autosaver` |
| The inspector reads the playhead through a 120 ms throttle; the timeline playhead and time readout move through DOM refs | `hooks/use-playhead.ts`, `PlaybackClock` |
| Filter swatches graded on the CPU from one 96×64 frame (about 6,000 pixels × 106 presets), not by 106 GPU renders | `features/editor/library-panel.tsx` |

Honest limits: frames are as exact as the browser's media seeking, so the preview can be a frame off on some codecs. Heavy timelines can drop preview frames, because there are no proxies yet. The Phase 5 export renders frame by frame from decoded frames, so it is not affected.

## What Phase 5 adds

| Technique | Where |
| --- | --- |
| Each clip decoded once, sequentially, at precomputed timestamps; generators are closed after a clip's last frame, so only clips on screen hold decoders | `export-engine/src/frame-plan.ts`, `webcodecs.ts` |
| Rendering, encoding and muxing in a worker on an OffscreenCanvas; the page stays responsive | `workers/export.worker.ts` |
| Output streamed into OPFS, not held in memory | `StreamTarget` → OPFS `export-tmp/` |
| Audio mixed before video and interleaved per frame, so the muxer never buffers the whole video | `renderWithWebCodecs` |
| FFmpeg.wasm encodes 2-second segments and deletes their frames, bounding the wasm heap | `lib/export/ffmpeg-export.ts`, `SEGMENT_SEC` |
| Terminating the worker on cancel frees decoders, encoders and the whole wasm heap at once | `runWorkerJob`, `FfmpegClient.terminate` |

Measured in the test environment (Chromium on a laptop, 6 s 9:16 edit): WebCodecs exports finish in a few seconds, and FFmpeg.wasm at 1080p ran at about 0.5× real time. Real speed depends on the device's encoder and on the source footage.

Turbopack scope hoisting is turned off (`experimental.turbopackScopeHoisting: false` in `next.config.ts`). With it on, Turbopack merged mediabunny into a module group that ran twice inside workers, and mediabunny warns that it "was loaded twice" and may misbehave. Turning it off costs a slightly larger bundle.

## What Phase 6 adds

| Technique | Where |
| --- | --- |
| Inference in one worker per editor session; models stay loaded between runs and are freed when the editor closes | `lib/ml/client.ts` |
| ONNX Runtime from the app's origin, single-threaded (no cross-origin isolation); models cached by the browser after the first download | `workers/ml.worker.ts` |
| Speech mixed straight to 16 kHz mono (Web Audio decodes at that rate), transcribed in 30 s windows with 5 s overlap, so long audio never forms one huge tensor | `lib/ml/captions.ts`, `windows` |
| Detection on 320-pixel frames, 2 per second, at most 120 per clip; frames transferred to the worker as ImageBitmaps | `lib/ml/reframe.ts` |
| Caption textures redrawn only when the visible text changes (word, animation step, style) | `WebGLCompositor.textTexture` |

Measured in the test environment (Chromium, laptop, WebAssembly): Whisper Tiny captioned a 5-second clip in a few seconds once downloaded. YOLOS Tiny took several seconds per clip at 12 frames. Both are much slower on low-end phones. WebGPU would speed them up, but it is not used yet.
