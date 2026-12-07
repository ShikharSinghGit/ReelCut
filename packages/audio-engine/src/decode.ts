import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny';
import { AppError, throwIfAborted, type JobOptions } from '@reelai/shared-types';
import { StreamingResampler } from './resample';

/** Analysis rate. 22.05 kHz keeps content up to about 11 kHz, which covers every band we measure. */
export const ANALYSIS_SAMPLE_RATE = 22_050;

export interface MonoPcm {
  samples: Float32Array;
  sampleRate: number;
}

/**
 * Decodes the primary audio track to mono at ANALYSIS_SAMPLE_RATE, one chunk at
 * a time. Peak memory is the mono output plus one decoded chunk, not the
 * full-rate multichannel signal. Works in workers. Throws 'not-decodable' when
 * this environment has no decoder for the codec, so the caller can fall back
 * to the Web Audio API on the main thread.
 */
export async function decodeToMono(file: Blob, options: JobOptions = {}): Promise<MonoPcm> {
  const { signal, onProgress } = options;
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new AppError('corrupt-media', 'The file has no audio track.');
    if (!(await track.canDecode())) {
      throw new AppError('not-decodable', `No decoder for ${track.codec ?? 'this audio codec'} is available here.`);
    }
    const duration = await input.computeDuration();
    const resampler = new StreamingResampler(await track.getSampleRate(), ANALYSIS_SAMPLE_RATE);
    let mono = new Float32Array(0);
    let lastReport = 0;
    for await (const sample of new AudioSampleSink(track).samples()) {
      try {
        throwIfAborted(signal);
        const frames = sample.numberOfFrames;
        const channels = sample.numberOfChannels;
        if (mono.length < frames) mono = new Float32Array(frames);
        const plane = new Float32Array(frames);
        mono.fill(0, 0, frames);
        for (let c = 0; c < channels; c++) {
          sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
          for (let i = 0; i < frames; i++) mono[i]! += plane[i]! / channels;
        }
        resampler.push(mono.subarray(0, frames).slice());
        const done = duration > 0 ? (sample.timestamp + sample.duration) / duration : null;
        if (done !== null && done - lastReport > 0.02) {
          lastReport = done;
          onProgress?.({ fraction: Math.min(1, done), stage: 'Decoding audio' });
        }
      } finally {
        sample.close();
      }
    }
    const samples = resampler.finish();
    if (samples.length === 0) throw new AppError('corrupt-media', 'The audio track contains no samples.');
    return { samples, sampleRate: ANALYSIS_SAMPLE_RATE };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('not-decodable', 'The audio could not be decoded here.', { cause: error });
  } finally {
    input.dispose();
  }
}
