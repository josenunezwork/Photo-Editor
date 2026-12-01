import { sampleResolvedMatteBuffer } from './criticCoverageKernel';
import type { Check, Layer, LayerProgram, Raster, ResolvedMatte } from './layerProgramTypes';
import {
  REFRAME_LAYER_ID,
  type ProgramMeasuredLayerInput, type ProgramMeasuredVerificationInput, type ProgramMeasuredVerificationResult,
} from './measuredVerification';

function checkSlots(program: LayerProgram, checks: readonly Check[]) {
  const positions = new Map<string, string>([[REFRAME_LAYER_ID, 'reframe']]);
  program.pre.forEach((layer, index) => positions.set(layer.id, `pre-${index}`));
  program.post.forEach((layer, index) => positions.set(layer.id, `post-${index}`));
  return checks.filter(check => check.deterministic).map(check => ({
    check, key: `${positions.get(check.layerId)}:${check.kind}`,
  }));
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

const MAX_NEW_CLIPPED_FRACTION = 0.005;

function preservesExposureHeadroom(before: Raster | null, after: Raster | null, matte: ResolvedMatte | undefined): boolean {
  if (!before || !after || !matte?.reliable || before.width !== after.width || before.height !== after.height
    || before.data.length !== before.width * before.height * 4 || before.data.length !== after.data.length) return false;

  const { width, height } = before;
  const { roi, alpha } = matte;
  let sampled = 0;
  let clippedShadows = 0;
  let clippedHighlights = 0;
  for (let y = Math.max(0, roi.y); y < Math.min(height, roi.y + roi.height); y++) {
    for (let x = Math.max(0, roi.x); x < Math.min(width, roi.x + roi.width); x++) {
      const offset = (y * width + x) * 4;
      if (before.data[offset + 3] === 0 || sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) < 128) continue;
      sampled++;
      let shadow = false;
      let highlight = false;
      for (let channel = 0; channel < 3; channel++) {
        const original = before.data[offset + channel]!;
        const rendered = after.data[offset + channel]!;
        shadow ||= rendered === 0 && original > 0;
        highlight ||= rendered === 255 && original < 255;
      }
      if (shadow) clippedShadows++;
      if (highlight) clippedHighlights++;
    }
  }
  // A quantile distinguishes sparse specular or deep-shadow pixels from lost tone detail.
  return sampled > 0 && Math.max(clippedShadows, clippedHighlights) <= sampled * MAX_NEW_CLIPPED_FRACTION;
}

/** A changed preview alone does not show whether a saved numeric exposure lost current-photo detail. */
export function hasMeasuredReplayExposureHeadroom(input: Pick<ProgramMeasuredVerificationInput,
  'program' | 'before' | 'after' | 'preReframe' | 'postReframe' | 'mattes' | 'postMattes'
>): boolean {
  const checkStage = (layers: readonly Layer[], before: Raster | null, after: Raster | null, mattes: readonly ProgramMeasuredLayerInput[] = []) =>
    layers.every(layer => layer.kind !== 'adjust' || layer.node.type !== 'exposure'
      || preservesExposureHeadroom(before, after, mattes.find(entry => entry.layerId === layer.id)?.matte));

  const { program, before, after, mattes, postMattes } = input;
  if (program.reframe === null) {
    return checkStage([...program.pre, ...program.post], before, after, mattes);
  }
  return checkStage(program.pre, before, input.preReframe ?? null, mattes)
    && checkStage(program.post, input.postReframe ?? null, after, postMattes);
}
