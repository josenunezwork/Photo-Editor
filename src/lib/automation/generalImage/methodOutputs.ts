import { unzipSync, zipSync } from 'fflate';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodCandidate, LocalMethodReceipt } from './methodLocalRunner';
import type { GeneralImageMethodDefinition } from './methodTypes';

/** The rendered layer preserves the exact local result; the hidden source remains independently editable. */
export async function encodeLocalMethodOutputs(candidate: LocalMethodCandidate, method: GeneralImageMethodDefinition, receipt: LocalMethodReceipt) {
  const { source, preview, transform } = candidate;
  const result = createRasterLayer({ id: 'result', name: 'Result', width: preview.width, height: preview.height });
  const original = createRasterLayer({ id: 'source', name: 'Original', width: source.width, height: source.height,
    sourceSize: { w: source.width, h: source.height }, visible: false, hasMask: true });
  // Native sizes are integers; the quad retains the method's exact subpixel scale and translation.
  const left = transform.translateX, top = transform.translateY;
  const right = left + source.width * transform.scale, bottom = top + source.height * transform.scale;
  original.quad = { corners: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }] };
  original.effects = structuredClone([...candidate.effects]);
  const document = createDocument({ id: 'local-method', name: method.name, width: candidate.width, height: candidate.height, layers: [result, original] });
  const maskRgba = new Uint8Array(source.width * source.height * 4);
  for (let i = 0; i < candidate.mask.length; i++) {
    const offset = i * 4, alpha = candidate.mask[i]!;
    maskRgba[offset] = alpha; maskRgba[offset + 1] = alpha; maskRgba[offset + 2] = alpha; maskRgba[offset + 3] = 255;
  }
  const png = encodeRgba8Png({ width: preview.width, height: preview.height, data: preview.rgba });
  const archive = await createGimpshopArchive({ document, viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: layer => layer.id === 'result' ? { width: preview.width, height: preview.height, data: preview.rgba } : { width: source.width, height: source.height, data: source.rgba },
    readMaskPixels: layer => layer.id === 'source' ? { width: source.width, height: source.height, data: maskRgba } : null,
    // The result layer is the preview buffer already encoded for result.png; encode anything else as before.
    encodePixels: async pixels => pixels.data === preview.rgba && pixels.width === preview.width && pixels.height === preview.height
      ? png : encodeRgba8Png(pixels) });
  const files = unzipSync(archive), encoder = new TextEncoder();
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']!)) as Record<string, unknown>;
  manifest.savedAt = '1980-01-01T00:00:00.000Z';
  files['manifest.json'] = encoder.encode(JSON.stringify(manifest));
  files['method.json'] = encoder.encode(JSON.stringify(method));
  files['method-receipt.json'] = encoder.encode(JSON.stringify(receipt));
  // Finished PNG entries stay stored (as createGimpshopArchive wrote them); only the JSON entries are deflated.
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  for (const [name, bytes] of Object.entries(files)) entries[name] = name.endsWith('.png') ? [bytes, { level: 0 }] : bytes;
  const project = zipSync(entries, { level: 6, mtime: new Date(1980, 0, 1) });
  return Promise.all([{ name: 'result.png', bytes: png }, { name: 'result.gimpshop', bytes: project }]
    .map(async output => ({ ...output, sha256: await sha256Bytes(output.bytes) })));
}
