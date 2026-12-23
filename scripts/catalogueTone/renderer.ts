import { Compositor } from '@/engine/Compositor';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { analysePhotoRegionStatistics } from '@/lib/automation/agent/creativePartner/photoCorrection';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { catalogueToneDocument, type ToneRegion } from './toneDocument';

/** Pixels arrive and leave as bytes: browser.ts fetches them from and posts them to its loopback middleware. */
export function render(input: { width: number; height: number; rgba: Uint8Array; operations: readonly CreativeAssignmentOperationValueV1[]; output: boolean; region?: { x: number; y: number; width: number; height: number }; masked?: readonly (ToneRegion & { mask: Uint8Array })[] }) {
  const { width, height } = input;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Float WebGL2 is required');
  const compositor = new Compositor(canvas);
  try {
    const model = catalogueToneDocument(width, height, input.operations, input.masked);
    compositor.uploadPixelsToLayer('source', width, height, input.rgba);
    for (const layer of model.layers) {
      const region = input.masked?.find(item => item.id === layer.id);
      if (!region) continue;
      compositor.resources.ensureLayerSourceTexture(layer);
      compositor.uploadMaskDataTopDown(layer.id, width, height, Float32Array.from(region.mask, byte => byte / 255));
    }
    const sample = compositor.captureCompositeSample(model, 256);
    const statistics = analysePhotoStatistics(sample.data, undefined, { width: sample.width, height: sample.height });
    if (!statistics) throw new Error('Image has no visible sample pixels');
    const backdropStatistics = input.region ? analysePhotoRegionStatistics(sample, input.region) : null;
    return { statistics, backdropStatistics, rgba: input.output ? compositor.readCompositePixelsSrgb(model).data : null };
  } finally { compositor.dispose(); }
}
