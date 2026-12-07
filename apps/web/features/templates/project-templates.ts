import { DEFAULT_PROJECT_SETTINGS, type ProjectSettings } from '@reelai/shared-types';

/**
 * Templates are starting settings for a new project, original to ReelAI Studio.
 * The colours are CSS gradients for the card, not copyrighted artwork.
 */
export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  settings: ProjectSettings;
  swatch: [string, string];
}

const t = (id: string, name: string, description: string, swatch: [string, string], settings: Partial<ProjectSettings>): ProjectTemplate => ({
  id,
  name,
  description,
  swatch,
  settings: { ...DEFAULT_PROJECT_SETTINGS, ...settings },
});

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  t('beat-reel', 'Beat-Synced Reel', 'Vertical, fast cuts locked to the music', ['#7c3aed', '#22d3ee'], {
    aspectRatio: '9:16', fps: 30, targetDurationSec: 30, editingStyle: 'action', aiIntensity: 0.8, automationLevel: 'automatic',
  }),
  t('cinematic-travel', 'Cinematic Travel', 'Widescreen 24 fps journey with sweeping shots', ['#f59e0b', '#7c3aed'], {
    aspectRatio: '16:9', fps: 24, targetDurationSec: 60, editingStyle: 'travel', aiIntensity: 0.5, automationLevel: 'assisted',
  }),
  t('moody-short', 'Moody Short', 'Vertical cinematic story with slower pacing', ['#1e3a8a', '#a78bfa'], {
    aspectRatio: '9:16', fps: 24, targetDurationSec: 45, editingStyle: 'cinematic', aiIntensity: 0.6, automationLevel: 'assisted',
  }),
  t('portrait-story', 'Portrait Story', '4:5 feed post that keeps people in frame', ['#ec4899', '#8b5cf6'], {
    aspectRatio: '4:5', fps: 30, targetDurationSec: 20, editingStyle: 'portrait', aiIntensity: 0.4, automationLevel: 'assisted',
  }),
  t('smooth-vlog', 'Smooth Vlog', 'Widescreen with gentle, stable flow', ['#0ea5e9', '#10b981'], {
    aspectRatio: '16:9', fps: 30, targetDurationSec: 90, editingStyle: 'smooth', aiIntensity: 0.3, automationLevel: 'manual',
  }),
  t('square-highlight', 'Square Highlight', 'Short 1:1 highlight with high energy', ['#ef4444', '#f59e0b'], {
    aspectRatio: '1:1', fps: 30, targetDurationSec: 15, editingStyle: 'action', aiIntensity: 0.7, automationLevel: 'automatic',
  }),
];

export function findTemplate(id: string | null): ProjectTemplate | null {
  return PROJECT_TEMPLATES.find((tpl) => tpl.id === id) ?? null;
}
