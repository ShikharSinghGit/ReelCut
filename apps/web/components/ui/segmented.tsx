'use client';

import { RadioGroup } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
  /** Shown as a tooltip and read by screen readers when the option is disabled. */
  disabledReason?: string;
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  className?: string;
  itemClassName?: string;
}

/** A radio group drawn as tiles. Arrow keys move between options. */
export function Segmented<T extends string>({ label, value, onChange, options, className, itemClassName }: SegmentedProps<T>) {
  return (
    <RadioGroup.Root
      aria-label={label}
      value={value}
      onValueChange={(v) => onChange(v as T)}
      className={cn('grid gap-1.5', className)}
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          title={option.disabled ? option.disabledReason : undefined}
          aria-description={option.disabled ? option.disabledReason : undefined}
          className={cn(
            'group relative flex flex-col items-start gap-0.5 rounded-sm border border-line bg-bg-raised px-3 py-2 text-left transition-[border-color,background-color,box-shadow] hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-40 data-[state=checked]:border-accent data-[state=checked]:bg-accent/10 data-[state=checked]:shadow-glow',
            itemClassName,
          )}
        >
          <span className="text-[13px] font-medium text-fg">{option.label}</span>
          {option.hint ? <span className="text-2xs text-fg-subtle group-data-[state=checked]:text-fg-muted">{option.hint}</span> : null}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
