'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Upload } from 'lucide-react';
import { cn } from '@/lib/cn';

interface DropZoneProps {
  label: string;
  hint: string;
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  icon?: ReactNode;
  compact?: boolean;
}

/**
 * Drop target that also works as a button (click, Enter or Space), so it is
 * usable without a mouse. Accepted files are still validated by content later.
 */
export function DropZone({ label, hint, accept, multiple = false, onFiles, icon, compact = false }: DropZoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  return (
    <div
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        depth.current -= 1;
        if (depth.current <= 0) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
    >
      <button
        type="button"
        onClick={() => input.current?.click()}
        className={cn(
          'flex w-full items-center gap-4 rounded-md border border-dashed text-left transition-[border-color,background-color,box-shadow]',
          compact ? 'px-4 py-3' : 'px-5 py-6',
          over ? 'border-accent bg-accent/10 shadow-glow' : 'border-line-strong bg-bg-raised/60 hover:border-accent/60 hover:bg-panel-2',
        )}
      >
        <span className={cn('flex shrink-0 items-center justify-center rounded-sm border border-line-strong bg-panel-2 text-accent-soft', compact ? 'size-9' : 'size-11')}>
          {icon ?? <Upload className="size-5" aria-hidden />}
        </span>
        <span>
          <span className="block text-[13px] font-medium text-fg">{label}</span>
          <span className="mt-0.5 block text-xs text-fg-subtle">{hint}</span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        hidden
        tabIndex={-1}
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </div>
  );
}
