'use client';

import { useRef, type ReactNode } from 'react';
import { Button, type ButtonProps } from './button';

export const VIDEO_ACCEPT = 'video/*,.mp4,.mov,.m4v,.webm,.mkv';
export const AUDIO_ACCEPT = 'audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.flac';

interface FileButtonProps extends Omit<ButtonProps, 'onChange' | 'onClick'> {
  accept: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
}

/** A button that opens the file picker. The input is cleared after each pick, so the same file can be chosen again. */
export function FileButton({ accept, multiple = false, onFiles, children, ...props }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button {...props} onClick={() => input.current?.click()}>
        {children}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        tabIndex={-1}
        accept={accept}
        multiple={multiple}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}
