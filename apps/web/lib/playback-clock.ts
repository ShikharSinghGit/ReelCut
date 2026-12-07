type Listener = (time: number) => void;

/**
 * Shared playback position for the preview, the timeline playhead and the shot
 * list. Listeners are called from the preview's animation frame and update the
 * DOM directly. Playback never goes through React state, so the timeline and
 * the shot list do not re-render on every frame.
 */
export class PlaybackClock {
  private listeners = new Set<Listener>();
  private seekListeners = new Set<Listener>();
  time = 0;
  duration = 0;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.time);
    return () => this.listeners.delete(listener);
  }

  /** Called by the preview as it plays. */
  publish(time: number): void {
    this.time = time;
    for (const l of this.listeners) l(time);
  }

  /** Requests a jump, for example from a click on the timeline. The preview performs it. */
  seek(time: number): void {
    const t = Math.min(Math.max(0, time), this.duration || time);
    for (const l of this.seekListeners) l(t);
    this.publish(t);
  }

  onSeek(listener: Listener): () => void {
    this.seekListeners.add(listener);
    return () => this.seekListeners.delete(listener);
  }
}
