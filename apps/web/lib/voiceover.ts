import { AppError } from '@reelai/shared-types';

/**
 * Voiceover recording with the microphone. Audio never leaves the device:
 * MediaRecorder captures it, and the result is converted to a mono 16-bit WAV
 * before import. MediaRecorder's WebM and MP4 files often have no seek index or
 * duration, and the preview seeks constantly; WAV is always seekable and
 * decodes everywhere, including the export workers.
 */

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];

export function canRecordVoiceover(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

export interface VoiceRecording {
  /** Level of the input, 0 to 1, for a meter. Call each animation frame. */
  level(): number;
  /** Seconds recorded so far. */
  elapsed(): number;
  /** Stops and returns the recording as a WAV file. */
  stop(): Promise<File>;
  /** Stops and discards the recording. */
  cancel(): void;
}

export async function startVoiceRecording(name: string): Promise<VoiceRecording> {
  if (!canRecordVoiceover()) throw new AppError('not-decodable', 'This browser cannot record audio.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
    throw new AppError(
      'unknown',
      denied ? 'Microphone access was blocked. Allow it in the browser’s site settings to record a voiceover.' : 'No microphone was found.',
      { cause: error },
    );
  }
  const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const started = performance.now();
  recorder.start(250);

  const release = () => {
    for (const track of stream.getTracks()) track.stop();
    void audio.close().catch(() => undefined);
  };

  return {
    level() {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += v * v;
      return Math.min(1, Math.sqrt(sum / samples.length) * 4);
    },
    elapsed: () => (performance.now() - started) / 1000,
    stop: () =>
      new Promise<File>((resolve, reject) => {
        recorder.onstop = async () => {
          release();
          try {
            const raw = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            if (raw.size === 0) throw new AppError('corrupt-media', 'Nothing was recorded.');
            const decoder = new AudioContext();
            const buffer = await decoder.decodeAudioData(await raw.arrayBuffer()).finally(() => void decoder.close().catch(() => undefined));
            if (buffer.duration < 0.2) throw new AppError('corrupt-media', 'The recording is too short.');
            resolve(new File([encodeWav(buffer)], `${name}.wav`, { type: 'audio/wav', lastModified: Date.now() }));
          } catch (error) {
            reject(error instanceof AppError ? error : new AppError('corrupt-media', 'The recording could not be read.', { cause: error }));
          }
        };
        recorder.stop();
      }),
    cancel() {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}

/** A mono 16-bit PCM WAV of an audio buffer (channels are averaged). */
export function encodeWav(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>): Blob {
  const { numberOfChannels: channels, length, sampleRate } = buffer;
  const data = new DataView(new ArrayBuffer(44 + length * 2));
  const text = (offset: number, s: string) => [...s].forEach((c, i) => data.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  data.setUint32(4, 36 + length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  text(36, 'data');
  data.setUint32(40, length * 2, true);
  const inputs = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < length; i++) {
    let v = 0;
    for (const ch of inputs) v += ch[i]!;
    v = Math.max(-1, Math.min(1, v / channels));
    data.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([data.buffer], { type: 'audio/wav' });
}
