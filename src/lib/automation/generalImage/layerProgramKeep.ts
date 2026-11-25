import type { Size } from '@/lib/marketplace/types';
import {
  issueGeneralImageFrameKeep,
  parseGeneralImageFrameTransform,
  type GeneralImageFrameKeep,
  type GeneralImageRetainedFrame,
} from './framing';
import { warpGeneralImageFrameMask } from './framingRaster';
import type { LayerProgramExecutionResult } from './layerProgramRunner';
import type {
  GeneralImageMaskedPatchStep,
  GeneralImageRetainedMaskedAdjustment,
  GeneralImageRetainedOperationRaster,
} from './operationPlanRunner';
import { encodeGeneralImagePixels } from './pixels';
import type { GeneralImagePixels, GeneralImageSourceBinding } from './types';

export interface IssueLayerProgramFrameKeepInput {
  readonly binding: GeneralImageSourceBinding;
  /** Captured working-resolution source pixels bound to `binding`. */
  readonly sourcePixels: GeneralImagePixels;
  /** Executed preview-target result from `executeLayerProgram`. */
  readonly execution: LayerProgramExecutionResult;
  /** Target native canvas dimensions (`target.width x target.height` when un-reframed). */
  readonly nativeSize: Size;
  /** Optional strictly inward feather radius in native pixels for retained patch steps (default `0`). */
  readonly patchFeatherPx?: number;
}

export interface IssuedLayerProgramKeep {
  readonly pixels: GeneralImagePixels;
  readonly frameKeep: GeneralImageFrameKeep;
  readonly operationRaster: GeneralImageRetainedOperationRaster;
}

/**
 * Translates an executed `LayerProgram` into a `GeneralImageRetainedOperationRaster`
 * whose pixel patches replay at native resolution with detail transfer and whose
 * `adjust` layers commit as live non-destructive editor adjustment layers with native masks.
 */
export function buildLayerProgramOperationRaster(
  execution: LayerProgramExecutionResult,
  patchFeatherPx = 0,
): GeneralImageRetainedOperationRaster {
  const steps: Array<
    | Readonly<{ kind: 'masked-patch'; patch: GeneralImageMaskedPatchStep }>
    | Readonly<{ kind: 'frame'; frame: GeneralImageRetainedFrame }>
  > = [];

  for (const patch of execution.retainedPatches) {
    if (patch.section !== 'pre') continue;
    steps.push(Object.freeze({
      kind: 'masked-patch' as const,
      patch: Object.freeze({
        sourceSize: Object.freeze({ ...patch.sourceSize }),
        roi: Object.freeze({ ...patch.roi }),
        patch: { width: patch.patch.width, height: patch.patch.height, data: patch.patch.data.slice() },
        workingSource: patch.workingSource
          ? { width: patch.workingSource.width, height: patch.workingSource.height, data: patch.workingSource.data.slice() }
          : null,
        mask: patch.alpha.slice(),
        band: patch.band.slice(),
        featherPx: patchFeatherPx,
        detail: patch.detail,
      }),
    }));
  }

  if (execution.reframeFrame) {
    steps.push(Object.freeze({ kind: 'frame' as const, frame: execution.reframeFrame }));
  }

  for (const patch of execution.retainedPatches) {
    if (patch.section !== 'post') continue;
    steps.push(Object.freeze({
      kind: 'masked-patch' as const,
      patch: Object.freeze({
        sourceSize: Object.freeze({ ...patch.sourceSize }),
        roi: Object.freeze({ ...patch.roi }),
        patch: { width: patch.patch.width, height: patch.patch.height, data: patch.patch.data.slice() },
        workingSource: patch.workingSource
          ? { width: patch.workingSource.width, height: patch.workingSource.height, data: patch.workingSource.data.slice() }
          : null,
        mask: patch.alpha.slice(),
        band: patch.band.slice(),
        featherPx: patchFeatherPx,
        detail: patch.detail,
      }),
    }));
  }

  const adjustments: GeneralImageRetainedMaskedAdjustment[] = [];
  for (const adj of execution.retainedAdjustments) {
    let mask: Uint8Array | null = adj.mask.slice();
    let maskSize: Size = Object.freeze({ ...adj.maskSize });
    // If a pre-reframe adjustment sits before a geometric reframe, project its matte onto the output grid
    // so Keep commits it as a live adjustment layer aligned with the reframed document.
    if (adj.section === 'pre' && execution.reframeFrame) {
      const warped = warpGeneralImageFrameMask(mask, execution.reframeFrame.transform);
      mask = warped.mask;
      maskSize = Object.freeze({ ...execution.reframeFrame.transform.output });
    }
    if (!mask.some(value => value !== 0)) continue;
    adjustments.push(Object.freeze({
      id: adj.layerId,
      name: adj.name,
      node: adj.node,
      mask,
      maskSize,
    }));
  }

  return Object.freeze({
    steps: Object.freeze(steps),
    tone: Object.freeze([]),
    ...(adjustments.length > 0 ? { adjustments: Object.freeze(adjustments) } : {}),
  });
}

/**
 * Issues a signed `GeneralImageFrameKeep` receipt from an executed preview `LayerProgram`
 * so `GeneralImageCanvasPort.publish` replays raster patches at native size and commits
 * live masked adjustment nodes in one atomic History command with exact Undo.
 */
export function issueLayerProgramFrameKeep(input: IssueLayerProgramFrameKeepInput): IssuedLayerProgramKeep | null {
  const { binding, sourcePixels, execution, nativeSize } = input;
  if (execution.aborted) return null;
  const encoded = encodeGeneralImagePixels(execution.raster.width, execution.raster.height, execution.raster.data);
  if (!encoded) return null;
  const pixels = Object.freeze(encoded);
  const operationRaster = buildLayerProgramOperationRaster(execution, input.patchFeatherPx ?? 0);

  const requestedSize = execution.reframeFrame?.requestedSize ?? nativeSize;
  const transform = execution.reframeFrame?.transform ?? parseGeneralImageFrameTransform({
    source: { width: sourcePixels.width, height: sourcePixels.height },
    output: { width: pixels.width, height: pixels.height },
    centerX: sourcePixels.width / 2,
    centerY: sourcePixels.height / 2,
    scale: Math.min(pixels.width / sourcePixels.width, pixels.height / sourcePixels.height),
    rotation: 0,
  });
  if (!transform) return null;

  const frameKeep = issueGeneralImageFrameKeep({
    binding,
    source: sourcePixels,
    pixels,
    transform,
    requestedSize: Object.freeze({ ...requestedSize }),
    subjectMask: null,
    operationRaster,
  });

  return Object.freeze({ pixels, frameKeep, operationRaster });
}
