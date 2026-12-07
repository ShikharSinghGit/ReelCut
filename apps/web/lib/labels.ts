import type { AspectRatio, AutomationLevel, EditingStyle, ResolutionPreset } from '@reelai/shared-types';

export const STYLE_LABELS: Record<EditingStyle, { label: string; hint: string }> = {
  cinematic: { label: 'Cinematic', hint: 'Longer shots, composed frames, soft transitions' },
  travel: { label: 'Travel', hint: 'Scenery and variety, cuts on the beat' },
  action: { label: 'Action', hint: 'Fast cuts, motion peaks, punch zooms' },
  portrait: { label: 'Portrait', hint: 'People and faces first, gentle pacing' },
  smooth: { label: 'Smooth', hint: 'Stable, sharp footage with fluid flow' },
};

export const AUTOMATION_LABELS: Record<AutomationLevel, { label: string; hint: string }> = {
  manual: { label: 'Manual', hint: 'You build the timeline. AI suggests only.' },
  assisted: { label: 'Assisted', hint: 'AI drafts, you review each decision' },
  automatic: { label: 'Automatic', hint: 'AI builds the full edit for you to refine' },
};

export const ASPECT_LABELS: Record<AspectRatio, string> = {
  '9:16': 'Reels, Shorts, TikTok',
  '16:9': 'YouTube, widescreen',
  '1:1': 'Square feed post',
  '4:5': 'Portrait feed post',
  '4:3': 'Classic, presentations',
};

export const RESOLUTION_LABELS: Record<ResolutionPreset, string> = {
  '720p': 'HD',
  '1080p': 'Full HD',
  '1440p': 'QHD',
  '2160p': '4K UHD',
};

export function intensityLabel(value: number): string {
  if (value < 0.34) return 'Subtle';
  if (value < 0.67) return 'Balanced';
  return 'Bold';
}
