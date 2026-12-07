import type { ContainerFormat, MediaKind } from '@reelai/shared-types';

export interface SniffResult {
  container: ContainerFormat;
  /** Kind implied by the container. MP4-family files may hold audio only; probing decides. */
  likelyKind: MediaKind;
  mimeType: string;
}

/** Bytes needed by sniffContainer. */
export const SNIFF_BYTES = 64;

const ascii = (bytes: Uint8Array, offset: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

/**
 * Identifies a media container from its first bytes. The file extension and the
 * browser-reported MIME type are ignored: both are under the uploader's control.
 * Returns null for anything that is not a supported audio or video container.
 */
export function sniffContainer(bytes: Uint8Array): SniffResult | null {
  if (bytes.length < 12) return null;

  // ISO BMFF (MP4, MOV, M4A): a box size, then 'ftyp', then the major brand.
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (brand === 'qt  ') return { container: 'mov', likelyKind: 'video', mimeType: 'video/quicktime' };
    if (brand === 'M4A ' || brand === 'M4B ') return { container: 'm4a', likelyKind: 'audio', mimeType: 'audio/mp4' };
    return { container: 'mp4', likelyKind: 'video', mimeType: 'video/mp4' };
  }
  // Older QuickTime files can start with other top-level atoms.
  const atom = ascii(bytes, 4, 4);
  if (atom === 'moov' || atom === 'mdat' || atom === 'wide' || atom === 'free') {
    return { container: 'mov', likelyKind: 'video', mimeType: 'video/quicktime' };
  }

  // EBML header: WebM or Matroska. The DocType string says which.
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const header = ascii(bytes, 0, Math.min(bytes.length, SNIFF_BYTES));
    if (header.includes('webm')) return { container: 'webm', likelyKind: 'video', mimeType: 'video/webm' };
    return { container: 'matroska', likelyKind: 'video', mimeType: 'video/x-matroska' };
  }

  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') {
    return { container: 'wav', likelyKind: 'audio', mimeType: 'audio/wav' };
  }
  if (ascii(bytes, 0, 4) === 'OggS') return { container: 'ogg', likelyKind: 'audio', mimeType: 'audio/ogg' };
  if (ascii(bytes, 0, 4) === 'fLaC') return { container: 'flac', likelyKind: 'audio', mimeType: 'audio/flac' };
  if (ascii(bytes, 0, 3) === 'ID3') return { container: 'mp3', likelyKind: 'audio', mimeType: 'audio/mpeg' };

  const b0 = bytes[0] ?? 0;
  const b1 = bytes[1] ?? 0;
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0) {
    // Frame sync. Layer bits 00 with MPEG-4/2 id means ADTS AAC; otherwise an MPEG audio frame.
    const layer = (b1 >> 1) & 0x03;
    if (layer === 0) return { container: 'aac', likelyKind: 'audio', mimeType: 'audio/aac' };
    return { container: 'mp3', likelyKind: 'audio', mimeType: 'audio/mpeg' };
  }
  return null;
}
