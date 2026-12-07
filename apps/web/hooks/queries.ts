'use client';

import { useQuery } from '@tanstack/react-query';
import type { MediaId, ProjectId } from '@reelai/shared-types';
import { getStorageUsage } from '@reelai/storage-engine';
import { detectCapabilities } from '@reelai/video-engine';
import { getServices } from '@/lib/services';

export const queryKeys = {
  projects: ['projects'] as const,
  project: (id: ProjectId) => ['project', id] as const,
  media: (id: ProjectId) => ['project', id, 'media'] as const,
  mediaCheck: (id: ProjectId) => ['project', id, 'media-check'] as const,
  snapshots: (id: ProjectId) => ['project', id, 'snapshots'] as const,
  thumbnail: (key: string) => ['thumbnail', key] as const,
  mediaBlob: (id: MediaId) => ['media-blob', id] as const,
  audioAnalysis: (id: MediaId) => ['analysis', 'audio', id] as const,
  videoAnalysis: (id: MediaId) => ['analysis', 'video', id] as const,
  exports: ['exports'] as const,
  storage: ['storage'] as const,
  capabilities: ['capabilities'] as const,
};

export function useProjects() {
  return useQuery({ queryKey: queryKeys.projects, queryFn: async () => (await getServices()).repo.listProjects() });
}

export function useProject(id: ProjectId) {
  return useQuery({ queryKey: queryKeys.project(id), queryFn: async () => (await getServices()).repo.getProject(id), retry: false });
}

export function useProjectMedia(id: ProjectId) {
  return useQuery({ queryKey: queryKeys.media(id), queryFn: async () => (await getServices()).repo.listMedia(id) });
}

/** Checks that stored media bytes still exist. Browsers can evict storage. */
export function useMediaCheck(id: ProjectId) {
  return useQuery({
    queryKey: queryKeys.mediaCheck(id),
    queryFn: async () => (await getServices()).repo.validateMediaReferences(id),
  });
}

export function useSnapshots(id: ProjectId) {
  return useQuery({ queryKey: queryKeys.snapshots(id), queryFn: async () => (await getServices()).repo.listSnapshots(id) });
}

/** Thumbnails never change for a key, so they are cached for the session. */
export function useThumbnail(key: string | MediaId | null) {
  return useQuery({
    queryKey: queryKeys.thumbnail(key ?? ''),
    queryFn: async () => (await getServices()).repo.getThumbnail(key!),
    enabled: key !== null,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}

export function useExports() {
  return useQuery({ queryKey: queryKeys.exports, queryFn: async () => (await getServices()).repo.listExports() });
}

export function useStorageUsage() {
  return useQuery({ queryKey: queryKeys.storage, queryFn: getStorageUsage, staleTime: 10_000 });
}

export function useCapabilities() {
  return useQuery({ queryKey: queryKeys.capabilities, queryFn: detectCapabilities, staleTime: Infinity, gcTime: Infinity });
}

/** Stored analysis for a media item. Null until it has been analysed with the current analyser version. */
export function useAudioAnalysis(mediaId: MediaId | null) {
  return useQuery({
    queryKey: queryKeys.audioAnalysis(mediaId ?? ('' as MediaId)),
    queryFn: async () => (await getServices()).repo.getAudioAnalysis(mediaId!),
    enabled: mediaId !== null,
    staleTime: Infinity,
  });
}

export function useVideoAnalysis(mediaId: MediaId | null) {
  return useQuery({
    queryKey: queryKeys.videoAnalysis(mediaId ?? ('' as MediaId)),
    queryFn: async () => (await getServices()).repo.getVideoAnalysis(mediaId!),
    enabled: mediaId !== null,
    staleTime: Infinity,
  });
}

/**
 * Original media bytes for playback. From OPFS this is a lazily read File, so
 * holding it costs almost no memory. Released soon after the player unmounts.
 */
export function useMediaBlob(mediaId: MediaId | null) {
  return useQuery({
    queryKey: queryKeys.mediaBlob(mediaId ?? ('' as MediaId)),
    queryFn: async () => (await getServices()).repo.getMediaBlob(mediaId!),
    enabled: mediaId !== null,
    staleTime: Infinity,
    gcTime: 30_000,
  });
}
