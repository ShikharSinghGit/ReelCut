import { captionTemplate } from '@reelai/effects-library';
import { mixAudio, type Pcm } from '@reelai/export-engine';
import { captionClips, groupCaptions, modelInfo, type Word } from '@reelai/ml-engine';
import { AppError, type MediaAsset, type MediaId, type Timeline } from '@reelai/shared-types';
import { setCaptions, timelineDuration } from '@reelai/timeline-engine';
import { getServices } from '../services';
import type { MlClient, MlProgress } from './client';

export type SpeechSource = 'mix' | 'clips';

const SAMPLE_RATE = 16_000;

/**
 * The timeline's sound as 16 kHz mono, the format Whisper expects. `mix` is
 * what the viewer hears; `clips` is the video clips' own sound, including
 * clips that are muted under music (the usual case for AI edits), without
 * music tracks.
 */
export async function speechAudio(timeline: Timeline, source: SpeechSource, signal?: AbortSignal): Promise<Float32Array> {
  const { repo } = await getServices();
  let tl = timeline;
  if (source === 'clips') {
    tl = {
      ...timeline,
      tracks: timeline.tracks
        .filter((t) => t.kind === 'video' || t.kind === 'overlay')
        .map((t) => ({ ...t, muted: false, clips: t.clips.map((c) => (c.kind === 'media' ? { ...c, muted: false } : c)) })),
    };
  }
  const decoded = new Map<MediaId, Promise<AudioBuffer | null>>();
  const getPcm = async (id: MediaId): Promise<Pcm | null> => {
    let p = decoded.get(id);
    if (!p) {
      p = repo
        .getMediaBlob(id)
        .then((b) => (b ? b.arrayBuffer() : null))
        .then((buf) => (buf ? new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(buf) : null))
        .catch(() => null);
      decoded.set(id, p);
    }
    const buffer = await p;
    return buffer ? { channels: [buffer.getChannelData(0), ...(buffer.numberOfChannels > 1 ? [buffer.getChannelData(1)] : [])], sampleRate: buffer.sampleRate, start: 0 } : null;
  };
  const { channels } = await mixAudio({ timeline: tl, sampleRate: SAMPLE_RATE, getPcm, signal });
  const mono = new Float32Array(channels[0].length);
  for (let i = 0; i < mono.length; i++) mono[i] = (channels[0][i]! + channels[1][i]!) / 2;
  return mono;
}

/** True when the audio is silent enough that transcribing it is pointless. */
export function isSilent(audio: Float32Array): boolean {
  let peak = 0;
  for (let i = 0; i < audio.length; i += 8) peak = Math.max(peak, Math.abs(audio[i]!));
  return peak < 0.01;
}

export interface CaptionResult {
  timeline: Timeline;
  words: Word[];
  captions: number;
}

/**
 * Transcribes the edit on this device and returns the timeline with a
 * captions track built from the words, styled by a template.
 */
export async function generateCaptions(opts: {
  ml: MlClient;
  timeline: Timeline;
  media: readonly MediaAsset[];
  modelId: string;
  source: SpeechSource;
  language: string | null;
  templateId: string;
  output: { width: number; height: number };
  signal?: AbortSignal;
  onProgress?: (p: MlProgress & { phase: 'audio' | 'model' | 'transcribe' }) => void;
}): Promise<CaptionResult> {
  const report = opts.onProgress ?? (() => undefined);
  if (timelineDuration(opts.timeline) <= 0) throw new AppError('invalid-edit', 'The timeline is empty.');
  report({ phase: 'audio', stage: 'work', fraction: 0, detail: 'Preparing the sound' });
  const audio = await speechAudio(opts.timeline, opts.source, opts.signal);
  if (isSilent(audio)) {
    throw new AppError('invalid-edit', opts.source === 'mix' ? 'The edit is silent, so there is nothing to caption. Try "Video clips\' own sound".' : 'The video clips have no sound to caption.');
  }
  await opts.ml.load(opts.modelId, (p) => report({ ...p, phase: 'model' }), opts.signal);
  const words = await opts.ml.transcribe(opts.modelId, audio, modelInfo(opts.modelId).multilingual ? opts.language : null, (p) => report({ ...p, phase: 'transcribe' }), opts.signal);
  if (words.length === 0) throw new AppError('invalid-edit', 'No speech was recognised. If the voice is quiet under music, try "Video clips\' own sound".');
  const template = captionTemplate(opts.templateId);
  const lines = groupCaptions(words, { maxChars: template.maxChars, maxLines: template.maxLines });
  const clips = captionClips(lines, template, opts.output.width, opts.output.height, () => globalThis.crypto.randomUUID());
  return { timeline: setCaptions(opts.timeline, clips), words, captions: clips.length };
}
