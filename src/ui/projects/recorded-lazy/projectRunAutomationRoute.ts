/** Which batch path a saved automation goes to; loaded only once the picker is open (it pulls in the compiler). */

import { readRecordedAutomationInventory, type RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { recordedBatchRouteV1 } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import type { ProjectRunAutomationBlockerV1, ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';

export function projectRunAutomationRouteV1(automation: RecordedAutomationV1): ProjectRunAutomationRouteV1 {
  return { route: recordedBatchRouteV1(compileRecordedForReplayV1(automation)), repeatGoal: automation.name, automationId: automation.id };
}

/**
 * Why the project runner would hold every photo for this automation, read from its compiled plan before any photo is
 * read; null when it can make Ready photos. Document steps always hold as needs-the-app, unrepeatable steps always
 * fail to bind, and no role program leaves nothing to do (recordedProjectRunHoldsV1, bindRecordedToPhotoV1).
 */
export function projectRunAutomationBlockerV1(automation: RecordedAutomationV1): ProjectRunAutomationBlockerV1 | null {
  const compiled = compileRecordedForReplayV1(automation);
  if (compiled.documentSteps.length) {
    const types = compiled.documentSteps.map(entry => entry.step.type);
    if (types.includes('add-text-layer')) return 'adds-text';
    return types.includes('resize-canvas') ? 'resizes-canvas' : 'needs-the-editor';
  }
  if (compiled.unrepeatable.length) return 'cannot-repeat';
  if (recordedBatchRouteV1(compiled) === 'recipe-batch') return 'nothing-to-do';
  return null;
}

/** The saved automation with this id; null when absent or the list cannot be read. Read only. */
export function recordedAutomationByIdV1(id: string, storage?: RecordedAutomationStorageLike | null): RecordedAutomationV1 | null {
  const inventory = storage === undefined ? readRecordedAutomationInventory() : readRecordedAutomationInventory(storage);
  if (inventory.status !== 'readable') return null;
  return inventory.automations.find(automation => automation.id === id) ?? null;
}
