/**
 * Project "Run Automation…" (plan rec-automate, rec-wire follow-up 2): pick a saved recorded automation and open the
 * batch path `recordedBatchRouteV1` names for it. Read only: listing never writes the saved list.
 */

import {
  readRecordedAutomationInventory,
  type RecordedAutomationInventory,
  type RecordedAutomationStorageLike,
} from '@/lib/automation/recorded/recordedAutomationStorage';


export { PROJECT_RUN_AUTOMATION_COPY, type ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';

export function projectRunAutomationChoicesV1(storage?: RecordedAutomationStorageLike | null): RecordedAutomationInventory {
  return storage === undefined ? readRecordedAutomationInventory() : readRecordedAutomationInventory(storage);
}
