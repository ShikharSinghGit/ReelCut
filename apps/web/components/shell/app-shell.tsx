'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { House, Plus, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { LogoMark } from './logo';

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { href: '/', label: 'Home', icon: House },
  { href: '/projects/new', label: 'New', icon: Plus },
];

interface AppShellProps {
  /** Page title, rendered as the page's h1. */
  title: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

export function AppShell({ title, eyebrow, actions, children }: AppShellProps) {
  const pathname = usePathname();
  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-sm focus:bg-accent-strong focus:px-3 focus:py-1.5 focus:text-sm">
        Skip to content
      </a>
      <nav aria-label="Primary" className="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col items-center gap-1 border-r border-line bg-bg-raised py-3 md:flex">
        <Link href="/" aria-label="ReelAI Studio home" className="mb-3 rounded-sm p-1">
          <LogoMark className="size-8" />
        </Link>
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'group flex w-12 flex-col items-center gap-1 rounded-sm py-2 text-[10px] font-medium uppercase tracking-wider transition-colors',
                active ? 'bg-accent/12 text-accent-soft shadow-[inset_2px_0_0_var(--color-accent)]' : 'text-fg-subtle hover:bg-panel-2 hover:text-fg',
              )}
            >
              <Icon className={cn('size-[18px]', active && 'drop-shadow-[0_0_6px_rgb(139_92_246/0.8)]')} />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur-md md:px-6">
          <Link href="/" aria-label="ReelAI Studio home" className="md:hidden">
            <LogoMark className="size-7" />
          </Link>
          <div className="min-w-0 flex-1">
            {eyebrow ? <div className="text-2xs font-medium uppercase tracking-[0.14em] text-fg-subtle">{eyebrow}</div> : null}
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-fg">{title}</h1>
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </header>
        <main id="main" tabIndex={-1} className="grid-backdrop flex-1 px-4 py-5 focus:outline-none md:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
