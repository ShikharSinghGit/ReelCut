# Editing engine design

This document covers how analysis becomes an editable timeline. The data contracts are already defined in `packages/shared-types` (`analysis.ts`, `timeline.ts`, `engines.ts`). Phases 2 to 4 implement them: analysis (Phase 2), the planner (Phase 3), and the editor and renderer (Phase 4).

## Timeline model

- Plain JSON: `Timeline { tracks: Track[]; markers: Marker[] }`. Tracks render bottom to top.
- `MediaClip` maps timeline time to source time: `sourceEnd − sourceStart = duration × speed`. Reverse, speed, volume, transform and effects are fields; the source file is never touched.
- Every animatable property is an `AnimatableNumber { value, keyframes[] }`, so the same keyframe evaluator drives position, scale, rotation, opacity, effect intensity and volume.
- `EffectInstance` refers to a definition by `effectId`. Its params, intensity and optional sub-range are data, so filters and effects stack and can be toggled without loss.
- Edits are pure functions in `timeline-engine` that return a new timeline and share unchanged tracks and clips. Undo and redo keep those immutable states (see [Editor](#editor-phase-4-implemented)).
- A track is either **magnetic** (clips packed from 0 with no gaps, like a reels editor's main track) or **free** (clips anywhere, no overlaps). The AI track and the editor's main track are magnetic.
- Filters and colour adjustments are effect instances too: `effectId: 'filter'` with `params.preset`, and `effectId: 'adjust'` with grade values in `params`. A whole-video look is an `AdjustmentClip` on an effect track, which grades every layer below it.
- Clips placed by the planner carry `aiDecisionId`, which links to the planner's `EditDecision` (reason, score, accepted or rejected).

## Audio analysis (`@reelai/audio-engine`, Phase 2, implemented)

Runs in a worker (`workers/audio-analysis.worker.ts`). A 3-minute track takes about 1.1 s in Node on a laptop (0.45 s resampling, 0.65 s analysis).

1. **Decode.** mediabunny decodes the primary audio track chunk by chunk. Each chunk is downmixed to mono and fed through a streaming windowed-sinc resampler to 22.05 kHz, so peak memory is the mono output plus one chunk. When the worker has no decoder for the codec (no WebCodecs `AudioDecoder`, as in older Safari and Firefox), it reports `not-decodable`. The page then decodes with Web Audio's `decodeAudioData` and sends the PCM back to the worker for analysis.
2. **Frame features.** Meyda computes, per 1024-sample frame with a 512-sample hop, centred so frame *i* is at *i* × 23.2 ms: RMS, spectral centroid (Meyda returns a bin index; we convert to Hz), rolloff (Hz), chroma, and the magnitude spectrum. Band powers come from that spectrum: low 20–250 Hz, mid 250–4000 Hz, high 4–11 kHz.
3. **Onset strength.** Half-wave-rectified flux of log energies in 24 log-spaced bands, with bands under 250 Hz weighted ×2. Log spacing matters: summing flux over linear FFT bins lets broadband hi-hats (hundreds of bins) outvote kicks (a few bins), and beats then lock onto off-beats. A 0.4 s local mean is subtracted.
4. **Tempo.** Autocorrelation of the lightly smoothed onset envelope over 55–215 BPM. Each lag is scored as `ac(L) + 0.5·ac(2L)` under a log-normal prior centred on 120 BPM, then refined with parabolic interpolation. Smoothing first is essential: a beat period is rarely a whole number of frames, and without it, double-period lags win (120 → 60 BPM). **Confidence** is periodicity: normalised autocorrelation at the chosen period. Regular grooves score about 1, free-time material about 0.
5. **Beats.** Dynamic-programming tracker (Ellis, 2007; tightness 100), with weak extrapolated beats trimmed at both ends. **Bar position** assumes 4/4 and picks the phase whose beats carry the most low-band energy plus onset strength. A beat **isStrong** when it is a downbeat or its strength is at least 0.85.
6. **Events.** *Bass peaks*: local maxima of the low band above an adaptive threshold (1.3 × the 1.5 s local mean). *Bass drops*: the low-band and RMS envelopes, each normalised by its own 95th percentile, jump between the previous 4 s and the next 2 s, landing above 0.5; drops are snapped to the nearest beat, preferring downbeats, and kept at least 8 s apart. *Energy peaks*: 90th-percentile RMS maxima at least 4 s apart.
7. **Sections.** 0.5 s blocks of chroma plus energy terms, Foote checkerboard novelty along the self-similarity diagonal (±4 s), and peaks at least 6 s apart. Every bass drop is a forced boundary, and boundaries snap to beats. Labels come from measured energy and trend only: `intro`, `quiet`, `build-up`, `drop`, `high`, `main`, `outro`. Verse and chorus are deliberately not guessed.

Outputs: `AudioAnalysis` with beats, events, sections, per-section chroma, seven feature curves (`Float32Array`, transferred zero-copy), and a 50-peaks-per-second waveform.

Verified on synthetic music with exactly known answers (`tests/fixtures/audio.ts`): tempo within 1.5 BPM at 90, 120, 128, 140 and 174 BPM with confidence above 0.8; every beat within 35 ms of a kick; accented downbeats found; irregular hits score confidence below 0.3; a drop at 12.00 s found within 0.1 s; correct intro and drop sections; silence produces no beats. In the browser, the e2e suite checks 120 BPM through both the worker path and the Web Audio fallback (real Opus).

**Known limits.** One global tempo per track (tempo changes are tracked only loosely by the beat tracker). 4/4 is assumed for bar positions. Labels describe energy, not song form.

## Video analysis (`@reelai/video-engine`, Phase 2, implemented)

Runs in a worker (`workers/video-analysis.worker.ts`) when WebCodecs can decode the codec. mediabunny's `CanvasSink` decodes only the sampled timestamps, scaled to at most 160 px on the long edge by the decoder pipeline.

- **Sampling.** Up to 4 fps and at most 600 samples per clip (long clips sparser, at least 0.2 fps), at slot centres, avoiding the often-black first and last frames.
- **Fallback.** Without WebCodecs, `analyzeVideoWithElement` seeks a `<video>` element on the main thread, one awaited seek per sample. Long clips use 1 fps; short clips still get about 12 samples. Files without a duration in their header (MediaRecorder WebM) use the duration measured at import. Results record `decoder: 'element'`, and the UI says "compatibility mode".

| Metric (0 to 1, fixed scales) | Method |
| --- | --- |
| Camera motion | 4×3 block grid. Textured blocks vote for the global shift (±10 px, coarse-to-fine) that aligns them clearly better than no shift. It counts as camera motion only when at least half the blocks agree. Reported in px/s at 160 px, divided by 24 |
| Subject motion | Mean absolute luma difference after the camera shift is removed, divided by 25 |
| Sharpness | `1 − exp(−var(Laplacian)/200)` |
| Brightness | Mean luma |
| Subject | Centroid of a centre-surround contrast plus saturation saliency map |
| Scene cuts | Chi-square distance between 72-bin HSV histograms, above max(0.3, median + 6 MAD of the lower 80% of differences), at local peaks |

Segments follow the scene cuts and are split into pieces of about 2 s, so the planner gets cut-sized units, and no segment straddles a cut.

Three accuracy bugs were found by the tests and fixed:
- Flat backgrounds let a moving subject masquerade as a pan; fixed by block voting.
- Periodic textures (stripes) let the vote follow the subject; fixed by requiring blocks to prefer the shift over no shift.
- With very few samples, the cut inflated its own adaptive threshold; fixed by computing the baseline over the lower 80% of differences.

**Known limits.** Gradual fades and dissolves are not reported as cuts. Face detection and scene labels are `null` until Phase 6. Sharpness is measured at 160 px, so mild softness in 4K footage is not distinguished.

## AI editing planner (`@reelai/ai-engine`, Phase 3, implemented)

Deterministic and rule-based, with no LLM. The same input always gives the same plan, and the seed only breaks near-ties (±0.02), so "New variation" gives a different but equally valid edit. In the app it runs in a worker (`workers/planner.worker.ts`).

### 1. Music window and length
Candidate starts are bar lines and section starts. Scoring favours, in order:
- energy suited to the style (energetic styles take the most energy; calm styles aim for about 60%);
- a bass drop landing 10–70% of the way in;
- not opening on a quiet intro for energetic styles.

The end snaps to the last downbeat at or before the target (never below 85% of it). If the footage cannot fill that, the edit shrinks to 95% of the usable footage, with a warning.

### 2. Slots (where cuts go)
Shot length = style beats-per-shot × beat length × section pace (drop 0.5×, high 0.6×, build-up 0.75×, main 1×, calm 1.5×) × intensity pace (1.5 → 0.6), clamped to the style's limits. Each cut then snaps to the nearest beat (strong beats get a 0.75-beat bonus). Bass drops and section changes always get a cut. Short remainders fold into the previous shot. Without a usable beat (confidence below 0.3), cuts are timed. Slots are only laid out in the **gaps between locked shots**, which is what makes every review operation possible.

### 3. Scoring
Candidate windows step through each scene every half shot (at least 0.5 s apart) and never cross a scene cut. The features are averaged over the segments they overlap.

| Style | Sharpness | Stability | Motion fit (target) | Exposure | Subject | Shot length |
| --- | --- | --- | --- | --- | --- | --- |
| cinematic | .30 | .30 | .10 (0.20) | .15 | .15 | 8 beats, 1.5–6 s |
| travel | .30 | .20 | .15 (0.35) | .25 | .10 | 4 beats, 0.8–4 s |
| action | .20 | .10 | .45 (0.60) | .10 | .15 | 2 beats, 0.4–2.5 s |
| portrait | .30 | .25 | .10 (0.15) | .15 | .20 | 6 beats, 1.2–5 s |
| smooth | .30 | .40 | .10 (0.15) | .20 | 0 | 6 beats, 1.5–6 s |

- **Motion is scored by closeness to the style's target, not "more is better".**
- **Gates** halve the score of soft (sharpness below 0.25), near-black or blown-out footage, so motion alone cannot win.
- **Energy match:** high-energy slots favour movement and calm slots favour stillness.
- **Favour quality** multiplies the sharpness and exposure weights.

### 4. Assignment
Slots are filled most important first: drop slots, then by energy. So the strongest footage goes to the drop. The variety penalties are:
- the same clip as a neighbouring shot (−0.2);
- the same scene as a neighbour (−0.1);
- moments within a few seconds of an already used moment of the same take (up to −0.3, decaying with distance), while distant moments of a long take are fine;
- overall clip usage, scaled by the style's variety weight.

The total variety penalty is **capped at 0.35**, so a clearly better shot always wins. Because of that cap, candidates more than 0.4 below the leader are pruned before penalties are computed. The pruning is exact and keeps large projects fast.

Footage is never reused while unused footage remains. After that, reuse is allowed with a penalty and a warning. Slow motion is used in calm sections for styles that allow it: 50% for footage at 50 fps or more, 75% otherwise. Each decision keeps its three best alternatives from other scenes, for "Replace".

### 5. Effects and transitions
Effects are driven by `DEFAULT_RULES`, which are data and easy to extend:

| Trigger | Effect | Cooldown | Minimum intensity | Styles |
| --- | --- | --- | --- | --- |
| Bass drop | flash | 4 s | 0.2 | all |
| Bass drop | punch zoom | 4 s | 0.3 | all |
| Strong beat in a drop or high section | zoom pulse | 2 s | 0.5 | action, travel |
| High-band peak | RGB split | 6 s | 0.65 | action |

Cooldowns shorten as intensity rises. Effects are kept at least 0.25 s apart, and the number in any 10 s window is capped at `round((1 + 5·intensity) × style appetite)`.

Transitions:
- drops always hard-cut;
- calm sections use the style's soft transition (cross dissolve);
- section changes in energetic music use the style's energetic transition (whip pan for travel, zoom for action).

Transition length is at most a quarter of the shorter neighbouring shot.

### 6. Timeline
The output timeline has a V1 track of shots (clip audio muted under music), an A1 music track starting at the chosen song position, and beat, strong-beat, drop and section markers for later snapping. Effects and transitions are re-derived from the music after every operation, so they stay consistent.

### Review operations
All of them use the same mechanism: lock what must stay, then re-plan the gaps. They return a new plan and never mutate the old one.

| Operation | What stays | What changes |
| --- | --- | --- |
| Reject shot | every other shot | its footage is excluded for good; only its slot is re-planned |
| Replace shot | everything | swaps in an alternative; marked accepted, and the original becomes an alternative |
| Accept / accept all | everything | status only; accepted shots survive every later operation |
| Regenerate range | shots outside the range, and accepted shots inside it | the rest of the range, with a new seed |
| Change style / more energetic / more cinematic / improve quality | accepted shots | everything else, with new settings (more energetic: +0.2 intensity; more cinematic: cinematic style, −0.15 intensity; quality: bias +0.6) |
| Sync to music | sources and order | cuts within half a beat move onto the beat (where footage allows) |
| Find best moments | — | top footage for the style, one per scene, independent of music |

Every operation is saved as a labelled project version, so the version list is an undo history for AI changes.

### Verified
- 21 unit tests: determinism; gap-free, scene-respecting shots; cuts on beats and exactly on the drop; drop flash and effect budget; pacing by style; the quality gate; variety and no reuse; footage shortage; no-music mode; slow motion only where footage allows; and every review operation's guarantees.
- Speed: a 50-clip project with about 100 minutes of footage plans in about 0.2 s (cinematic) to 1 s (action, 125 shots) in Node.
- The e2e test generates, previews, accepts, replaces, rejects, makes it more energetic, reloads and undoes in a real browser.

Problems found while building it, all fixed:
- A scene-reuse penalty that buried quality on single-take clips.
- Candidate windows only at segment centres, which exhausted good clips early.
- Variety penalties that could stack past a large quality gap.
- Displayed scores that included ranking penalties.
- "Generate" becoming available while clips were still being analysed.

### Known limits
- Text overlays are not generated: there is no user text to place yet; captions come in Phase 6.
- Framing is a centre crop. Subject-aware reframing for 9:16 needs subject tracking (Phase 6).
- Since Phase 4 the preview renders the timeline with the compositor, so every effect, filter and transition the planner places is drawn as it will be exported.

## Editor (Phase 4, implemented)

The editor (`/projects/[id]/edit`) edits the same `Timeline` the planner writes. The logic lives in four framework-free packages; React only renders state and forwards input.

### Packages

| Package | Responsibility |
| --- | --- |
| `animation-engine` | Easing (linear, ease-in/out, CSS cubic-Bézier solver, damped spring, hold) and keyframes: evaluate, set, toggle, slice (for split and trim) and rescale (for speed changes) |
| `effects-library` | The grade primitives (17 parameters, one GLSL implementation plus a CPU mirror), 106 filter presets in 14 categories, 28 effects, 23 transitions, 12 reel templates, 12 text presets, and `evaluateEffects`, which turns a clip's effect list into a grade and shader uniforms at a time |
| `timeline-engine` | Pure edits, undo history, snapping, and `repairTimeline` for untrusted input |
| `render-engine` | `describeFrame` (what is visible at time t), `audibleAt` (what is heard), and the WebGL2 and Canvas2D compositors |

### Edit rules

| Edit | Magnetic track | Free track |
| --- | --- | --- |
| Insert / add | at the nearest clip boundary; the track repacks | into the nearest gap the clip fits |
| Move (drag) | reorders: the clip goes before the first clip whose middle is past its drop point (its leading edge plus up to 0.5 s) | nearest gap that fits; can change track if the kinds are compatible |
| Trim end | later clips close up or make room | stops at the next clip |
| Trim start | the slot stays and later clips shift; the source in-point moves, so the remaining frames keep their place | stops at the previous clip |
| Delete | the gap closes | the gap stays |
| Speed (0.25–4×) | same footage, new length; later clips shift | same footage unless it would hit the next clip, then less footage |

Trims never extend past the source media, and no clip gets shorter than 0.1 s. Split, trim and speed changes carry keyframes and effect ranges with the footage: keyframes are sliced (boundary keys are inserted so motion is unchanged) or rescaled, and ranged effects are shifted, clipped or divided. After every edit a track is normalised: magnetic tracks repack, and a transition is dropped if its clip no longer has a clip directly before it, or shortened to half of the shorter clip. Locked tracks refuse edits. Invalid edits throw `AppError('invalid-edit')` with a message for the user; drag edits clamp instead.

**Snapping** collects clip edges, beats, drops, sections, user markers and the playhead, and snaps a dragged clip by whichever edge is closer, within 8 screen pixels. Alt disables it while dragging.

**History** (`History<Timeline>`) keeps up to 200 states. Changes that share a key within one second merge into one step, so a slider drag undoes in one go. Undo and redo labels come from the change ("Undo Split clip").

### Rendering

`describeFrame(timeline, t)` returns layers bottom to top: media layers (source time, evaluated transform, grade, effect uniforms), transition layers (outgoing and incoming media plus eased progress), and adjustment layers. A transition plays over the first part of the incoming clip while the outgoing clip continues past its out point; it holds its last frame if the source runs out. The preview and the Phase 5 export draw from the same description.

The **WebGL2 compositor** draws each media layer into its own texture with one shader:
1. cover-fit and transform;
2. crop;
3. glitch, RGB split, blur, glow;
4. grade;
5. flash.

Transition layers mix two such textures with the transition shader. The result is blended onto a ping-pong accumulation buffer with the layer's blend mode (normal, multiply, screen, overlay, lighten, darken, add). An adjustment layer re-runs the layer shader over the accumulated frame. Video frames are uploaded each frame with `texImage2D`. The compositor also accepts `VideoFrame`s and works on an `OffscreenCanvas`, for the export.

The **Canvas2D compositor** is used when WebGL2 is unavailable. It approximates the same frame with canvas transforms and CSS filters:
- **Close:** exposure, contrast, saturation, hue, black and white, warmth, blur, vignette, flash, zoom, shake, blend modes, and the dissolve, dip, slide, wipe and circle transitions.
- **Not drawn:** split toning, highlights and shadows, grain, RGB split, glitch and glow. The preview labels itself "Canvas2D (simplified effects)".

Colour is graded in gamma-encoded sRGB, as most consumer editors do. It is not a scene-linear pipeline.

### Playback

`TimelinePlayer` (`apps/web/lib/editor/player.ts`) keeps three hidden media elements per track:
- the current clip;
- the outgoing clip during a transition;
- the next clip, preloaded.

Each animation frame it describes the frame at the clock time, points elements at the clips they need, and composites. Time comes from the first playing music clip, so music is never re-seeked. Over gaps, or without music, it uses `performance.now()`. Video drifting more than 0.25 s is re-seeked. While paused, a seek draws once every needed frame has arrived, so scrubbing shows the right frame rather than a stale one. The playhead, time readout and timeline move through `PlaybackClock` listeners, not React state.

### Saving and the AI

- **Autosave:** edits save 0.6 s after the last change. Saves never overlap, and a failed save keeps the edit and offers a retry.
- **Conflicts:** a change made in another tab stops autosave with "Reload", so neither copy is overwritten.
- **Versions and repair:** "Save version" adds a restorable snapshot. A damaged or imported timeline is repaired on open, and the user is told what was fixed.
- **Hand edits and AI operations:** the editor counts hand edits in `aiEdit.manualEdits`. When that is above 0, the AI assistant warns before any AI operation, and saves an "Editor: before AI change" version first. `mergeAiTimeline` then:
  - rebuilds only the AI video and music tracks;
  - keeps the user's own tracks and markers;
  - keeps the AI tracks' hidden and muted state;
  - gives a shot that survives (same decision and footage) back the transform, blend mode, filters, adjustments and effects the user added.

### Verified

- **Unit tests (107 new):**
  - Easing and keyframes: every curve's endpoints, spring overshoot, slicing that preserves motion.
  - Grading: identity, direction of each control, range clamping, the uniform layout matching the shader.
  - Presets: count, uniqueness, all different.
  - Effect envelopes, and that every planner effect and transition id has a definition.
  - Every edit rule in the table above, including no mutation and structural sharing.
  - History, merging, limits, snapping, and repair of hostile input (prototype keys, overlaps, unknown media, bad numbers).
  - `describeFrame`, `audibleAt` and `mergeAiTimeline`.
  - The editor store, autosave and the editor actions.
- **Browser tests:**
  - **Editor:** records two clips and adds them; reads real canvas pixels to check the right clip renders and a seek shows the second; splits and undoes and redoes; checks a black-and-white filter turns the pixels grey and that undo restores them; adds a transition and an effect; trims by dragging; checks the main track stays packed and that everything autosaves and survives a reload.
  - **Canvas2D fallback** (WebGL2 removed from the page): renders, and a whole-video filter applies through an adjustment track.
  - **AI edit:** hand-edits an AI reel in the editor, runs "More cinematic", and checks that the user's track and a surviving shot's filter are kept and that the restore point exists.

### Known limits

- **Preview speed:** heavy timelines (several 4K overlays with blur) can drop frames. Frames are as exact as the browser's media seeking, and proxies and adaptive preview quality are not built yet. The export (Phase 5) will render frame by frame.
- **Reverse playback** is not offered: `<video>` cannot play backwards. The field exists for the export path.
- **Audio** volume is 0–100% with no boost above 100%. Speed changes shift pitch, in the preview (`preservesPitch` is off) and in the export alike.
- **Hidden track audio:** a hidden video track still plays its audio. Mute it to silence it.

## Creative tools (implemented 2026-12-06)

- **Transitions** are capped at 80% of the incoming clip (at most 5 s), no longer half the shorter clip. `params.holdSec` pauses at the midpoint (`transitionPhase`), so Dip to black with a hold is a black pause between shots. Length and pause are set per cut or on every cut at once.
- **Reel templates** (`REEL_TEMPLATES`, `applyReelTemplate`): shot lengths, transitions, effects, titles and a whole-video filter. The project's videos fill the slots in turn; music, captions and the user's overlays stay; a template's titles carry `templateId: 'reel:<id>'` so the next template replaces them. One undo step.
- **Text**: Geist Sans, Mono, Serif and Pixel; letter spacing, line height, italic, alignment; 19 animations (block entrances that fade out at the end, per-word wave/words/rise, letter-by-letter, plus the speech-timed karaoke, word-pop and typewriter).
- **Stickers**: 22 original vector stickers drawn with Canvas2D paths (`render-engine/src/stickers.ts`), with idle animations and a pop-in. They are `StickerLayer`s from overlay tracks; the WebGL compositor draws consecutive text and sticker layers into one shared texture (one upload a frame).
- **Voiceover**: MediaRecorder at the playhead (`Permissions-Policy: microphone=(self)`), converted to mono 16-bit WAV, because MediaRecorder WebM has no seek index. It is stored with `addMedia({ attach: 'extra' })`, which leaves the music alone. `duckUnder` lowers other audio tracks under a voice track; `setVolumeFades` fades clips. Both write volume keyframes.
- **Cover**: a frame captured at the output resolution plus an optional title, stored as a JPEG under `project.cover.thumbnailKey`. It shows on the project card and as a download on the export page.
- **Feedback**: chips over the preview list the filters, adjustments, effects and transition at the playhead; hold Compare or `\` to see the frame without them. Clip blocks show filter and effect badges, and the library marks what is applied.
- **Preview performance**: only the preview subscribes to every timeline change; sliders send at most one edit per frame; filter swatches render progressively, only when visible; playback lowers the preview resolution (100/75/50%) after a run of slow frames and returns to full resolution when paused. Editor writes are serialised, so autosave, covers and voiceovers never race on the revision.

## Export (Phase 5, implemented)

`@reelai/export-engine` plus `apps/web/lib/export`. Both engines use the same frame description and audio mixer as the preview.

**Settings.**
- `detectEncoderSupport` asks the browser, for every codec and resolution at the project's aspect ratio, what it can encode.
- `exportChoices` turns that into formats and engines, and leaves out anything unsupported. HEVC, VP9 and AV1 appear only where the browser can encode them.
- FFmpeg.wasm offers only H.264 MP4, up to 1080p, or 720p with under 4 GB of device memory.
- Bitrate comes from pixels × fps × a per-quality bits-per-pixel figure, scaled by codec efficiency. Audio is AAC where the browser can encode it. Otherwise MP4 carries Opus, which the UI points out.

**WebCodecs engine** (worker):
1. `planSources` lists every source time each clip is sampled at, so each clip is decoded once, in order, with mediabunny's `samplesAtTimestamps`.
2. Audio is mixed first and interleaved as frames are encoded, so the muxer never buffers the whole video.
3. Frames are composited on an OffscreenCanvas with the WebGL2 compositor and encoded through `CanvasSource`.
4. The file streams into an OPFS temp file, or into memory where OPFS is unavailable.
5. Rotated sources are drawn upright.
6. A clip whose codec this browser cannot decode stops the export with a message suggesting the compatibility engine.

**FFmpeg.wasm engine** (page plus worker):
1. The page's `TimelinePlayer.renderAt` seeks every element to the exact frame and draws it.
2. Each frame is captured as JPEG (quality 0.92) and encoded by x264 in 2-second segments, so the wasm heap holds at most a few seconds of frames.
3. The segments are joined with the concat demuxer (no re-encode). The audio is mixed from Web Audio decodes and encoded to AAC.

**Verification.** The output is read back with mediabunny and checked for container, codec, resolution, length (within one frame plus 0.12 s) and audio. It is then played in a hidden `<video>`, which must load and seek to its middle and end. The result and its checks are shown and stored with the export record.

**Progress, cancel, retry.** Progress shows phase, frames, speed (× real time) and time left. Cancelling terminates the worker, or the FFmpeg worker and the hidden player, and clears temporary files. A failed export offers Retry and, for H.264, the compatibility engine.

### Verified
- **Unit tests:** capability gating, bitrate and size, frame plans, the audio mixer (placement, speed, volume, mutes, crossfades summing to 1, limiting, decode failures, cancel), WAV encoding, FFmpeg command lines, verification rules, and export storage (copy kept, quota failure kept as a record, delete).
- **Browser tests:**
  - **WebCodecs export:** the edit is cool clip, black-and-white warm clip, and a tone. The exported MP4's pixels are checked at 1 s and 4.5 s, all checks pass including audio and playback, and the download is a valid MP4. Recent exports lists it and deletes it.
  - **FFmpeg.wasm export:** the same checks.
  - **Cancel, then retry.**
  - **No-WebCodecs browser:** only H.264 through FFmpeg.wasm is offered, and the export verifies.

### Known limits
- **FFmpeg.wasm is slow.** It ran at about 0.5× real time for 1080p in the test environment. It seeks every frame, and long-GOP phone footage makes seeks slower. Its frames pass through JPEG at quality 0.92, so it is slightly lossy before x264.
- **The compatibility engine needs a visible tab.** It draws on the page, and background tabs throttle timers.
- **Exports are built for reels.** The mix is held in memory: 48 kHz stereo is about 23 MB per minute.
- **"Plays in this browser" applies to this browser only.** Other players are not tested. Opus-in-MP4 (used only when AAC encoding is unavailable) does not play in every app.

## On-device AI: captions, reframing, templates (Phase 6, implemented)

**Text.** Text clips (`TextClip`) carry text, a style (bundled font, size in output pixels, colours, outline, shadow, background, highlight, case), an animation and, for captions, word timings relative to the clip. `render-engine/src/text.ts` wraps words to 86 % of the frame width and draws:
- **fade:** fades in and out;
- **pop:** springs in;
- **karaoke:** spoken words take the highlight colour;
- **word-pop:** the current word is highlighted and enlarged for 0.25 s;
- **typewriter:** words appear as they are spoken.

**Captions.**
1. The edit's sound is mixed to 16 kHz mono. "Everything you hear" uses the edit's own mix. "Video clips' own sound" also includes clips muted under music, and leaves music tracks out.
2. Whisper transcribes it in 30-second windows with 5 seconds of overlap, with word timestamps.
3. Windows are merged at the middle of each overlap. Non-speech markers ("[BLANK_AUDIO]", "(music)") are dropped, and phrases repeated three or more times (a known Whisper failure over music) are cut to one.
4. `groupCaptions` breaks lines at pauses over 0.6 s, at sentence ends, at the template's line length, and when a caption would stay up longer than 3.2 s.
5. Captions go on their own track above all others, so adjustment layers never tint them.
6. Editing a caption keeps its word timings when the word count is unchanged.

**Templates and looks.** Seven caption templates are defined: Classic, Bold Pop, Karaoke, Boxed, Neon, Minimal and Typewriter. Sizes scale with the output's short edge. Six looks each combine a whole-video filter, a caption template and a transition on every cut, applied as one undo step.

**Auto reframe.**
1. **Detect.** For each cropped clip, 2 frames per second (up to 120) go to YOLOS Tiny.
2. **Track.** `trackSubject` links detections frame to frame by overlap or a nearby centre, allowing three missed frames. It picks the track with the most weight: people first, then animals, then vehicles, weighted by confidence, size and centrality. Gaps are interpolated.
3. **Smooth.** `smoothPath` ignores moves inside a 5 % dead zone and eases with a 0.45 s time constant.
4. **Keyframes.** `reframeKeyframes` converts the path into position keyframes for the clip. The visible window never passes the source's edges, and points on a straight line are dropped.
5. **Basic mode.** It uses the clip analysis instead. Analyser version 2 makes that analysis's subject follow motion that remains after camera movement is removed. Version 1 used a saliency centroid, which stayed near the centre whenever texture filled the frame.

### Verified
- **Unit tests (30 new):** word timing and clean-up, window merging, caption grouping and clip building, template scaling, looks referring only to existing presets, text wrapping and active-word timing, caption track edits, text repair (colours and sizes from imported files), subject tracking (interpolation, class priority, thresholds), path smoothing, reframe keyframes (edges, pruning, speed), and the motion centroid.
- **Browser tests with the real models,** downloaded once and cached for later runs:
  - **Captions:** consent dialog, Whisper on synthesised speech, the expected words, restyling, and a verified export whose frames show the video under the captions; the model is then deleted from Studio Home.
  - **Reframe:** keyframes follow a square crossing the frame in basic mode; AI mode loads and runs the detector, then falls back to motion because a plain square is not one of the detector's 80 classes.

### Known limits
- **No face detection.** YOLOS finds people, animals, vehicles and other COCO objects, not faces.
- **Whisper Tiny makes mistakes.** In testing it heard "The sun is rising" in a synthetic voice as "decent eyes rising". Captions are editable, and Whisper Base is more accurate.
- **Speed.** Inference runs on WebAssembly with one thread: seconds per clip on a laptop, much slower on low-end phones.
- **Basic reframing is coarse.** Its path has one point per 2-second analysis segment.
- **Captions need speech to be audible enough for Whisper.** Speech buried under loud music is missed; "Video clips' own sound" helps when the voice is in the clips.
