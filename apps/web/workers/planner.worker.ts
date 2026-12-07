/// <reference lib="webworker" />
import {
  acceptAll,
  acceptShot,
  favourQuality,
  findBestMoments,
  moreCinematic,
  moreEnergetic,
  planEdit,
  regenerateRange,
  rejectShot,
  replaceShot,
  restyle,
  syncToBeats,
} from '@reelai/ai-engine';
import { AppError, toAppError, type EditPlan } from '@reelai/shared-types';
import type { PlannerRequest, PlannerResult } from '@/lib/planner-protocol';
import type { WorkerReply } from '@/lib/worker-job';

declare const self: DedicatedWorkerGlobalScope;

function run({ input, plan, command }: PlannerRequest): PlannerResult {
  if (command.op === 'plan') return { kind: 'plan', plan: planEdit(input), input, note: null };
  if (command.op === 'moments') return { kind: 'moments', moments: findBestMoments(input, command.limit) };
  if (!plan) throw new AppError('not-found', 'Generate an edit first.');
  const current: EditPlan = plan;
  switch (command.op) {
    case 'accept':
      return { kind: 'plan', plan: acceptShot(input, current, command.id), input, note: null };
    case 'accept-all':
      return { kind: 'plan', plan: acceptAll(input, current), input, note: null };
    case 'replace':
      return { kind: 'plan', plan: replaceShot(input, current, command.id, command.alternative), input, note: null };
    case 'reject':
      return { kind: 'plan', ...rejectShot(input, current, command.id), note: null };
    case 'regenerate-range':
      return { kind: 'plan', ...regenerateRange(input, current, command.from, command.to), note: null };
    case 'restyle':
      return { kind: 'plan', ...restyle(input, current, command.style), note: null };
    case 'more-energetic':
      return { kind: 'plan', ...moreEnergetic(input, current), note: null };
    case 'more-cinematic':
      return { kind: 'plan', ...moreCinematic(input, current), note: null };
    case 'favour-quality':
      return { kind: 'plan', ...favourQuality(input, current), note: null };
    case 'sync-to-beats': {
      const { plan: synced, moved } = syncToBeats(input, current);
      return { kind: 'plan', plan: synced, input, note: moved ? `Moved ${moved} cut${moved === 1 ? '' : 's'} onto the beat.` : 'Every cut already lands on a beat.' };
    }
  }
}

self.addEventListener('message', (event: MessageEvent<PlannerRequest>) => {
  try {
    self.postMessage({ type: 'result', result: run(event.data) } satisfies WorkerReply<PlannerResult>);
  } catch (error) {
    const appError = toAppError(error);
    self.postMessage({ type: 'error', code: appError.code, message: appError.message } satisfies WorkerReply<PlannerResult>);
  }
});
