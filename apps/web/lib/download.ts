/** Saves a Blob through a temporary link. The object URL is revoked once the browser has the file. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** File-system-safe name derived from user text. */
export function safeFilename(name: string, extension: string): string {
  const base = name.replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'project';
  return `${base}.${extension}`;
}
