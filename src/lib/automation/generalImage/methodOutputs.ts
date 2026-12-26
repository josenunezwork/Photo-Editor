import { unzipSync, zipSync, zlibSync } from 'fflate';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { encodeRgba8Png, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodCandidate, LocalMethodReceipt } from './methodLocalRunner';
import type { GeneralImageMethodDefinition } from './methodTypes';


const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) crc = CRC_TABLE[(crc ^ out[i]!) & 255]! ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return out;
}

/**
 * The mask as the RGBA8 PNG the strict native reader requires (R=G=B=value, A=255), written without building the
 * 4-byte-per-pixel buffer and without per-row filter scoring: the first row is unfiltered and every later row is
 * Up-filtered, which is all zero where the mask repeats the row above. Decodes to the same pixels as
 * `encodeRgba8Png` of the expanded mask.
 */
export function encodeMaskRgbaPng(mask: Uint8Array, width: number, height: number, level: 1 | 6): Uint8Array {
  const stride = width * 4, raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1) + 1, row = y * width;
    if (y === 0) {
      raw[dst - 1] = 0;
      for (let x = 0; x < width; x++) { const v = mask[x]!, o = dst + x * 4; raw[o] = v; raw[o + 1] = v; raw[o + 2] = v; raw[o + 3] = 255; }
    } else {
      raw[dst - 1] = 2;
      // The alpha byte is 255 on both rows, so its Up residual stays 0.
      for (let x = 0; x < width; x++) { const d = (mask[row + x]! - mask[row - width + x]!) & 255, o = dst + x * 4; raw[o] = d; raw[o + 1] = d; raw[o + 2] = d; }
    }
  }
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height); header[8] = 8; header[9] = 6;
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), pngChunk('IHDR', header), pngChunk('IDAT', zlibSync(raw, { level })), pngChunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

/** The three PNG encoders of a Method save. Every one must decode to exactly the pixels it was given. */
export interface LocalMethodPngEncoders {
  /** result.png, reused as the visible result layer. */
  readonly result: (pixels: Rgba8Pixels) => Uint8Array;
  /** The hidden original layer. */
  readonly hidden: (pixels: Rgba8Pixels) => Uint8Array;
  /** The hidden mask, one byte per pixel, as an RGBA8 PNG (R=G=B=value, A=255). */
  readonly mask: (mask: Uint8Array, width: number, height: number) => Uint8Array;
}

/** The JS encoders: the browser and every caller that passes none get these bytes. */
export const JS_LOCAL_METHOD_PNG_ENCODERS: LocalMethodPngEncoders = {
  result: pixels => encodeRgba8Png(pixels),
  // Deflated at level 1: identical pixels, about half the time, a larger archive entry.
  hidden: pixels => encodeRgba8Png(pixels, { level: 1 }),
  mask: (mask, width, height) => encodeMaskRgbaPng(mask, width, height, 1),
};

/** The rendered layer preserves the exact local result; the hidden source remains independently editable. */
export async function encodeLocalMethodOutputs(candidate: LocalMethodCandidate, method: GeneralImageMethodDefinition, receipt: LocalMethodReceipt,
  encoders: LocalMethodPngEncoders = JS_LOCAL_METHOD_PNG_ENCODERS) {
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
  const png = encoders.result({ width: preview.width, height: preview.height, data: preview.rgba });
  const archive = await createGimpshopArchive({ document, viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: layer => layer.id === 'result' ? { width: preview.width, height: preview.height, data: preview.rgba } : { width: source.width, height: source.height, data: source.rgba },
    readMaskPixels: layer => layer.id === 'source' ? { width: source.width, height: source.height, data: candidate.mask } : null,
    // The result layer is the preview buffer already encoded for result.png. The hidden mask is written directly from its
    // one-byte-per-pixel values (same RGBA8 PNG, no expanded buffer). The hidden source layer uses the faster setting.
    encodePixels: async pixels => pixels.data === preview.rgba && pixels.width === preview.width && pixels.height === preview.height
      ? png : pixels.data === candidate.mask ? encoders.mask(candidate.mask, source.width, source.height)
      : encoders.hidden(pixels) });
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
  return Promise.all([{ name: 'result.png', bytes: png }, { name: `result${PROJECT_FILE_EXTENSION}`, bytes: project }]
    .map(async output => ({ ...output, sha256: await sha256Bytes(output.bytes) })));
}
