import { AppError } from '@reelai/shared-types';
import { createBlobStore, openReelDb, ProjectRepository } from '@reelai/storage-engine';

export interface Services {
  repo: ProjectRepository;
}

let services: Promise<Services> | null = null;

async function init(): Promise<Services> {
  if (typeof indexedDB === 'undefined') {
    throw new AppError('storage-unavailable', 'This browser does not allow local storage here. Private browsing modes often block it.');
  }
  try {
    const db = await openReelDb();
    const blobs = await createBlobStore(db);
    return { repo: new ProjectRepository(db, blobs) };
  } catch (error) {
    // Keep specific explanations (another tab, timeout); otherwise give the common cause.
    if (error instanceof AppError) throw error;
    throw new AppError('storage-unavailable', 'Local storage could not be opened. Private browsing modes often block it.', { cause: error });
  }
}

/** Opens storage once per page and shares it. A failed attempt is not cached, so a later call retries. */
export function getServices(): Promise<Services> {
  services ??= init().catch((error: unknown) => {
    services = null;
    throw error;
  });
  return services;
}
