# Development guide

## Setup

Requirements: Node 20.11 or later (developed on Node 24) and pnpm 10.

```bash
corepack enable           # or: npm i -g pnpm@10, or prefix commands with `npx pnpm@10`
pnpm install
pnpm dev                  # http://localhost:3000
```

Use `localhost` or HTTPS: `crypto.randomUUID`, OPFS and WebCodecs need a secure context.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Next.js dev server (Turbopack) |
| `pnpm build` and `pnpm start` | Production build and server |
| `pnpm lint` | ESLint, zero warnings allowed |
| `pnpm typecheck` | `tsc` in every workspace package |
| `pnpm test` | Vitest: `engines` project (node) and `web` project (jsdom) |
| `pnpm test:e2e` | Playwright against a production build on port 3100. The AI tests download Whisper Tiny and YOLOS Tiny (about 52 MB) on their first run and keep them in `tests/.cache/` (not committed); the captions test needs `say` (macOS) or `espeak-ng` to synthesise speech and skips without them. The `chromium-no-webcodecs` project removes WebCodecs from the page and its workers, to test the fallbacks. Run `pnpm exec playwright install chromium` once first |
| `pnpm check` | lint, typecheck and unit tests |

## Conventions

- **Engines** (`packages/*`) export from `src/index.ts`, depend only on `@reelai/shared-types` and vetted libraries, and must not import React or Next (ESLint enforces this). Long operations take `JobOptions` and throw `AppError`.
- **UI** reads data through the hooks in `hooks/queries.ts` and changes it through mutations that invalidate those queries. Zustand is for client-only state that changes often, such as the import queue, toasts and the editor session. In the editor, every timeline change goes through `store.apply(label, edit)` with a pure edit from `timeline-engine`, so it is undoable and autosaved. Never mutate the timeline in a component.
- **Playback** never goes through React state. Subscribe to `PlaybackClock` and move DOM nodes, or use `usePlayhead` (throttled) where a panel must show values at the playhead.
- **Errors** shown to users come from `AppError.message`. Write them for the user: what happened, and what to do.
- **No fake controls.** Every button does something real. An unavailable option is disabled with a reason, or hidden.
- **Styling** uses the tokens in `app/globals.css` (`bg-panel`, `text-fg-muted`, `border-line`, `shadow-glow`, …). No raw hex values in components.
- **Accessibility.** Use Radix primitives for dialogs, radios and sliders. Every icon-only button has an `aria-label`. Check focus visibility and contrast in the `prefers-contrast: more` mode.
- **Tests.** Engine logic gets unit tests under `tests/unit/engines`. UI logic (stores, pipelines) and key components go under `tests/unit/web`. User journeys go under `tests/e2e`. Fixtures are generated (see `tests/fixtures/wav.ts` and `recordWebm`), never committed binaries.

## Adding an engine package

1. `packages/<name>/{package.json,tsconfig.json,src/index.ts}`. Copy `video-engine` as the template.
2. Implement the matching contract from `shared-types/src/engines.ts`.
3. Add the alias in `vitest.config.ts` and the name to `transpilePackages` in `apps/web/next.config.ts`.
4. Run the work in a worker in `apps/web/workers/`, with a client modelled on `lib/probe-client.ts`.

## Editor keyboard shortcuts

Space play or pause · S split at the playhead · Delete delete · ⌘/Ctrl+D duplicate · ⌘/Ctrl+Z undo · ⌘/Ctrl+Shift+Z redo · ←/→ one frame · Shift+←/→ one second · Alt+←/→ nudge the selected clip (reorders on the main track) · Home/End · +/− zoom · Esc clear selection. The editor lists them under the keyboard button.

## Roadmap and status

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Monorepo, design system, dashboard, wizard, upload and validation, metadata extraction, local persistence, versioning, project import and export | **Done** |
| 2 | Audio analysis (beats, BPM, bands, sections, waveform), video analysis (scenes, motion, sharpness, brightness, subject), no-WebCodecs fallbacks | **Done** |
| 3 | Deterministic planner, clip ranking, beat sync, effects mapping, AI assistant with accept/reject/replace/regenerate, edit preview | **Done** |
| 4 | Editor workspace: WebGL preview, multi-track timeline, inspector, filters (100+ presets from shared primitives), effects, transitions, keyframes, undo and redo, autosave | **Done** |
| 5 | Export Studio: capability-gated settings, WebCodecs and FFmpeg.wasm render, progress, cancel, retry, verification | **Done** |
| 6 | Captions (Transformers.js Whisper), subject detection and tracking with auto reframe, caption templates and looks | **Done** |

### MVP acceptance criteria

| # | Criterion | Status |
| --- | --- | --- |
| 1 | Upload multiple videos | ✅ Phase 1 |
| 2 | Upload own music | ✅ Phase 1 |
| 3 | Audio analysis produces beat timestamps | ✅ Phase 2 |
| 4 | Video analysis finds usable segments | ✅ Phase 2 (segments are scored; ranking them is Phase 3) |
| 5 | Planner generates a timeline | ✅ Phase 3 |
| 6 | Timeline is editable | ✅ Phase 4 (multi-track, split, move, duplicate, delete, speed, keyframes, undo and redo, autosave) |
| 7 | Add and remove effects | ✅ Phase 4 (12 effects, 106 filters, colour adjustments, 12 transitions) |
| 8 | Trim and reorder clips | ✅ Phase 4 |
| 9 | Preview playback | ✅ Phase 4 (WebGL2 compositor with a Canvas2D fallback; music-clocked) |
| 10 | Export a playable MP4 | ✅ Phase 5 (WebCodecs or FFmpeg.wasm; each file is read back and played to verify it) |
| 11 | Save and restore projects | ✅ Phase 1 |
| 12 | Processing does not freeze the UI | ✅ for import and analysis (workers); the no-WebCodecs video fallback seeks on the main thread but awaits each frame |
| 13 | Errors handled gracefully | ✅ for Phase 1 surfaces |
| 14 | No paid API | ✅ |
