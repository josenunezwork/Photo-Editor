import { isFrameExtensionMatte } from './frameExtensionMatte';
import type { Layer } from './layerProgramTypes';
import { classifyCompetitionKind } from './sources/compete';
import type { PaidRescueMembership, PaidRescueOperand, PaidRescuePrerequisites } from './types';

export function classifyPaidRescueMembership(
  layer: Layer, attemptedRemovalUnmix: ReadonlySet<string>, mode: 'union' | 'single',
): PaidRescueMembership {
  if (layer.kind !== 'patch' || classifyCompetitionKind(layer.source) !== 'removal' || isFrameExtensionMatte(layer.where)) {
    return 'not-removal';
  }
  if (mode === 'union' && (layer.over || layer.blend)) return 'removal-not-member';
  const localUnmix = 'op' in layer.source && (layer.source.op === 'remove-mark' || layer.source.op === 'remove-corner-mark');
  return localUnmix || attemptedRemovalUnmix.has(layer.id) ? 'member' : 'removal-not-member';
}

// Mirror the short-circuit order in layerProgramFlow. Capacity is known only after the real guard runs.
export function firstFailingOperand(fields: PaidRescuePrerequisites): PaidRescueOperand | null {
  if (fields.candidateWasPaid) return 'candidateWasPaid';
  if (fields.resumedLocal) return 'resumedLocal';
  if (fields.evaluatingRepair) return 'evaluatingRepair';
  if (fields.fastFailed) return 'fastFailed';
  if (fields.activeOpenMemoryCandidate) return 'activeOpenMemoryCandidate';
  if (!fields.prefersLocalRemoval) return 'prefersLocalRemoval';
  if (!fields.generativeEditAvailable) return 'generativeEditAvailable';
  if (fields.questions) return 'questions';
  if (fields.groundingDoubts) return 'groundingDoubts';
  if (fields.hasPaidBlockingUnconfirmedLayers) return 'hasPaidBlockingUnconfirmedLayers';
  if (fields.capacityAvailable === false) return 'capacityAvailable';
  return null;
}
