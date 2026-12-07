import { cn } from '@/lib/cn';

interface ProgressProps {
  /** 0 to 1. Null shows an indeterminate bar. */
  value: number | null;
  label: string;
  tone?: 'accent' | 'warning' | 'danger';
  className?: string;
}

export function Progress({ value, label, tone = 'accent', className }: ProgressProps) {
  const pct = value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 100);
  const fill = { accent: 'from-accent-strong to-cyan', warning: 'from-warning to-warning', danger: 'from-danger to-danger' }[tone];
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct ?? undefined}
      className={cn('h-1 w-full overflow-hidden rounded-full bg-panel-3', className)}
    >
      {pct === null ? (
        <div className="skeleton h-full w-full" />
      ) : (
        <div className={cn('h-full rounded-full bg-gradient-to-r transition-[width] duration-300', fill)} style={{ width: `${pct}%` }} />
      )}
    </div>
  );
}
