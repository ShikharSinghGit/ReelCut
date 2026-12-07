import {
  outputDimensions,
  RESOLUTION_PRESETS,
  type DeviceCapabilities,
  type ResolutionPreset,
} from '@reelai/shared-types';

// High profile, level 5.1 covers up to 4K at 30 fps.
const H264_CODEC = 'avc1.640033';
const HEVC_CODEC = 'hvc1.1.6.L153.B0';

async function encoderSupported(codec: string, width: number, height: number): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  try {
    const result = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate: 8_000_000, framerate: 30 });
    return result.supported === true;
  } catch {
    return false;
  }
}

async function opfsAvailable(): Promise<boolean> {
  try {
    if (!navigator.storage?.getDirectory) return false;
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

/**
 * Highest export resolution to offer. Without a hardware encoder, export uses
 * FFmpeg.wasm (software x264 in a 32-bit wasm heap), where 4K frames exhaust memory
 * on most devices. Low-memory devices are capped further.
 */
export function pickMaxExportResolution(
  h264: Partial<Record<ResolutionPreset, boolean>>,
  deviceMemoryGb: number | null,
): ResolutionPreset {
  const softwareCap: ResolutionPreset = deviceMemoryGb !== null && deviceMemoryGb < 4 ? '720p' : '1080p';
  let max: ResolutionPreset = softwareCap;
  for (const preset of RESOLUTION_PRESETS) {
    if (h264[preset] && RESOLUTION_PRESETS.indexOf(preset) > RESOLUTION_PRESETS.indexOf(max)) max = preset;
  }
  return max;
}

/** Detects browser and device features. Run once per session and cache the result. */
export async function detectCapabilities(): Promise<DeviceCapabilities> {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const deviceMemoryGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const h264: Partial<Record<ResolutionPreset, boolean>> = {};
  await Promise.all(
    RESOLUTION_PRESETS.map(async (preset) => {
      // Test the landscape size. Encoders that take 16:9 at this size also take 9:16.
      const { width, height } = outputDimensions('16:9', preset);
      h264[preset] = await encoderSupported(H264_CODEC, width, height);
    }),
  );
  const hd = outputDimensions('16:9', '1080p');
  return {
    webCodecs: typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined',
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
    opfs: await opfsAvailable(),
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    deviceMemoryGb,
    hardwareConcurrency: nav.hardwareConcurrency || 2,
    maxExportResolution: pickMaxExportResolution(h264, deviceMemoryGb),
    h264Encode: h264,
    hevcEncode: await encoderSupported(HEVC_CODEC, hd.width, hd.height),
  };
}
