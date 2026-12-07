import { scaledStyle, type CaptionTemplate } from '@reelai/effects-library';
import { constant, identityTransform, type ClipId, type TextClip } from '@reelai/shared-types';

/** A recognised word, in timeline seconds. */
export interface Word {
  text: string;
  start: number;
  end: number;
}

/** What Whisper returns for one window with `return_timestamps: 'word'`. */
export interface AsrChunk {
  text: string;
  timestamp: [number, number | null];
}

/** Non-speech markers and sound descriptions Whisper writes instead of words. */
const NON_SPEECH = /^[[(♪*].*[\])♪*]?$|^\s*$|^♪+$/;

/**
 * Turns one window's word chunks into timeline words: shifts them by the
 * window's start, fills a missing end time, keeps times increasing, and drops
 * non-speech markers such as "[BLANK_AUDIO]" and "(music)".
 */
export function wordsFromChunks(chunks: readonly AsrChunk[], offset: number): Word[] {
  const out: Word[] = [];
  chunks.forEach((c, i) => {
    const text = c.text.trim();
    if (!text || NON_SPEECH.test(text)) return;
    const start = offset + Math.max(0, c.timestamp[0]);
    const nextStart = chunks[i + 1]?.timestamp[0];
    const rawEnd = c.timestamp[1] ?? (nextStart !== undefined ? nextStart : c.timestamp[0] + 0.4);
    const prevEnd = out.at(-1)?.end ?? 0;
    const s = Math.max(start, prevEnd);
    out.push({ text, start: s, end: Math.max(s + 0.05, offset + rawEnd) });
  });
  return out;
}

/**
 * Whisper sometimes repeats a phrase over silence or music. Runs of the same
 * one-to-four-word phrase repeated three times or more are cut to one.
 */
export function dropRepeats(words: readonly Word[]): Word[] {
  const out = [...words];
  const norm = (w: Word) => w.text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  for (let n = 1; n <= 4; n++) {
    for (let i = 0; i + n * 3 <= out.length; i++) {
      const phrase = out.slice(i, i + n).map(norm).join(' ');
      let reps = 1;
      while (i + n * (reps + 1) <= out.length && out.slice(i + n * reps, i + n * (reps + 1)).map(norm).join(' ') === phrase) reps += 1;
      if (reps >= 3) out.splice(i + n, n * (reps - 1));
    }
  }
  return out;
}

/** Window plan for long audio: 30 s windows with 5 s of overlap. */
export const WINDOW_SEC = 30;
export const WINDOW_OVERLAP_SEC = 5;

export function windows(durationSec: number): { start: number; end: number }[] {
  const step = WINDOW_SEC - WINDOW_OVERLAP_SEC;
  const out: { start: number; end: number }[] = [];
  for (let s = 0; s < durationSec; s += step) {
    out.push({ start: s, end: Math.min(durationSec, s + WINDOW_SEC) });
    if (s + WINDOW_SEC >= durationSec) break;
  }
  return out.length ? out : [{ start: 0, end: durationSec }];
}

/**
 * Joins overlapping windows. In each overlap the words of the later window are
 * kept from the middle of the overlap on, and the earlier window's from
 * before it, so no word is lost or doubled at a boundary.
 */
export function mergeWindows(parts: readonly { start: number; end: number; words: Word[] }[]): Word[] {
  const out: Word[] = [];
  parts.forEach((p, i) => {
    const next = parts[i + 1];
    const from = i === 0 ? -Infinity : (p.start + parts[i - 1]!.end) / 2;
    const to = next ? (next.start + p.end) / 2 : Infinity;
    for (const w of p.words) if (w.start >= from && w.start < to) out.push(w);
  });
  return out;
}

export interface CaptionLine {
  start: number;
  end: number;
  text: string;
  words: Word[];
}

export interface GroupOptions {
  maxChars: number;
  maxLines: number;
  /** Longest a caption stays up. */
  maxDuration?: number;
  /** A pause longer than this starts a new caption. */
  pauseBreak?: number;
  /** Shortest a caption stays up, if the next one allows. */
  minDuration?: number;
}

/**
 * Groups words into captions that fit the template's line length, breaking
 * at pauses, at the end of sentences and when a caption would stay up too long.
 */
export function groupCaptions(words: readonly Word[], opts: GroupOptions): CaptionLine[] {
  const maxDuration = opts.maxDuration ?? 3.2;
  const pauseBreak = opts.pauseBreak ?? 0.6;
  const minDuration = opts.minDuration ?? 0.7;
  const limit = opts.maxChars * opts.maxLines;
  const groups: Word[][] = [];
  let cur: Word[] = [];
  const chars = (ws: Word[]) => ws.map((w) => w.text).join(' ').length;
  for (const w of words) {
    const prev = cur.at(-1);
    const breakHere =
      prev !== undefined &&
      (w.start - prev.end > pauseBreak ||
        chars([...cur, w]) > limit ||
        w.end - cur[0]!.start > maxDuration ||
        (/[.?!…]$/.test(prev.text) && cur.length >= 2));
    if (breakHere) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);
  return groups.map((g, i) => {
    const next = groups[i + 1]?.[0]?.start ?? Infinity;
    const start = g[0]!.start;
    let end = Math.min(next, g.at(-1)!.end + 0.15);
    if (end - start < minDuration) end = Math.min(next, start + minDuration);
    return { start, end: Math.max(end, start + 0.1), text: g.map((w) => w.text).join(' '), words: g };
  });
}

/** Caption clips for a text track, styled by a template at the output size. */
export function captionClips(lines: readonly CaptionLine[], template: CaptionTemplate, width: number, height: number, newId: () => string): TextClip[] {
  const style = scaledStyle(template, width, height);
  return lines.map((line) => {
    const transform = identityTransform();
    transform.y = constant(Math.round(template.positionY * height));
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return {
      id: newId() as ClipId,
      kind: 'text',
      start: r(line.start),
      duration: r(line.end - line.start),
      transform,
      blendMode: 'normal',
      effects: [],
      transitionIn: null,
      aiDecisionId: null,
      text: line.text,
      style,
      animationPresetId: template.animation,
      templateId: template.id,
      words: line.words.map((w) => ({ text: w.text, start: r(w.start - line.start), end: r(w.end - line.start) })),
    };
  });
}
