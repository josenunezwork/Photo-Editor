import type { LayerProgram } from './layerProgramTypes';
import type { ProgramMeasuredVerificationResult } from './measuredVerification';

/** Records check kinds by operation position so rekeying a program for a new photo preserves its obligations. */
export function passedRoleProgramReplayChecks(
  program: LayerProgram,
  measured: ProgramMeasuredVerificationResult,
): readonly string[] | undefined {
  if (measured.failedCheckIds.length > 0 || measured.doubts.length > 0) return undefined;
  const positions = new Map<string, string>([['reframe', 'reframe']]);
  program.pre.forEach((layer, index) => positions.set(layer.id, `pre-${index}`));
  program.post.forEach((layer, index) => positions.set(layer.id, `post-${index}`));
  const passed = new Set(measured.passedCheckIds);
  const keys: string[] = [];
  for (const check of measured.checks) {
    if (!check.deterministic) continue;
    if (passed.has(check.id)) {
      const position = positions.get(check.layerId);
      if (!position) return undefined;
      keys.push(`${position}:${check.kind}`);
    } else if (check.kind !== 'person-protected') {
      // With no people in the scene there need not be a person mask. A previously passed person check is still required on replay.
      return undefined;
    }
  }
  return keys.length > 0 ? Object.freeze(keys) : undefined;
}
