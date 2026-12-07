import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { AppError, type AudioAnalysis, type ExportId, type ExportRecord, type MediaAsset, type MediaId, type Project, type ProjectId, type ProjectSnapshot, type VideoAnalysis } from '@reelai/shared-types';

export const DB_NAME = 'reelai-studio';
export const DB_VERSION = 2;

export interface ReelDbSchema extends DBSchema {
  projects: { key: ProjectId; value: Project; indexes: { 'by-updated': number } };
  media: { key: MediaId; value: MediaAsset; indexes: { 'by-project': ProjectId } };
  /** Media bytes, used only when OPFS is unavailable. */
  blobs: { key: string; value: Blob };
  thumbnails: { key: string; value: Blob };
  snapshots: { key: [ProjectId, number]; value: ProjectSnapshot; indexes: { 'by-project': ProjectId } };
  exports: { key: ExportId; value: ExportRecord; indexes: { 'by-created': number; 'by-project': ProjectId } };
  /** Added in v2. Analyses are derived data: safe to delete, and recomputed when analyzerVersion changes. */
  audioAnalyses: { key: MediaId; value: AudioAnalysis };
  videoAnalyses: { key: MediaId; value: VideoAnalysis };
}

export type ReelDb = IDBPDatabase<ReelDbSchema>;

export const OPEN_TIMEOUT_MS = 15_000;

/**
 * Opens the database. Each schema change gets a new version and an upgrade
 * step. Existing steps are never edited, so any old database can be upgraded.
 *
 * Opening never hangs silently: if another tab holds an older version open
 * and will not let go, or the browser does not answer within 15 s, the
 * promise rejects with a message that says what to do.
 */
export function openReelDb(name: string = DB_NAME, version: number = DB_VERSION, timeoutMs = OPEN_TIMEOUT_MS): Promise<ReelDb> {
  return guardOpen((onBlocked) => openWithUpgrades(name, version, onBlocked), timeoutMs);
}

/**
 * Runs an open that may be blocked by another tab or never answer, and turns
 * both into clear errors. A connection that arrives after giving up is closed.
 */
export function guardOpen<T extends { close(): void }>(open: (onBlocked: () => void) => Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AppError('storage-unavailable', message));
    };
    const timer = setTimeout(
      () => fail('Local storage did not open in time. Close other ReelAI Studio tabs and reload. If it persists, restart the browser.'),
      timeoutMs,
    );
    open(() => fail('ReelAI Studio is open in another tab that uses an older version of its storage. Close the other ReelAI Studio tabs, then reload this page.')).then(
      (db) => {
        if (settled) {
          // Opened after we gave up: release it so the next attempt is not blocked by us.
          db.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      },
      (error: unknown) => fail(error instanceof Error ? `Local storage could not be opened (${error.message}).` : 'Local storage could not be opened.'),
    );
  });
}

function openWithUpgrades(name: string, version: number, onBlocked: () => void): Promise<ReelDb> {
  return openDB<ReelDbSchema>(name, version, {
    blocked: onBlocked,
    upgrade(db, oldVersion, newVersion) {
      const target = newVersion ?? version;
      if (oldVersion < 1) {
        db.createObjectStore('projects', { keyPath: 'id' }).createIndex('by-updated', 'updatedAt');
        db.createObjectStore('media', { keyPath: 'id' }).createIndex('by-project', 'projectId');
        db.createObjectStore('blobs');
        db.createObjectStore('thumbnails');
        db.createObjectStore('snapshots', { keyPath: ['projectId', 'revision'] }).createIndex('by-project', 'projectId');
        const exports = db.createObjectStore('exports', { keyPath: 'id' });
        exports.createIndex('by-created', 'createdAt');
        exports.createIndex('by-project', 'projectId');
      }
      if (oldVersion < 2 && target >= 2) {
        db.createObjectStore('audioAnalyses', { keyPath: 'mediaId' });
        db.createObjectStore('videoAnalyses', { keyPath: 'mediaId' });
      }
    },
    blocking(_current, _blocked, event) {
      // A newer tab needs to upgrade the schema. Close this connection so the upgrade is not
      // stuck waiting. This tab's later storage calls fail with a clear error until it reloads.
      (event.target as IDBDatabase).close();
    },
  });
}
