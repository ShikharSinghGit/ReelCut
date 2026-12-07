'use client';

import { AnimatePresence, motion } from 'motion/react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useToastStore } from '@/stores/toast-store';
import { cn } from '@/lib/cn';

const ICONS = { info: Info, success: CircleCheck, error: CircleAlert };

export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  return (
    <div aria-live="polite" aria-relevant="additions" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(92vw,360px)] flex-col gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const Icon = ICONS[t.tone];
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              role={t.tone === 'error' ? 'alert' : 'status'}
              className={cn(
                'glass pointer-events-auto flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-[13px] shadow-panel',
                t.tone === 'error' ? 'border-danger/40' : t.tone === 'success' ? 'border-success/30' : 'border-line-strong',
              )}
            >
              <Icon className={cn('mt-0.5 size-4 shrink-0', t.tone === 'error' ? 'text-danger' : t.tone === 'success' ? 'text-success' : 'text-cyan')} />
              <p className="flex-1 leading-snug text-fg">{t.message}</p>
              <button onClick={() => dismiss(t.id)} aria-label="Dismiss notification" className="rounded-xs p-0.5 text-fg-subtle hover:text-fg">
                <X className="size-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
