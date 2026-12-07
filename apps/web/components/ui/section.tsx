import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface SectionProps {
  title: string;
  /** Rendered next to the title, e.g. a count. */
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}

/** A titled panel. Headings stay small and uppercase, in the style of a tool rather than a landing page. */
export function Section({ title, meta, actions, children, className, id }: SectionProps) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section aria-labelledby={headingId} className={cn('rounded-md border border-line bg-panel shadow-panel', className)}>
      <header className="flex h-10 items-center justify-between gap-3 border-b border-line px-4">
        <div className="flex items-center gap-2">
          <h2 id={headingId} className="text-2xs font-semibold uppercase tracking-[0.14em] text-fg">
            {title}
          </h2>
          {meta}
        </div>
        {actions ? <div className="flex items-center gap-1.5">{actions}</div> : null}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}
