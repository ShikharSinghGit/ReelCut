export interface StorageUsage {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  /** True when the browser has agreed not to evict this site's data automatically. */
  persisted: boolean;
}

/** Fraction of quota at which the UI starts warning. */
export const STORAGE_WARNING_THRESHOLD = 0.8;

export async function getStorageUsage(): Promise<StorageUsage> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage?.estimate) return { supported: false, usageBytes: 0, quotaBytes: 0, persisted: false };
  const [estimate, persisted] = await Promise.all([
    storage.estimate(),
    storage.persisted ? storage.persisted() : Promise.resolve(false),
  ]);
  return {
    supported: true,
    usageBytes: estimate.usage ?? 0,
    quotaBytes: estimate.quota ?? 0,
    persisted,
  };
}

/**
 * Asks the browser to keep this site's data under storage pressure. Browsers
 * may refuse or decide on their own (Chrome uses engagement heuristics), so the
 * result is only a hint and the UI must still warn that storage is not permanent.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
