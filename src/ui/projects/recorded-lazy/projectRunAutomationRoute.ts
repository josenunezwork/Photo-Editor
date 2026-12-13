/** Which batch path a saved automation goes to; loaded only once the picker is open (it pulls in the compiler). */

import { readRecordedAutomationInventory, type RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { recordedBatchRouteV1 } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import type { ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';


export function projectRunAutomationRouteV1(automation: RecordedAutomationV1): ProjectRunAutomationRouteV1 {
  return { route: recordedBatchRouteV1(compileRecordedForReplayV1(automation)), repeatGoal: automation.name };
}


const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

/** The one recipe-batch automation saved under `name` (the picker's repeatGoal); null when none or several. Read only. */
export function recordedRecipeBatchNamedV1(name: string, storage?: RecordedAutomationStorageLike | null): RecordedAutomationV1 | null {
  const inventory = storage === undefined ? readRecordedAutomationInventory() : readRecordedAutomationInventory(storage);
  if (inventory.status !== 'readable') return null;
  const found = inventory.automations.filter(automation => {
    if (normalized(automation.name) !== normalized(name)) return false;
    try { return projectRunAutomationRouteV1(automation).route === 'recipe-batch'; } catch { return false; }
  });
  return found.length === 1 ? found[0]! : null;
}
