import { DEFAULT_MEDIA_LIMITS } from '@reelai/shared-types';
import { captureThumbnail } from '@reelai/video-engine';
import type { ImportDeps } from './import-pipeline';
import { getProbeClient } from './probe-client';

/** Browser implementations of the import pipeline's dependencies. */
export const browserImportDeps: ImportDeps = {
  limits: DEFAULT_MEDIA_LIMITS,
  probe: (file, signal) => getProbeClient().probe(file, signal),
  thumbnail: (file, metadata, signal) =>
    captureThumbnail(file, { atSec: Math.min(1, metadata.durationSec / 3), maxWidth: 480, signal }),
};
