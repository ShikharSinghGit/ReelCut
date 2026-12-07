import { ANALYSIS_SAMPLE_RATE } from './decode';
import { resample } from './resample';

/**
 * Averages channels to mono and resamples to the analysis rate. Used when the
 * browser's Web Audio API decoded the file on the main thread (the fallback for
 * codecs that mediabunny cannot decode in a worker).
 */
export function downmixAndResample(channels: Float32Array[], inputRate: number, outputRate = ANALYSIS_SAMPLE_RATE): Float32Array {
  const length = channels[0]?.length ?? 0;
  const mono = new Float32Array(length);
  for (const channel of channels) for (let i = 0; i < length; i++) mono[i]! += channel[i]! / channels.length;
  return resample(mono, inputRate, outputRate);
}
