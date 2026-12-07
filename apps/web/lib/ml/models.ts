import { modelInfo, MODELS } from '@reelai/ml-engine';

/**
 * Consent and cache bookkeeping for on-device models. Consent is asked per
 * model before its first download and remembered in this browser. Downloaded
 * files live in the browser's Cache Storage ("transformers-cache"), and
 * deleting a model removes them and forgets the consent.
 */
const CACHE = 'transformers-cache';
const consentKey = (id: string) => `reelai.modelConsent.${id}`;

export function hasConsent(modelId: string): boolean {
  try {
    return localStorage.getItem(consentKey(modelId)) !== null;
  } catch {
    return false;
  }
}

export function giveConsent(modelId: string): void {
  try {
    localStorage.setItem(consentKey(modelId), String(Date.now()));
  } catch {
    // Private mode: the dialog will ask again next time.
  }
}

async function cachedKeys(): Promise<string[]> {
  if (typeof caches === 'undefined') return [];
  try {
    const cache = await caches.open(CACHE);
    return (await cache.keys()).map((r) => r.url);
  } catch {
    return [];
  }
}

export interface ModelStatus {
  id: string;
  downloaded: boolean;
  /** Bytes cached for this model, when the browser reports sizes. */
  bytes: number | null;
}

export async function modelStatuses(): Promise<ModelStatus[]> {
  const keys = await cachedKeys();
  return Promise.all(
    MODELS.map(async (m) => {
      const mine = keys.filter((k) => k.includes(`/${m.repo}/`));
      let bytes: number | null = null;
      if (mine.length && typeof caches !== 'undefined') {
        const cache = await caches.open(CACHE);
        bytes = 0;
        for (const k of mine) {
          const len = (await cache.match(k))?.headers.get('content-length');
          if (len) bytes += Number(len);
        }
      }
      return { id: m.id, downloaded: mine.some((k) => k.endsWith('.onnx')), bytes };
    }),
  );
}

export async function deleteModel(modelId: string): Promise<void> {
  const { repo } = modelInfo(modelId);
  try {
    localStorage.removeItem(consentKey(modelId));
  } catch {
    // Ignore.
  }
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(CACHE);
  for (const req of await cache.keys()) if (req.url.includes(`/${repo}/`)) await cache.delete(req);
}
