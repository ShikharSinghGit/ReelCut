import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

export const fieldBase =
  'h-8 w-full rounded-sm border border-line bg-bg-raised px-2.5 text-[13px] text-fg placeholder:text-fg-subtle transition-colors hover:border-line-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-50 aria-invalid:border-danger';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(fieldBase, className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<'label'>) {
  return <label className={cn('text-2xs font-medium uppercase tracking-[0.08em] text-fg-muted', className)} {...props} />;
}
