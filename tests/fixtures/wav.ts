/** Builds a valid 16-bit PCM WAV file containing a sine tone. */
export function createWav({ seconds = 1, sampleRate = 44_100, channels = 2, frequency = 440 } = {}): Uint8Array {
  const frames = Math.round(seconds * sampleRate);
  const dataBytes = frames * channels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < frames; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 0x3fff);
    for (let c = 0; c < channels; c++) view.setInt16(44 + (i * channels + c) * 2, sample, true);
  }
  return new Uint8Array(buffer);
}

export function bytesWithHeader(header: number[] | string, total = 64): Uint8Array {
  const bytes = new Uint8Array(total);
  const values = typeof header === 'string' ? [...header].map((c) => c.charCodeAt(0)) : header;
  bytes.set(values);
  return bytes;
}
