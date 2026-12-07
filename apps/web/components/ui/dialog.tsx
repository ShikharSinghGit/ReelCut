'use client';

import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/** Modal dialog. Radix handles focus trapping, Escape and focus return. */
export function Dialog({ open, onOpenChange, title, description, children, footer, className }: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/70 backdrop-blur-[2px]" />
        <D.Content
          className={cn(
            'glass fixed left-1/2 top-1/2 z-50 w-[min(92vw,440px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line-strong p-5 shadow-panel focus:outline-none',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <D.Title className="text-sm font-semibold text-fg">{title}</D.Title>
              {description ? <D.Description className="mt-1 text-[13px] leading-relaxed text-fg-muted">{description}</D.Description> : null}
            </div>
            <D.Close className="rounded-xs p-1 text-fg-subtle hover:bg-panel-3 hover:text-fg" aria-label="Close dialog">
              <X className="size-4" />
            </D.Close>
          </div>
          {children ? <div className="mt-4">{children}</div> : null}
          {footer ? <div className="mt-5 flex justify-end gap-2">{footer}</div> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
