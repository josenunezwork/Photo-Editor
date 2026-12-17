import { checkedRgba16BufferByteLength } from '@/lib/dimensions';

/** Binary framing for `.gimpshop` V8 deep raster layer assets (`layers/<id>.deep.bin`). */
export const DEEP_RASTER_ASSET_MAGIC = [0x47, 0x53, 0x44, 0x50] as const; // 'GSDP'
export const DEEP_RASTER_ASSET_VERSION = 1 as const;
export const DEEP_RASTER_HEADER_BYTES = 16;

export type DeepProjectRasterFormat = 'rgba16f-half' | 'rgba16-srgb';

export interface DeepProjectRasterPixels {
  readonly format: DeepProjectRasterFormat;
  readonly width: number;
  readonly height: number;
  /** Four little-endian 16-bit samples per pixel (`rgba16f-half`: binary16 linear; `rgba16-srgb`: u16 sRGB). */
  readonly data: Uint16Array;
}

const FORMAT_TO_CODE: Record<DeepProjectRasterFormat, number> = {
  'rgba16f-half': 1,
  'rgba16-srgb': 2,
};

const CODE_TO_FORMAT: Record<number, DeepProjectRasterFormat> = {
  1: 'rgba16f-half',
  2: 'rgba16-srgb',
};

export function isDeepProjectRasterFormat(value: unknown): value is DeepProjectRasterFormat {
  return value === 'rgba16f-half' || value === 'rgba16-srgb';
}

export function encodeDeepRasterAsset(pixels: DeepProjectRasterPixels): Uint8Array {
  if (!isDeepProjectRasterFormat(pixels.format)) {
    throw new Error('Unsupported deep project raster pixel format.');
  }
  const payloadBytes = checkedRgba16BufferByteLength(pixels.width, pixels.height, 'Deep project raster');
  if (pixels.data.byteLength !== payloadBytes) {
    throw new Error('Deep project raster buffer length does not match its dimensions.');
  }
  const out = new Uint8Array(DEEP_RASTER_HEADER_BYTES + payloadBytes);
  out[0] = DEEP_RASTER_ASSET_MAGIC[0];
  out[1] = DEEP_RASTER_ASSET_MAGIC[1];
  out[2] = DEEP_RASTER_ASSET_MAGIC[2];
  out[3] = DEEP_RASTER_ASSET_MAGIC[3];
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(4, DEEP_RASTER_ASSET_VERSION, true);
  view.setUint16(6, FORMAT_TO_CODE[pixels.format], true);
  view.setUint32(8, pixels.width, true);
  view.setUint32(12, pixels.height, true);
  const sampleCount = pixels.data.length;
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = pixels.data[i]!;
    const at = DEEP_RASTER_HEADER_BYTES + i * 2;
    out[at] = sample & 0xff;
    out[at + 1] = (sample >>> 8) & 0xff;
  }
  return out;
}

export function decodeDeepRasterAsset(
  bytes: Uint8Array,
  expected?: { readonly width: number; readonly height: number; readonly format?: DeepProjectRasterFormat },
): DeepProjectRasterPixels {
  if (
    bytes.byteLength < DEEP_RASTER_HEADER_BYTES
    || bytes[0] !== DEEP_RASTER_ASSET_MAGIC[0]
    || bytes[1] !== DEEP_RASTER_ASSET_MAGIC[1]
    || bytes[2] !== DEEP_RASTER_ASSET_MAGIC[2]
    || bytes[3] !== DEEP_RASTER_ASSET_MAGIC[3]
  ) {
    throw new Error('This .gimpshop deep raster asset is malformed.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint16(4, true);
  if (version !== DEEP_RASTER_ASSET_VERSION) {
    throw new Error(`Unsupported deep raster asset version (${String(version)}).`);
  }
  const format = CODE_TO_FORMAT[view.getUint16(6, true)];
  if (!format) {
    throw new Error('Unsupported deep raster asset pixel format.');
  }
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  const payloadBytes = checkedRgba16BufferByteLength(width, height, 'Deep project raster');
  if (bytes.byteLength !== DEEP_RASTER_HEADER_BYTES + payloadBytes) {
    throw new Error('This .gimpshop deep raster asset payload length does not match its header.');
  }
  if (expected) {
    if (width !== expected.width || height !== expected.height) {
      throw new Error('This .gimpshop deep raster asset dimensions do not match its layer.');
    }
    if (expected.format && format !== expected.format) {
      throw new Error('This .gimpshop deep raster asset format does not match its manifest.');
    }
  }
  const sampleCount = payloadBytes >>> 1;
  const data = new Uint16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const at = DEEP_RASTER_HEADER_BYTES + i * 2;
    data[i] = bytes[at]! | (bytes[at + 1]! << 8);
  }
  return { format, width, height, data };
}

export function parseDeepLayerFields(
  type: string,
  assetValue: unknown,
  formatValue: unknown,
): { deepRasterAsset?: string; deepRasterFormat?: DeepProjectRasterFormat } {
  const asset = typeof assetValue === 'string' && assetValue.length > 0 ? assetValue : null;
  if (asset === null && (formatValue === undefined || formatValue === null)) return {};
  if (type !== 'raster' || !asset || !isDeepProjectRasterFormat(formatValue)) {
    throw new Error('This .gimpshop file contains an invalid deep raster declaration.');
  }
  return { deepRasterAsset: asset, deepRasterFormat: formatValue };
}

export function validateDeepLayerAsset(
  layer: { readonly deepRasterAsset?: string; readonly deepRasterFormat?: DeepProjectRasterFormat; readonly sourceSize: { readonly w: number; readonly h: number } },
  files: Record<string, Uint8Array>,
): void {
  if (!layer.deepRasterAsset) return;
  const bytes = files[layer.deepRasterAsset];
  if (!bytes) throw new Error('Project asset "' + layer.deepRasterAsset + '" is missing.');
  decodeDeepRasterAsset(bytes, { width: layer.sourceSize.w, height: layer.sourceSize.h, format: layer.deepRasterFormat });
}

export function readProjectDeepRasterAsset(
  project: { readonly files: Record<string, Uint8Array> },
  path: string,
): DeepProjectRasterPixels {
  const bytes = project.files[path];
  if (!bytes) throw new Error(`Project asset "${path}" is missing.`);
  return decodeDeepRasterAsset(bytes);
}
