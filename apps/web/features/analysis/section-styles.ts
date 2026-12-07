import type { AudioSectionKind } from '@reelai/shared-types';

/** Colours and names for detected song sections. Rendered on canvas, so these are literal values matched to the tokens. */
export const SECTION_STYLES: Record<AudioSectionKind, { label: string; fill: string; tint: string; text: string; description: string }> = {
  intro: { label: 'Intro', fill: 'rgb(125 132 170 / 0.35)', tint: 'rgb(125 132 170 / 0.05)', text: '#d6d9ee', description: 'Opening, lower energy than what follows' },
  quiet: { label: 'Quiet', fill: 'rgb(56 120 220 / 0.35)', tint: 'rgb(56 120 220 / 0.05)', text: '#cfe0ff', description: 'Low energy: good for slow motion and soft transitions' },
  'build-up': { label: 'Build-up', fill: 'rgb(251 191 36 / 0.35)', tint: 'rgb(251 191 36 / 0.05)', text: '#ffe9b0', description: 'Energy rising toward a peak' },
  drop: { label: 'Drop', fill: 'rgb(34 211 238 / 0.45)', tint: 'rgb(34 211 238 / 0.07)', text: '#d4f8ff', description: 'Begins with a bass drop: strongest cut point' },
  high: { label: 'High', fill: 'rgb(139 92 246 / 0.45)', tint: 'rgb(139 92 246 / 0.07)', text: '#e6ddff', description: 'Sustained high energy' },
  main: { label: 'Main', fill: 'rgb(99 102 241 / 0.32)', tint: 'rgb(99 102 241 / 0.04)', text: '#dcdcff', description: 'Moderate, steady energy' },
  outro: { label: 'Outro', fill: 'rgb(125 132 170 / 0.3)', tint: 'rgb(125 132 170 / 0.04)', text: '#d6d9ee', description: 'Closing, fading energy' },
};
