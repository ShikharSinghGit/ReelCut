import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Synthesises speech as a 16-bit WAV with the system's text-to-speech
 * (macOS `say`, or `espeak-ng` on Linux), so no recorded voice is committed.
 * Returns null when neither is installed; tests that need it then skip.
 */
export function synthesizeSpeech(text: string): Buffer | null {
  const dir = mkdtempSync(path.join(tmpdir(), 'reelai-speech-'));
  try {
    const wav = path.join(dir, 'speech.wav');
    if (process.platform === 'darwin') {
      const aiff = path.join(dir, 'speech.aiff');
      if (spawnSync('say', ['-o', aiff, text]).status !== 0) return null;
      if (spawnSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@22050', aiff, wav]).status !== 0) return null;
    } else if (spawnSync('espeak-ng', ['-w', wav, text]).status !== 0) {
      return null;
    }
    return readFileSync(wav);
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
