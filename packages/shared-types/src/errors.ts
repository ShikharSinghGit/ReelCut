export type AppErrorCode =
  | 'unsupported-format'
  | 'file-too-large'
  | 'duration-too-long'
  | 'too-many-files'
  | 'corrupt-media'
  | 'not-decodable'
  | 'storage-quota'
  | 'storage-unavailable'
  | 'not-found'
  | 'invalid-project'
  | 'conflict'
  | 'invalid-edit'
  | 'cancelled'
  | 'unknown';

/** An error with a stable code the UI can map to a user-facing message. */
export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

export function toAppError(value: unknown): AppError {
  if (value instanceof AppError) return value;
  if (value instanceof DOMException) {
    if (value.name === 'AbortError') return new AppError('cancelled', 'The operation was cancelled.', { cause: value });
    if (value.name === 'QuotaExceededError') {
      return new AppError('storage-quota', 'The browser storage quota is full.', { cause: value });
    }
  }
  const message = value instanceof Error ? value.message : String(value);
  return new AppError('unknown', message, { cause: value });
}

/** Throws an AppError('cancelled') if the signal is aborted. */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new AppError('cancelled', 'The operation was cancelled.');
}
