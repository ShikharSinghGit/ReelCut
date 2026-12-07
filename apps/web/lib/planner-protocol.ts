import type { EditPlan, EditingStyle, PlannerInput } from '@reelai/shared-types';
import type { Moment } from '@reelai/ai-engine';

export type PlannerOp =
  | { op: 'plan' }
  | { op: 'accept'; id: string }
  | { op: 'accept-all' }
  | { op: 'reject'; id: string }
  | { op: 'replace'; id: string; alternative: number }
  | { op: 'regenerate-range'; from: number; to: number }
  | { op: 'restyle'; style: EditingStyle }
  | { op: 'more-energetic' }
  | { op: 'more-cinematic' }
  | { op: 'favour-quality' }
  | { op: 'sync-to-beats' }
  | { op: 'moments'; limit: number };

export interface PlannerRequest {
  input: PlannerInput;
  plan: EditPlan | null;
  command: PlannerOp;
}

export type PlannerResult =
  | { kind: 'plan'; plan: EditPlan; input: PlannerInput; note: string | null }
  | { kind: 'moments'; moments: Moment[] };
