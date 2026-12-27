import type { Ref } from 'react';
import { assignmentInputContextsMatchV1 } from '@/automationRuntime/creativePartner/assignmentLifecycle';
import type { CreativeAssignmentInputContextV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

export const normalizeStarterWords = (text: string) => text.trim().toLowerCase().replace(/[.!?]+$/u, '');

export function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as { current: T | null }).current = value;
}

export function inputContextsMatch(a: CreativeAssignmentInputContextV1 | null, b: CreativeAssignmentInputContextV1 | null): boolean {
  return (a === null && b === null) || assignmentInputContextsMatchV1(a, b);
}
