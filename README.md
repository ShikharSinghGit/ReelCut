# ReelAI Studio

A local-first, open-source, AI-assisted video and reels editor that runs in the browser. Import raw clips and a song, and ReelAI Studio analyses the music and footage, drafts a beat-synced edit you can review decision by decision, and lets you finish it in a multi-track editor and export it as a verified MP4. No paid APIs, and nothing leaves your device.

**Status:** all six phases are complete.

- **Phase 1:** project setup, design system, dashboard, new-project wizard, media upload and validation, metadata extraction, and local persistence.
- **Phase 2:** music analysis (tempo, beats, bass drops, sections, waveform player) and clip analysis (scene cuts, subject and camera motion, sharpness, brightness). It runs in background workers, with fallbacks for browsers without WebCodecs.
- **Phase 3:** a deterministic AI planner that generates a beat-synced reel with effects and explains every choice. You can accept, reject, replace or regenerate shots, change the style, and preview the result.
- **Phase 4:** the editor.
  - Multi-track timeline with snapping to beats.
  - Split, trim, move, reorder, duplicate and speed changes.
  - Keyframed position, scale, rotation, opacity and volume.
  - 106 filter presets and manual colour adjustments, per clip or for the whole video.
  - 12 effects and 12 transitions.
  - Blend modes.
  - Undo and redo, and autosave.
  - A preview rendered with WebGL2, falling back to Canvas2D.

  AI operations keep your hand edits.

- **Phase 5:** Export Studio. Only the formats, resolutions and encoders this browser can produce are offered (H.264/HEVC MP4, VP9/AV1 WebM). It renders with WebCodecs in a worker, or with self-hosted FFmpeg.wasm where no encoder exists, shows progress with speed and time left, cancels and retries, then reads the file back and plays it to verify it.

- **Phase 6:** on-device AI. Captions from speech with Whisper (word-timed, seven animated templates, editable), auto reframe that follows the subject into vertical crops (YOLOS detector, or a basic motion mode with no download), and looks that apply a filter, caption style and transitions in one step. Models download only after you agree, and run in your browser. See [docs/development-guide.md](docs/development-guide.md#roadmap-and-status).

## Quick start

```bash
pnpm install
pnpm dev            # http://localhost:3000
pnpm check          # lint + typecheck + unit tests
pnpm test:e2e       # Playwright (run `pnpm exec playwright install chromium` once first)
```

## Documentation

- [Architecture](docs/architecture.md): packages, data flow, storage, security, approved architecture decisions
- [Editing engine](docs/editing-engine.md): timeline model, audio and video analysis, the deterministic planner, the editor and renderer
- [Performance](docs/performance.md): worker strategy, preview rendering, COOP/COEP deployment
- [Licensing](docs/licensing.md): dependency inventory, GPL and MPL notes, content policy
- [Development guide](docs/development-guide.md): setup, conventions, roadmap
