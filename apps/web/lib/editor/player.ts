import { IDENTITY_GRADE, NEUTRAL_FX } from '@reelai/effects-library';
import { audibleAt, createCompositor, describeFrame, ensureFonts, frameSources, type Compositor, type FrameDescription, type FrameSource, type Layer, type MediaLayer } from '@reelai/render-engine';
import { AppError, type MediaId, type Timeline, type Track } from '@reelai/shared-types';
import { clipAt, findClip, timelineDuration } from '@reelai/timeline-engine';
import type { PlaybackClock } from '../playback-clock';

export interface PlayerMedia {
  url: string;
  kind: 'video' | 'audio';
  durationSec: number;
}

interface Slot {
  el: HTMLMediaElement;
  clipId: string | null;
  mediaId: MediaId | null;
}

interface Need {
  clipId: string;
  mediaId: MediaId;
  sourceTime: number;
  speed: number;
  /** Null when the clip is only seen, not heard. */
  gain: number | null;
}

/** Media elements per track: current clip, outgoing clip during a transition, and the next clip preloaded. */
const SLOTS_PER_TRACK = 3;
/** Playing media is re-seeked when it drifts further than this from the clock. */
const DRIFT_SEC = 0.25;
/** The master clock is ignored if it disagrees with wall time by more than this (a stall or a seek). */
const MASTER_TOLERANCE_SEC = 0.3;
const PRELOAD_AHEAD_SEC = 6;
/** Preview resolution steps while playing. Paused frames always draw at full quality. */
const QUALITY_STEPS = [1, 0.75, 0.5] as const;
/** A frame slower than this counts as a dropped frame (under ~40 fps). */
const SLOW_FRAME_MS = 25;

/** The layer without its colour grade and effects, for the before/after compare. */
function plain(layer: Layer): Layer | null {
  const strip = (l: MediaLayer): MediaLayer => ({ ...l, grade: IDENTITY_GRADE, fx: { ...NEUTRAL_FX, time: l.fx.time } });
  if (layer.kind === 'media') return strip(layer);
  if (layer.kind === 'transition') return { ...layer, from: strip(layer.from), to: strip(layer.to) };
  if (layer.kind === 'adjustment') return null;
  return layer;
}

/**
 * Plays a timeline into a canvas. A pool of hidden media elements per track
 * decodes the clips (current, outgoing during a transition, and the next one
 * preloaded); each animation frame the timeline is described at the clock
 * time (render-engine) and composited with WebGL2, or Canvas2D where WebGL2
 * is unavailable.
 *
 * Time comes from the first audio-track clip that is playing, so music never
 * gets re-seeked, falling back to performance.now() over gaps or without
 * music. Video elements are kept within 0.25 s of the clock. While paused,
 * every seek renders once all needed frames have arrived.
 *
 * This is a preview: frames are as accurate as the browser's media seeking,
 * and heavy timelines can drop frames. The export renders frame by frame.
 */
export class TimelinePlayer {
  readonly compositor: Compositor;
  private timeline: Timeline = { tracks: [], markers: [] };
  private media = new Map<MediaId, PlayerMedia>();
  private slots = new Map<string, Slot[]>();
  private output = { width: 1080, height: 1920 };
  private playing = false;
  private time = 0;
  private origin = 0;
  private originPerf = 0;
  private raf = 0;
  private renderQueued = false;
  private lastFrame: FrameDescription | null = null;
  private readonly unsubscribe: () => void;
  private destroyed = false;
  /** On-screen drawing size before quality scaling. */
  private viewport = { width: 0, height: 0 };
  private qualityStep = 0;
  private lastTick = 0;
  private slowFrames = 0;
  private fastFrames = 0;
  private bypass = false;
  private qualityListeners = new Set<(scale: number) => void>();

  /** Calls back when the preview resolution changes, for the quality indicator. */
  onQualityChange(listener: (scale: number) => void): () => void {
    this.qualityListeners.add(listener);
    return () => this.qualityListeners.delete(listener);
  }

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly mediaRoot: HTMLElement,
    private readonly clock: PlaybackClock,
    private readonly onState: (playing: boolean) => void,
    prefer: 'webgl2' | 'canvas2d' = 'webgl2',
  ) {
    const compositor = createCompositor(canvas, prefer);
    if (!compositor) throw new Error('This browser cannot draw the preview: neither WebGL2 nor Canvas2D is available.');
    this.compositor = compositor;
    this.unsubscribe = clock.onSeek((t) => this.seek(t));
    this.time = clock.time;
    // Captions use bundled fonts; redraw once they are in.
    void ensureFonts().then(() => this.requestRender());
  }

  get duration(): number {
    return timelineDuration(this.timeline);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  setTimeline(timeline: Timeline): void {
    this.timeline = timeline;
    this.clock.duration = this.duration;
    if (this.time > this.duration) this.time = this.duration;
    this.sync();
    this.requestRender();
  }

  setMedia(media: Map<MediaId, PlayerMedia>): void {
    this.media = media;
    this.sync();
    this.requestRender();
  }

  /** Output frame size (project resolution). Transforms are in these pixels. */
  setOutput(width: number, height: number): void {
    this.output = { width, height };
    this.requestRender();
  }

  /** Sets the drawing buffer from the on-screen size, capped at the output size. */
  setViewport(cssWidth: number, cssHeight: number, dpr: number): void {
    const scale = Math.min(1, this.output.width / Math.max(1, cssWidth * dpr));
    this.viewport = { width: cssWidth * dpr * scale, height: cssHeight * dpr * scale };
    this.applyQuality();
    this.requestRender();
  }

  /** Current preview resolution as a fraction of full quality. */
  get quality(): number {
    return this.playing ? QUALITY_STEPS[this.qualityStep]! : 1;
  }

  private applyQuality(): void {
    const q = this.quality;
    if (this.viewport.width > 0) this.compositor.resize(Math.max(2, Math.round(this.viewport.width * q)), Math.max(2, Math.round(this.viewport.height * q)));
    for (const l of this.qualityListeners) l(q);
  }

  /**
   * Adapts the preview resolution to keep playback smooth: drops a step after
   * a run of slow frames, and climbs back after a long run of fast ones.
   */
  private adapt(now: number): void {
    const dt = this.lastTick ? now - this.lastTick : 0;
    this.lastTick = now;
    if (!dt || dt > 250) return;
    if (dt > SLOW_FRAME_MS) {
      this.slowFrames++;
      this.fastFrames = 0;
    } else {
      this.fastFrames++;
      this.slowFrames = Math.max(0, this.slowFrames - 1);
    }
    if (this.slowFrames >= 12 && this.qualityStep < QUALITY_STEPS.length - 1) {
      this.qualityStep++;
      this.slowFrames = 0;
      this.applyQuality();
    } else if (this.fastFrames >= 180 && this.qualityStep > 0) {
      this.qualityStep--;
      this.fastFrames = 0;
      this.applyQuality();
    }
  }

  /** Shows the frame without filters, adjustments and effects while on, to compare before and after. */
  setBypass(on: boolean): void {
    this.bypass = on;
    this.requestRender();
  }

  /**
   * Renders the frame at time t at the full output resolution and returns a
   * copy, for covers. The preview size is restored afterwards.
   */
  async captureFrame(t: number): Promise<HTMLCanvasElement> {
    this.compositor.resize(this.output.width, this.output.height);
    try {
      await this.renderAt(t);
      const copy = document.createElement('canvas');
      copy.width = this.output.width;
      copy.height = this.output.height;
      copy.getContext('2d')!.drawImage(this.canvas, 0, 0, copy.width, copy.height);
      return copy;
    } finally {
      this.applyQuality();
      this.requestRender();
    }
  }

  /** Sets an exact drawing size, for rendering export frames at the output resolution. */
  setRenderSize(width: number, height: number): void {
    this.compositor.resize(width, height);
  }

  /**
   * Draws the exact frame at time t and resolves once it is on the canvas:
   * every needed element has seeked and decoded. Used by the compatibility
   * export, which captures the canvas after each call.
   */
  async renderAt(t: number, timeoutMs = 15_000): Promise<void> {
    await ensureFonts();
    if (this.playing) this.pause();
    this.time = Math.min(Math.max(0, t), this.duration);
    this.sync();
    const started = performance.now();
    while (!this.lastFrame || !this.ready(this.lastFrame)) {
      if (this.destroyed) throw new AppError('cancelled', 'Export cancelled.');
      if (performance.now() - started > timeoutMs) throw new AppError('not-decodable', 'A video frame did not load in time. The clip may not be playable in this browser.');
      await new Promise((r) => setTimeout(r, 4));
    }
    this.compositor.render(this.lastFrame, this.sourceFor);
  }

  // ─── clock ────────────────────────────────────────────────────────────────

  private wallTime(): number {
    return this.origin + (performance.now() - this.originPerf) / 1000;
  }

  private anchor(t: number): void {
    this.origin = t;
    this.originPerf = performance.now();
  }

  /** Time from the first playing audio-track clip, if there is one and it agrees with wall time. */
  private masterTime(wall: number): number | null {
    for (const track of this.timeline.tracks) {
      if (track.kind !== 'audio' || track.muted) continue;
      const clip = clipAt(track, wall);
      if (!clip || clip.kind !== 'media' || clip.muted) continue;
      const slot = this.slots.get(track.id)?.find((s) => s.clipId === clip.id);
      if (!slot || slot.el.paused || slot.el.seeking || slot.el.readyState < 3) continue;
      const t = clip.start + (slot.el.currentTime - clip.sourceStart) / clip.speed;
      return Math.abs(t - wall) < MASTER_TOLERANCE_SEC ? t : null;
    }
    return null;
  }

  // ─── media elements ───────────────────────────────────────────────────────

  private slotsFor(track: Track): Slot[] {
    let slots = this.slots.get(track.id);
    if (!slots) {
      slots = Array.from({ length: SLOTS_PER_TRACK }, () => {
        const el = document.createElement(track.kind === 'audio' ? 'audio' : 'video');
        el.preload = 'auto';
        el.muted = true;
        // The export resamples sped-up audio (pitch follows speed); the preview matches it.
        el.preservesPitch = false;
        if (el instanceof HTMLVideoElement) el.playsInline = true;
        el.dataset.track = track.id;
        el.addEventListener('seeked', this.onMediaReady);
        el.addEventListener('loadeddata', this.onMediaReady);
        this.mediaRoot.append(el);
        return { el, clipId: null, mediaId: null };
      });
      this.slots.set(track.id, slots);
    }
    return slots;
  }

  private onMediaReady = () => {
    if (!this.playing) this.requestRender();
  };

  private assign(slot: Slot, clipId: string, mediaId: MediaId): boolean {
    const media = this.media.get(mediaId);
    if (!media) return false;
    if (slot.mediaId !== mediaId) {
      slot.el.src = media.url;
      slot.mediaId = mediaId;
    }
    slot.clipId = clipId;
    return true;
  }

  private release(slot: Slot): void {
    slot.el.pause();
    slot.clipId = null;
  }

  /** What every track needs at time t: visible frames and audible clips, keyed by clip. */
  private needs(t: number): Map<string, Map<string, Need>> {
    const ctx = { width: this.output.width, height: this.output.height, mediaDuration: (id: MediaId) => this.media.get(id)?.durationSec ?? null };
    const out = new Map<string, Map<string, Need>>();
    const add = (trackId: string, n: Need) => {
      const m = out.get(trackId) ?? new Map<string, Need>();
      const prev = m.get(n.clipId);
      m.set(n.clipId, prev ? { ...prev, gain: n.gain ?? prev.gain } : n);
      out.set(trackId, m);
    };
    const frame = describeFrame(this.timeline, t, ctx);
    for (const s of frameSources(frame)) {
      const loc = findClip(this.timeline, s.key);
      const speed = loc?.clip.kind === 'media' ? loc.clip.speed : 1;
      add(s.trackId, { clipId: s.key, mediaId: s.mediaId, sourceTime: s.sourceTime, speed, gain: null });
    }
    for (const a of audibleAt(this.timeline, t, ctx)) add(a.trackId, { clipId: a.key, mediaId: a.mediaId, sourceTime: a.sourceTime, speed: a.speed, gain: a.gain });
    this.lastFrame = frame;
    return out;
  }

  /** Points the media elements at what time `this.time` needs, and starts or corrects them. */
  private sync(): void {
    if (this.destroyed) return;
    const t = this.time;
    const needs = this.needs(t);
    const live = new Set<string>();
    for (const track of this.timeline.tracks) {
      if (!(track.kind === 'video' || track.kind === 'overlay' || track.kind === 'audio')) continue;
      live.add(track.id);
      const want = needs.get(track.id) ?? new Map<string, Need>();
      const slots = this.slotsFor(track);
      const used = new Set<Slot>();
      for (const need of want.values()) {
        let slot = slots.find((s) => s.clipId === need.clipId && !used.has(s));
        if (!slot) {
          const free = slots.find((s) => !used.has(s) && (s.clipId === null || !want.has(s.clipId)));
          if (!free || !this.assign(free, need.clipId, need.mediaId)) continue;
          slot = free;
        }
        used.add(slot);
        this.drive(slot, need);
      }
      // Preload the next clip on this track into a free element.
      const next = track.clips.find((c) => c.start > t && c.start - t < PRELOAD_AHEAD_SEC && c.kind === 'media' && !want.has(c.id));
      for (const slot of slots) {
        if (used.has(slot)) continue;
        if (next && next.kind === 'media' && (slot.clipId === next.id || !slots.some((s) => s.clipId === next.id))) {
          if (slot.clipId !== next.id) {
            if (!this.assign(slot, next.id, next.mediaId)) continue;
            slot.el.currentTime = next.sourceStart;
          }
          slot.el.pause();
          used.add(slot);
          continue;
        }
        if (!slot.el.paused) this.release(slot);
      }
    }
    // Tracks that were deleted: free their elements.
    for (const [trackId, slots] of this.slots) {
      if (live.has(trackId)) continue;
      for (const s of slots) {
        s.el.pause();
        s.el.removeAttribute('src');
        s.el.load();
        s.el.remove();
      }
      this.slots.delete(trackId);
    }
  }

  private drive(slot: Slot, need: Need): void {
    const el = slot.el;
    el.muted = need.gain === null;
    if (need.gain !== null) el.volume = Math.min(1, Math.max(0, need.gain));
    const rate = Math.min(16, Math.max(0.0625, need.speed));
    if (el.playbackRate !== rate) el.playbackRate = rate;
    const drift = Math.abs(el.currentTime - need.sourceTime);
    if (this.playing) {
      if (el.paused) {
        if (drift > 0.05) el.currentTime = need.sourceTime;
        void el.play().catch(() => undefined);
      } else if (drift > DRIFT_SEC) {
        el.currentTime = need.sourceTime;
      }
    } else {
      if (!el.paused) el.pause();
      if (drift > 1 / 120) el.currentTime = need.sourceTime;
    }
  }

  // ─── rendering ────────────────────────────────────────────────────────────

  private sourceFor = (key: string): FrameSource | null => {
    for (const slots of this.slots.values()) {
      const slot = slots.find((s) => s.clipId === key);
      if (slot && slot.el instanceof HTMLVideoElement && slot.el.readyState >= 2) return slot.el;
    }
    return null;
  };

  /**
   * True when every visible layer has a decoded frame (and, while paused, has
   * finished seeking). Media missing from storage is skipped, so the rest of
   * the frame still draws.
   */
  private ready(frame: FrameDescription): boolean {
    for (const s of frameSources(frame)) {
      if (!this.media.has(s.mediaId)) continue;
      const slot = this.slots.get(s.trackId)?.find((x) => x.clipId === s.key);
      if (!slot || slot.el.readyState < 2) return false;
      if (!this.playing && slot.el.seeking) return false;
    }
    return true;
  }

  private draw(): void {
    const frame = this.lastFrame;
    if (!frame || this.destroyed) return;
    if (!this.ready(frame)) return;
    const shown = this.bypass ? { ...frame, layers: frame.layers.map(plain).filter((l): l is Layer => l !== null) } : frame;
    this.compositor.render(shown, this.sourceFor);
  }

  requestRender(): void {
    if (this.playing || this.renderQueued || this.destroyed) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      if (this.playing) return;
      if (!this.lastFrame) this.sync();
      this.draw();
    });
  }

  private tick = (): void => {
    if (!this.playing) return;
    const wall = this.wallTime();
    const master = this.masterTime(wall);
    const t = master ?? wall;
    if (master !== null) this.anchor(master);
    if (t >= this.duration) {
      this.time = this.duration;
      this.pause();
      this.clock.publish(this.time);
      return;
    }
    this.time = t;
    this.adapt(performance.now());
    this.sync();
    this.draw();
    this.clock.publish(t);
    this.raf = requestAnimationFrame(this.tick);
  };

  play(): void {
    if (this.playing || this.duration <= 0) return;
    if (this.time >= this.duration - 0.05) this.time = 0;
    this.playing = true;
    this.lastTick = 0;
    this.slowFrames = 0;
    this.fastFrames = 0;
    this.applyQuality();
    this.anchor(this.time);
    this.sync();
    this.onState(true);
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const slots of this.slots.values()) for (const s of slots) s.el.pause();
    // Paused frames are inspected closely: back to full resolution.
    this.applyQuality();
    this.sync();
    this.onState(false);
    this.requestRender();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Jumps to a time. Called through the shared clock, so the playhead and the preview stay together. */
  private seek(t: number): void {
    this.time = Math.min(Math.max(0, t), this.duration);
    this.anchor(this.time);
    this.sync();
    if (!this.playing) this.requestRender();
  }

  destroy(): void {
    this.destroyed = true;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.unsubscribe();
    for (const slots of this.slots.values()) {
      for (const s of slots) {
        s.el.pause();
        s.el.removeEventListener('seeked', this.onMediaReady);
        s.el.removeEventListener('loadeddata', this.onMediaReady);
        s.el.removeAttribute('src');
        s.el.load();
        s.el.remove();
      }
    }
    this.slots.clear();
    this.compositor.destroy();
  }
}
