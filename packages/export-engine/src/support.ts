import { canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { MEDIABUNNY_VIDEO_CODEC, type EncoderSupport } from './settings';
import { outputDimensions, RESOLUTION_PRESETS, type AspectRatio, type ResolutionPreset, type VideoCodecId } from '@reelai/shared-types';

const CODECS: VideoCodecId[] = ['h264', 'hevc', 'vp9', 'av1'];

async function safely(check: () => Promise<boolean>): Promise<boolean> {
  try {
    return await check();
  } catch {
    return false;
  }
}

/**
 * Asks the browser, codec by codec and resolution by resolution at the
 * project's aspect ratio, what it can encode. Nothing is inferred from the
 * user agent. The FFmpeg.wasm engine is capped at 1080p (720p with under
 * 4 GB of device memory), because software x264 in a 32-bit heap runs out of
 * memory above that.
 */
export async function detectEncoderSupport(aspect: AspectRatio, deviceMemoryGb: number | null): Promise<EncoderSupport> {
  const webcodecs = typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
  const video = Object.fromEntries(CODECS.map((c) => [c, [] as ResolutionPreset[]])) as Record<VideoCodecId, ResolutionPreset[]>;
  if (webcodecs) {
    await Promise.all(
      CODECS.flatMap((codec) =>
        RESOLUTION_PRESETS.map(async (preset) => {
          const { width, height } = outputDimensions(aspect, preset);
          if (await safely(() => canEncodeVideo(MEDIABUNNY_VIDEO_CODEC[codec], { width, height, bitrate: 8_000_000 }))) video[codec].push(preset);
        }),
      ),
    );
    for (const codec of CODECS) video[codec].sort((a, b) => RESOLUTION_PRESETS.indexOf(a) - RESOLUTION_PRESETS.indexOf(b));
  }
  const audioEncoder = typeof AudioEncoder !== 'undefined';
  const audio = {
    aac: audioEncoder && (await safely(() => canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48_000 }))),
    opus: audioEncoder && (await safely(() => canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: 48_000 }))),
  };
  return {
    webcodecs: { available: webcodecs, video, audio },
    ffmpeg: { available: typeof WebAssembly === 'object', maxResolution: deviceMemoryGb !== null && deviceMemoryGb < 4 ? '720p' : '1080p' },
  };
}
