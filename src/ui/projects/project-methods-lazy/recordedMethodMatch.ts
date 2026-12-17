/**
 * Which saved project method came from a recorded automation (Run Automation…).
 *
 * Every recorded automation compiles to a RoleProgram with the same description, so the description says only "saved
 * from some recorded automation". A saved method belongs to the picked automation only when its program is that
 * automation's compiled program, compared after the same normalisation saving applies (`projectRoleProgram`), with
 * object keys sorted. Nothing is stored for this: the saved method already carries its program. A method saved from an
 * earlier version of the automation, or from another one, never auto-opens; it still lists as an ordinary saved method.
 */

import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';

/** The save-time program normaliser (projectMethodSynthesis.projectRoleProgram), passed in so this file stays import-free. */
export type RoleProgramNormaliser = (value: unknown) => RoleProgram | null;

interface MethodLike { readonly program: RoleProgram }

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => item === undefined ? 'null' : sortedJson(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${sortedJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The comparable identity of a program, or null when the save path would refuse it. */
export function recordedProgramKeyV1(program: unknown, normalise: RoleProgramNormaliser): string | null {
  try {
    const valid = normalise(program);
    return valid ? sortedJson(valid) : null;
  } catch {
    return null;
  }
}

/** The saved methods whose program is exactly `program` (after save-time normalisation). */
export function methodsSavedFromProgramV1<M extends MethodLike>(methods: readonly M[], program: RoleProgram,
  normalise: RoleProgramNormaliser): readonly M[] {
  const key = recordedProgramKeyV1(program, normalise);
  if (key === null) return [];
  return methods.filter(method => recordedProgramKeyV1(method.program, normalise) === key);
}

export type RecordedAutoPickV1<M> =
  | { readonly kind: 'method'; readonly method: M }
  | { readonly kind: 'program'; readonly program: RoleProgram }
  | { readonly kind: 'none' };

/**
 * What Run Automation… opens on arrival for one named automation: the one method proven saved from it, otherwise the
 * automation's samples step. Two or more exact matches open nothing, so the person picks from the list.
 * `methods` is empty when the store read as null or failed: the automation still opens.
 */
export function recordedAutoPickV1<M extends MethodLike>(program: RoleProgram, methods: readonly M[],
  normalise: RoleProgramNormaliser): RecordedAutoPickV1<M> {
  const exact = methodsSavedFromProgramV1(methods, program, normalise);
  if (exact.length === 1) return { kind: 'method', method: exact[0]! };
  if (exact.length === 0) return { kind: 'program', program };
  return { kind: 'none' };
}
