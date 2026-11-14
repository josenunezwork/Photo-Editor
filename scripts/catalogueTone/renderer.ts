import { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

function decode(base64: string): Uint8Array {
  const raw = atob(base64);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function encode(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 16384) result += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(result);
}
export function render(input: { width: number; height: number; rgba: string; operations: readonly CreativeAssignmentOperationValueV1[]; output: boolean; region?: { x: number; y: number; width: number; height: number } }) {
  const { width, height } = input;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Float WebGL2 is required');
  const compositor = new Compositor(canvas);
  try {
    const layer = createRasterLayer({ id: 'source', name: 'Source', width, height });
    layer.effects = input.operations.map((op, index) => {
      const effect = mapCreativeAssignmentTreatmentV1(op, `tone-${index}`);
      if (!effect) throw new Error(`Unsupported tone operation ${op.kind}`);
      return effect;
    });
    const model = createDocument({ id: 'catalogue-tone', name: 'Catalogue tone', width, height, layers: [layer] });
    compositor.uploadPixelsToLayer(layer.id, width, height, decode(input.rgba));
    const sample = compositor.captureCompositeSample(model, 256);
    const statistics = analysePhotoStatistics(sample.data);
    if (!statistics) throw new Error('Image has no visible sample pixels');
    let backdropStatistics = null;
    if (input.region) {
      const { x, y, width: w, height: h } = input.region;
      const left = Math.floor(x * sample.width), top = Math.floor(y * sample.height);
      const right = Math.min(sample.width, Math.ceil((x + w) * sample.width)), bottom = Math.min(sample.height, Math.ceil((y + h) * sample.height));
      const crop = new Uint8Array((right - left) * (bottom - top) * 4);
      for (let row = top; row < bottom; row++) crop.set(sample.data.subarray((row * sample.width + left) * 4, (row * sample.width + right) * 4), (row - top) * (right - left) * 4);
      backdropStatistics = analysePhotoStatistics(crop);
    }
    return { statistics, backdropStatistics, rgba: input.output ? encode(compositor.readCompositePixelsSrgb(model).data) : null };
  } finally { compositor.dispose(); }
}
