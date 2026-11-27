import type { Check, LayerProgram } from './layerProgramTypes';
import { deriveProgramChecks, REFRAME_LAYER_ID, type ProgramMeasuredVerificationResult } from './measuredVerification';

function checkSlots(program: LayerProgram, checks: readonly Check[]) {
  const positions = new Map<string, string>([[REFRAME_LAYER_ID, 'reframe']]);
  program.pre.forEach((layer, index) => positions.set(layer.id, `pre-${index}`));
  program.post.forEach((layer, index) => positions.set(layer.id, `post-${index}`));
  return checks.filter(check => check.deterministic).map(check => ({
    check, key: `${positions.get(check.layerId)}:${check.kind}`,
  }));
}

/** The current program must pass its geometry and effect checks before a saved method can be offered. */
export function requiredRoleProgramReplayChecks(program: LayerProgram): readonly string[] | undefined {
  if ([...program.pre, ...program.post].some(layer => layer.kind === 'patch'
    && ('asset' in layer.source || 'generative' in layer.source))) return undefined;
  const keys = checkSlots(program, deriveProgramChecks(program))
    .filter(({ check }) => check.kind !== 'person-protected')
    .map(({ key }) => key);
  return keys.length ? Object.freeze(keys) : undefined;
}

/** Records check kinds by operation position so rekeying a program for a new photo preserves its obligations. */
export function passedRoleProgramReplayChecks(
  program: LayerProgram,
  measured: ProgramMeasuredVerificationResult,
): readonly string[] | undefined {
  if (measured.failedCheckIds.length > 0 || measured.doubts.length > 0) return undefined;
  const passed = new Set(measured.passedCheckIds);
  const keys: string[] = [];
  for (const { check, key } of checkSlots(program, measured.checks)) {
    if (passed.has(check.id)) {
      keys.push(key);
    } else if (check.kind !== 'person-protected') {
      // With no people in the scene there need not be a person mask. A previously passed person check is still required on replay.
      return undefined;
    }
  }
  return keys.length > 0 ? Object.freeze(keys) : undefined;
}
