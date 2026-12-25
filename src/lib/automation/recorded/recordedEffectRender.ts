/**
 * Draws a recorded Look, or a filter the CPU path has no kernel for, on one photo: the editor's own renderer on a canvas
 * of its own, so the open photo is never touched and a repeat looks as the editor drew it. Main thread only.
 */

import { Compositor } from '@/engine/Compositor';
import { getPreset, instantiateOpPresetNodes, opPresetInstanceKey } from '@/engine/ops/presets';
import { createAdjustmentNode, hasOp } from '@/engine/ops/registry';
import { loadLookPhotoAdaptation } from '@/lib/shell/lookPhotoAdaptationLoader';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import type { RecordedEffectPainterV1, RecordedEffectStepV1, RecordedRasterV1 } from './recordedDocumentRender';

/** A run draws photo after photo on one renderer; its graphics memory is given back this long after the last one. */
const IDLE_MS = 5_000;

let renderer: Compositor | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

function release(): void {
  clearTimeout(idle);
  renderer?.dispose();
  renderer = null;
}

/** The step's adjustments as the editor puts them on a photo; a Look is fitted to the photo it lands on. */
async function nodesOf(step: RecordedEffectStepV1, gl: Compositor, photo: Document): Promise<AdjustmentNode[]> {
  if (step.type === 'apply-look-preset') {
    const preset = getPreset(step.presetId);
    if (!preset) return [];
    const { lookPhotoAdaptation } = await loadLookPhotoAdaptation();
    // One key for every photo, so grain and other chance patterns are the same each time a photo is drawn.
    return instantiateOpPresetNodes(preset, opPresetInstanceKey('recorded', 0, 'photo', preset.id), lookPhotoAdaptation(gl.captureCompositeSample(photo, 256)));
  }
  if (!hasOp(step.op)) return [];
  const node = createAdjustmentNode(step.op);
  return [{ ...node, params: { ...node.params, ...structuredClone(step.params) } as AdjustmentNode['params'], opacity: (step.opacityBps ?? 10_000) / 10_000 }];
}

/** Null when this photo cannot be drawn here (too large for the graphics card, or its context is gone): the step is held. */
export const drawRecordedEffectV1: RecordedEffectPainterV1 = async (source, step) => {
  clearTimeout(idle);
  try {
    if (renderer?.isContextLost()) release();
    const gl = renderer ??= new Compositor(document.createElement('canvas'));
    const { width, height } = source;
    if (Math.max(width, height) > gl.caps.maxTextureSize) return null;
    const layer = createRasterLayer({ name: 'Photo', width, height });
    try {
      gl.uploadPixelsToLayer(layer.id, width, height, source.data);
      const photo = createDocument({ name: 'Photo', width, height, layers: [layer] });
      const effects = await nodesOf(step, gl, photo);
      if (effects.length === 0 || gl.isContextLost()) return null;
      gl.invalidate();
      const drawn = gl.readCompositePixelsSrgb({ ...photo, layers: [{ ...layer, effects }], revision: photo.revision + 1 });
      return gl.isContextLost() ? null : { width, height, data: Uint8Array.from(drawn.data) } satisfies RecordedRasterV1;
    } finally {
      gl.disposeLayerResource(layer.id);
    }
  } catch {
    release();
    return null;
  } finally {
    idle = setTimeout(release, IDLE_MS);
  }
};
