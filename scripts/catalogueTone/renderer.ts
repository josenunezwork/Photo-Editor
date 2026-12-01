import { Compositor } from '@/engine/Compositor';
import { analysePhotoStatistics, analysePhotoRegionStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { catalogueToneDocument, type ToneRegion } from './toneDocument';

function decode(base64: string): Uint8Array {
  const raw = atob(base64);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function encode(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 16384) result += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(result);
}
export function render(input: { width: number; height: number; rgba: string; operations: readonly CreativeAssignmentOperationValueV1[]; output: boolean; region?: { x: number; y: number; width: number; height: number }; masked?: readonly (ToneRegion & { mask: string })[] }) {
  const { width, height } = input;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Float WebGL2 is required');
  const compositor = new Compositor(canvas);
  try {
    const model = catalogueToneDocument(width, height, input.operations, input.masked);
    compositor.uploadPixelsToLayer('source', width, height, decode(input.rgba));
    for (const layer of model.layers) {
      const region = input.masked?.find(item => item.id === layer.id);
      if (!region) continue;
      compositor.resources.ensureLayerSourceTexture(layer);
      compositor.uploadMaskDataTopDown(layer.id, width, height, Float32Array.from(decode(region.mask), byte => byte / 255));
    }
    const sample = compositor.captureCompositeSample(model, 256);
    const statistics = analysePhotoStatistics(sample.data, undefined, { width: sample.width, height: sample.height });
    if (!statistics) throw new Error('Image has no visible sample pixels');
    const backdropStatistics = input.region ? analysePhotoRegionStatistics(sample, input.region) : null;
    return { statistics, backdropStatistics, rgba: input.output ? encode(compositor.readCompositePixelsSrgb(model).data) : null };
  } finally { compositor.dispose(); }
}
