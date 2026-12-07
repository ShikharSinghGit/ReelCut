'use client';

import { useEffect, useRef, useState } from 'react';
import { Slider as S } from 'radix-ui';
import { cn } from '@/lib/cn';

interface SliderProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step: number;
  /** Text read by screen readers for the current value, e.g. "60 percent". */
  valueText?: string;
  className?: string;
  disabled?: boolean;
}

/**
 * A range slider. While dragging, the thumb follows the pointer at once, but
 * onChange runs at most once per animation frame with the latest value: each
 * change can be a timeline edit and a preview redraw, and pointer events
 * arrive faster than frames.
 */
export function Slider({ label, value, onChange, min, max, step, valueText, className, disabled }: SliderProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const frame = useRef(0);
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const flush = () => {
    frame.current = 0;
    const v = pending.current;
    pending.current = null;
    if (v !== null) latest.current(v);
  };

  return (
    <S.Root
      value={[draft ?? value]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onValueChange={([v]) => {
        if (v === undefined) return;
        setDraft(v);
        pending.current = v;
        if (!frame.current) frame.current = requestAnimationFrame(flush);
      }}
      onValueCommit={() => {
        cancelAnimationFrame(frame.current);
        flush();
        setDraft(null);
      }}
      className={cn('relative flex h-5 w-full touch-none select-none items-center data-[disabled]:opacity-40', className)}
    >
      <S.Track className="relative h-1 grow overflow-hidden rounded-full bg-panel-3">
        <S.Range className="absolute h-full rounded-full bg-gradient-to-r from-accent-strong to-cyan" />
      </S.Track>
      <S.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        className="block size-3.5 rounded-full border-2 border-accent-soft bg-bg shadow-glow transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-soft"
      />
    </S.Root>
  );
}
