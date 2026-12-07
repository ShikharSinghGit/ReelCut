import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

const badgeVariants = cva('inline-flex items-center gap-1 rounded-xs px-1.5 py-0.5 font-mono text-2xs font-medium leading-none', {
  variants: {
    tone: {
      neutral: 'bg-panel-3 text-fg-muted',
      accent: 'bg-accent/15 text-accent-soft',
      cyan: 'bg-cyan/12 text-cyan-soft',
      success: 'bg-success/12 text-success',
      warning: 'bg-warning/12 text-warning',
      danger: 'bg-danger/12 text-danger',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export function Badge({ className, tone, ...props }: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
