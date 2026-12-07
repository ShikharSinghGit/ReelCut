interface Entry<T> {
  state: T;
  /** What produced this state, for "Undo split clip". */
  label: string;
  /** Changes with the same key in quick succession merge into one undo step. */
  key: string | null;
  at: number;
}

export interface HistoryOptions {
  /** Most undo steps kept. */
  limit?: number;
  /** Window in which same-key changes merge. */
  coalesceMs?: number;
  now?: () => number;
}

/**
 * Undo and redo over immutable states. States share unchanged parts, so a
 * deep history costs little memory. A slider drag sends many changes with the
 * same key; they merge into one step, so one undo reverts the whole drag.
 */
export class History<T> {
  private past: Entry<T>[] = [];
  private future: Entry<T>[] = [];
  private current: Entry<T>;
  private readonly limit: number;
  private readonly coalesceMs: number;
  private readonly now: () => number;

  constructor(initial: T, options: HistoryOptions = {}) {
    this.limit = options.limit ?? 200;
    this.coalesceMs = options.coalesceMs ?? 1000;
    this.now = options.now ?? (() => Date.now());
    this.current = { state: initial, label: 'Open', key: null, at: 0 };
  }

  get present(): T {
    return this.current.state;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Label of the change an undo would revert. */
  get undoLabel(): string | null {
    return this.past.length ? this.current.label : null;
  }

  get redoLabel(): string | null {
    return this.future[this.future.length - 1]?.label ?? null;
  }

  /** Records a new state. Returns false when nothing changed. */
  push(state: T, label: string, key: string | null = null): boolean {
    if (state === this.current.state) return false;
    const at = this.now();
    if (key !== null && this.current.key === key && at - this.current.at <= this.coalesceMs && this.past.length > 0) {
      this.current = { state, label, key, at };
      this.future = [];
      return true;
    }
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.current = { state, label, key, at };
    this.future = [];
    return true;
  }

  undo(): T | null {
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push({ ...this.current, key: null });
    this.current = { ...previous, key: null };
    return this.current.state;
  }

  redo(): T | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push({ ...this.current, key: null });
    this.current = next;
    return this.current.state;
  }

  /** Ends any merge in progress, so the next change starts a new step. */
  seal(): void {
    this.current = { ...this.current, key: null };
  }

  /** Replaces everything, for example after the project is reloaded. */
  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.current = { state, label: 'Open', key: null, at: 0 };
  }
}
