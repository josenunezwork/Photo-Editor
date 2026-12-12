/** Which batch path a saved automation goes to; loaded only once the picker is open (it pulls in the compiler). */

import { recordedBatchRouteV1 } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import type { ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';


export function projectRunAutomationRouteV1(automation: RecordedAutomationV1): ProjectRunAutomationRouteV1 {
  return { route: recordedBatchRouteV1(compileRecordedV1(automation)), repeatGoal: automation.name };
}

