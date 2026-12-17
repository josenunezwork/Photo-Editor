/**
 * Saved recorded automations a project's "Repeat a Saved Edit" can run (Run Automation… → role methods).
 * Read only: never writes the saved list. Loaded with the role runtime, so the menu does not carry the compiler.
 */

import { readRecordedAutomationInventory, type RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { recordedBatchRouteV1, toProjectRoleMethodProgram } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';

export interface RecordedRoleProgramV1 {
  readonly id: string;
  readonly name: string;
  readonly program: RoleProgram;
}

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

/** The role-method automations saved under `name` (the picker's repeatGoal), as RolePrograms; empty when unreadable. */
export function recordedRoleProgramsNamedV1(name: string, storage?: RecordedAutomationStorageLike | null): readonly RecordedRoleProgramV1[] {
  const inventory = storage === undefined ? readRecordedAutomationInventory() : readRecordedAutomationInventory(storage);
  if (inventory.status !== 'readable') return [];
  const out: RecordedRoleProgramV1[] = [];
  for (const automation of inventory.automations) {
    if (normalized(automation.name) !== normalized(name)) continue;
    try {
      const compiled = compileRecordedForReplayV1(automation);
      const program = recordedBatchRouteV1(compiled) === 'role-method' ? toProjectRoleMethodProgram(compiled) : null;
      if (program) out.push({ id: automation.id, name: automation.name, program });
    } catch {
      // A row that no longer compiles is skipped, never rewritten.
    }
  }
  return out;
}
