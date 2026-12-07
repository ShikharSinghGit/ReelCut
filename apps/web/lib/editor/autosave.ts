import { toAppError, type Timeline } from '@reelai/shared-types';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error' | 'conflict';

export interface SaveState {
  status: SaveStatus;
  message: string | null;
  savedAt: number | null;
}

/**
 * Saves the timeline shortly after the last change. Saves never overlap: a
 * change made during a save is saved right after it. A conflict (the project
 * changed in another tab) stops autosave until the page is reloaded, so
 * neither copy is silently overwritten.
 */
export class Autosaver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: { timeline: Timeline; edits: number } | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly save: (timeline: Timeline, edits: number) => Promise<void>,
    private readonly onState: (state: SaveState) => void,
    private readonly delayMs = 600,
  ) {}

  /** Queues the latest timeline. `edits` is how many changes it adds since the last call. */
  schedule(timeline: Timeline, edits = 1): void {
    if (this.stopped) return;
    this.pending = { timeline, edits: (this.pending?.edits ?? 0) + edits };
    this.onState({ status: 'pending', message: null, savedAt: null });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  get hasUnsaved(): boolean {
    return this.pending !== null || this.running !== null;
  }

  /** Saves now. Resolves when everything queued so far is stored. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    while (this.running) await this.running;
    const job = this.pending;
    if (!job || this.stopped) return;
    this.pending = null;
    this.onState({ status: 'saving', message: null, savedAt: null });
    this.running = (async () => {
      try {
        await this.save(job.timeline, job.edits);
        if (!this.pending) this.onState({ status: 'saved', message: null, savedAt: Date.now() });
      } catch (error) {
        const e = toAppError(error);
        if (e.code === 'conflict' || e.code === 'not-found') {
          this.stopped = true;
          this.onState({ status: 'conflict', message: e.message, savedAt: null });
        } else {
          // Keep the edit so the next change, or a retry, saves it.
          this.pending = { timeline: this.pending?.timeline ?? job.timeline, edits: job.edits + (this.pending?.edits ?? 0) };
          this.onState({ status: 'error', message: e.message, savedAt: null });
        }
      } finally {
        this.running = null;
      }
    })();
    await this.running;
  }

  retry(): void {
    if (this.pending) void this.flush();
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.stopped = true;
  }
}
