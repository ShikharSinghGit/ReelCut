import { EFFECTS, TRANSITIONS } from '@reelai/ai-engine';

export function effectName(id: string): string {
  return (EFFECTS as Record<string, string>)[id] ?? id;
}

export function transitionName(id: string): string {
  return (TRANSITIONS as Record<string, string>)[id] ?? id;
}
