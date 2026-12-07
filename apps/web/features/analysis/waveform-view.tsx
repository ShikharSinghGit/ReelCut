'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatDuration, type AudioAnalysis } from '@reelai/shared-types';
import { Button } from '@/components/ui/button';
import { SECTION_STYLES } from './section-styles';

interface WaveformViewProps {
  analysis: AudioAnalysis;
  audioUrl: string | null;
  height?: number;
}

const SECTION_BAND = 16;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

/**
 * Waveform with section bands, beat ticks and drop markers, plus a player.
 * The static layer is drawn to a canvas once per resize or analysis change.
 * While playing, the playhead and clock update through refs in a rAF loop, so
 * playback never re-renders React.
 */
export function WaveformView({ analysis, audioUrl, height = 132 }: WaveformViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [width, setWidth] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const duration = analysis.durationSec;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    const x = (t: number) => (t / duration) * width;

    // Section bands
    ctx.font = '10px var(--font-mono), ui-monospace, monospace';
    for (const section of analysis.sections) {
      const style = SECTION_STYLES[section.kind];
      const x0 = x(section.start);
      const w = Math.max(1, x(section.end) - x0);
      ctx.fillStyle = style.fill;
      ctx.fillRect(x0, 0, w, SECTION_BAND);
      ctx.fillStyle = style.tint;
      ctx.fillRect(x0, SECTION_BAND, w, height - SECTION_BAND);
      if (w > 40) {
        ctx.fillStyle = style.text;
        ctx.fillText(style.label, x0 + 5, 11);
      }
      ctx.fillStyle = cssVar('--color-bg');
      ctx.fillRect(x0, 0, 1, height);
    }

    // Waveform: min and max per pixel column
    const { min, max, peaksPerSecond } = analysis.waveform;
    const top = SECTION_BAND + 6;
    const mid = top + (height - top - 14) / 2;
    const amp = (height - top - 14) / 2;
    ctx.fillStyle = cssVar('--color-accent-soft');
    ctx.globalAlpha = 0.85;
    for (let px = 0; px < width; px++) {
      const from = Math.floor(((px / width) * duration) * peaksPerSecond);
      const to = Math.max(from + 1, Math.floor((((px + 1) / width) * duration) * peaksPerSecond));
      let lo = 0;
      let hi = 0;
      for (let i = from; i < Math.min(to, min.length); i++) {
        lo = Math.min(lo, min[i]!);
        hi = Math.max(hi, max[i]!);
      }
      ctx.fillRect(px, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
    }
    ctx.globalAlpha = 1;

    // Beat ticks along the bottom. Downbeats and accents are taller.
    for (const beat of analysis.beats) {
      ctx.fillStyle = beat.isStrong ? cssVar('--color-fg') : cssVar('--color-fg-subtle');
      const tick = beat.isStrong ? 10 : 5;
      ctx.fillRect(Math.round(x(beat.time)), height - tick, 1, tick);
    }

    // Bass drops: a full-height cyan line with a marker.
    ctx.fillStyle = cssVar('--color-cyan');
    for (const drop of analysis.events.filter((e) => e.kind === 'bass-drop')) {
      const dx = Math.round(x(drop.time));
      ctx.fillRect(dx, SECTION_BAND, 2, height - SECTION_BAND);
      ctx.beginPath();
      ctx.moveTo(dx - 5, SECTION_BAND);
      ctx.lineTo(dx + 7, SECTION_BAND);
      ctx.lineTo(dx + 1, SECTION_BAND + 8);
      ctx.fill();
    }
  }, [analysis, width, height, duration]);

  const moveHead = useCallback((time: number) => {
    if (playheadRef.current) playheadRef.current.style.transform = `translateX(${(time / duration) * width}px)`;
    if (clockRef.current) clockRef.current.textContent = formatDuration(time);
  }, [duration, width]);

  // Playhead loop: runs only while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio) moveHead(audio.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, moveHead]);

  const seek = (time: number) => {
    const t = Math.min(duration, Math.max(0, time));
    if (audioRef.current) audioRef.current.currentTime = t;
    moveHead(t);
    setPosition(t);
  };

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  };

  const onPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    seek(((event.clientX - rect.left) / rect.width) * duration);
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = audioRef.current?.currentTime ?? position;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => seek(current - 5),
      ArrowRight: () => seek(current + 5),
      Home: () => seek(0),
      End: () => seek(duration),
      ' ': toggle,
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        role="slider"
        tabIndex={0}
        aria-label="Playback position. Arrow keys seek 5 seconds, Space plays or pauses."
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(position)}
        aria-valuetext={formatDuration(position)}
        onPointerDown={onPointer}
        onKeyDown={onKey}
        className="relative cursor-pointer overflow-hidden rounded-sm border border-line bg-bg-raised focus-visible:border-accent"
        style={{ height }}
      >
        <canvas ref={canvasRef} className="absolute inset-0 size-full" aria-hidden />
        <div ref={playheadRef} aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-px bg-fg shadow-[0_0_8px_var(--color-accent)]" />
      </div>
      <div className="flex items-center gap-3">
        <Button size="icon-sm" variant="secondary" onClick={toggle} disabled={!audioUrl} aria-label={playing ? 'Pause music' : 'Play music'}>
          {playing ? <Pause /> : <Play />}
        </Button>
        <span className="font-mono text-xs text-fg">
          <span ref={clockRef}>{formatDuration(position)}</span>
          <span className="text-fg-subtle"> / {formatDuration(duration)}</span>
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-3 text-2xs text-fg-subtle">
          <span className="flex items-center gap-1"><span className="h-2.5 w-px bg-fg" /> strong beat</span>
          <span className="flex items-center gap-1"><span className="h-1.5 w-px bg-fg-subtle" /> beat</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-0.5 bg-cyan" /> bass drop</span>
        </span>
      </div>
      {audioUrl ? (
        <audio
          ref={audioRef}
          src={audioUrl}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            setPosition(audioRef.current?.currentTime ?? 0);
          }}
          onEnded={() => setPlaying(false)}
          className="hidden"
        />
      ) : null}
    </div>
  );
}
