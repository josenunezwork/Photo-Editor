/** Which batch path a saved automation goes to; loaded only once the picker is open (it pulls in the compiler). */

import { readRecordedAutomationInventory, type RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { recordedBatchRouteV1 } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { recordedRunRefusalV1 } from '@/lib/automation/recorded/recordedRunRefusal';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import type { ProjectRunAutomationBlockerV1, ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';

export function projectRunAutomationRouteV1(automation: RecordedAutomationV1): ProjectRunAutomationRouteV1 {
  return { route: recordedBatchRouteV1(compileRecordedForReplayV1(automation)), repeatGoal: automation.name, automationId: automation.id };
}

/** Why the project runner would hold every photo for this automation; null when it can make Ready photos (`recordedRunRefusalV1`). */
export function projectRunAutomationBlockerV1(automation: RecordedAutomationV1): ProjectRunAutomationBlockerV1 | null {
  return recordedRunRefusalV1(automation)?.blocker ?? null;
}

/** The saved automation with this id; null when absent or the list cannot be read. Read only. */
export function recordedAutomationByIdV1(id: string, storage?: RecordedAutomationStorageLike | null): RecordedAutomationV1 | null {
  const inventory = storage === undefined ? readRecordedAutomationInventory() : readRecordedAutomationInventory(storage);
  if (inventory.status !== 'readable') return null;
  return inventory.automations.find(automation => automation.id === id) ?? null;
}
