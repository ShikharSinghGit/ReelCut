import { CAPTION_FONTS } from '@reelai/effects-library';

let loading: Promise<void> | null = null;

/**
 * Loads the bundled caption fonts into the current page or worker, once.
 * Text drawn before this resolves would use a fallback font, so renderers
 * await it. Failures are tolerated: text then falls back to system fonts.
 */
export function ensureFonts(base = '/fonts'): Promise<void> {
  loading ??= (async () => {
    const scope = globalThis as unknown as { fonts?: FontFaceSet; document?: Document };
    const set = scope.document?.fonts ?? scope.fonts;
    if (!set || typeof FontFace === 'undefined') return;
    await Promise.all(
      CAPTION_FONTS.map(async (f) => {
        try {
          const face = new FontFace(f.family, `url(${base}/${f.file})`, { weight: '100 900' });
          await face.load();
          set.add(face);
        } catch {
          // The fallback font is used.
        }
      }),
    );
  })();
  return loading;
}
