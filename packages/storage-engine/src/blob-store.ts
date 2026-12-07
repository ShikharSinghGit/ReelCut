import { AppError, toAppError, type BlobLocation } from '@reelai/shared-types';
import type { ReelDb } from './db';

/** Stores large binary media. Keys are opaque strings (in practice, media ids). */
export interface BlobStore {
  readonly location: BlobLocation;
  put(key: string, blob: Blob): Promise<void>;
  /** Returns null when the blob is missing, e.g. after the browser evicted storage. */
  get(key: string): Promise<Blob | null>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

const OPFS_DIR = 'media';

/** Keys become file names, so only a safe character set is allowed. */
function assertSafeKey(key: string): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)) throw new AppError('unknown', `Invalid blob key "${key}".`);
}

/**
 * OPFS-backed store. Files are streamed to disk, so a 2 GB source never sits
 * in memory, and reads return a lazily read File.
 */
export class OpfsBlobStore implements BlobStore {
  readonly location = 'opfs' as const;

  private constructor(private readonly dir: FileSystemDirectoryHandle) {}

  static async open(): Promise<OpfsBlobStore> {
    const root = await navigator.storage.getDirectory();
    return new OpfsBlobStore(await root.getDirectoryHandle(OPFS_DIR, { create: true }));
  }

  async put(key: string, blob: Blob): Promise<void> {
    assertSafeKey(key);
    const handle = await this.dir.getFileHandle(key, { create: true });
    const writable = await handle.createWritable();
    try {
      await blob.stream().pipeTo(writable);
    } catch (error) {
      await writable.abort().catch(() => undefined);
      await this.delete(key).catch(() => undefined);
      throw toAppError(error);
    }
  }

  async get(key: string): Promise<Blob | null> {
    assertSafeKey(key);
    try {
      const handle = await this.dir.getFileHandle(key);
      return await handle.getFile();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return null;
      throw toAppError(error);
    }
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    try {
      await this.dir.removeEntry(key);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return;
      throw toAppError(error);
    }
  }
}

/** Fallback store in IndexedDB, for browsers without OPFS writable streams. */
export class IdbBlobStore implements BlobStore {
  readonly location = 'indexeddb' as const;

  constructor(private readonly db: ReelDb) {}

  async put(key: string, blob: Blob): Promise<void> {
    try {
      await this.db.put('blobs', blob, key);
    } catch (error) {
      throw toAppError(error);
    }
  }

  async get(key: string): Promise<Blob | null> {
    return (await this.db.get('blobs', key)) ?? null;
  }

  async has(key: string): Promise<boolean> {
    return (await this.db.getKey('blobs', key)) !== undefined;
  }

  async delete(key: string): Promise<void> {
    await this.db.delete('blobs', key);
  }
}

/**
 * Uses OPFS when the browser can actually write to it. Some browsers expose
 * getDirectory() but not createWritable() on the main thread, so a small
 * write is tried before OPFS is chosen.
 */
export async function createBlobStore(db: ReelDb): Promise<BlobStore> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function') {
      const store = await OpfsBlobStore.open();
      const probeKey = '__probe__';
      await store.put(probeKey, new Blob([new Uint8Array([1])]));
      await store.delete(probeKey);
      return store;
    }
  } catch {
    // Fall through to IndexedDB.
  }
  return new IdbBlobStore(db);
}
