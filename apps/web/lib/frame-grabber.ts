import { AppError, type MediaId } from '@reelai/shared-types';
import { getServices } from './services';

interface Session {
  video: HTMLVideoElement;
  url: string;
  ready: Promise<void>;
  queue: Promise<unknown>;
  idleTimer: ReturnType<typeof setTimeout> | undefined;
}

const sessions = new Map<MediaId, Session>();
const cache = new Map<string, Promise<Blob>>();
const MAX_CACHED = 400;
const IDLE_MS = 15_000;

async function open(mediaId: MediaId): Promise<Session> {
  const existing = sessions.get(mediaId);
  if (existing) return existing;
  const { repo } = await getServices();
  const blob = await repo.getMediaBlob(mediaId);
  if (!blob) throw new AppError('not-found', 'The clip is missing from storage.');
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(blob);
  const ready = new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new AppError('not-decodable', 'This clip cannot be previewed here.')), { once: true });
  });
  video.src = url;
  const session: Session = { video, url, ready, queue: Promise.resolve(), idleTimer: undefined };
  sessions.set(mediaId, session);
  return session;
}

function scheduleClose(mediaId: MediaId, session: Session) {
  clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    session.video.removeAttribute('src');
    session.video.load();
    URL.revokeObjectURL(session.url);
    sessions.delete(mediaId);
  }, IDLE_MS);
}

async function grab(mediaId: MediaId, time: number, width: number): Promise<Blob> {
  const session = await open(mediaId);
  const job = session.queue.then(async () => {
    await session.ready;
    const { video } = session;
    const seeked = new Promise<void>((resolve) => video.addEventListener('seeked', () => resolve(), { once: true }));
    video.currentTime = Math.min(Math.max(0, time), Math.max(0, video.duration - 0.05) || time);
    await seeked;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(2, Math.round((width * video.videoHeight) / Math.max(1, video.videoWidth)));
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new AppError('unknown', 'Could not encode the frame.'))), 'image/jpeg', 0.7));
  });
  session.queue = job.catch(() => undefined);
  try {
    return await job;
  } finally {
    scheduleClose(mediaId, session);
  }
}

/**
 * A small JPEG of one frame. One hidden <video> per clip seeks to each
 * requested time in turn, which is far cheaper than loading the file per
 * frame. Results are cached, and the element is released after 15 s idle.
 */
export function getFrame(mediaId: MediaId, time: number, width = 160): Promise<Blob> {
  const key = `${mediaId}@${time.toFixed(2)}@${width}`;
  let frame = cache.get(key);
  if (!frame) {
    frame = grab(mediaId, time, width);
    frame.catch(() => cache.delete(key));
    cache.set(key, frame);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  }
  return frame;
}
