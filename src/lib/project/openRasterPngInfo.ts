/** A PNG's size and pixel format from its first 29 bytes. Apart from the OpenRaster code, which is stored in the background: restoring a backup reads its selection with this. */
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

export interface OpenRasterPngInfo {
  bitDepth: number;
  colorType: number;
  height: number;
  interlace: number;
  width: number;
}

export function readOpenRasterPngInfo(bytes: Uint8Array, label = 'PNG'): OpenRasterPngInfo {
  if (bytes.byteLength < 29 || !PNG_SIGNATURE.every((value, index) => bytes[index] === value)) {
    throw new Error(`${label} is not a valid PNG file.`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLength = view.getUint32(8, false);
  const chunkName = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);

  if (ihdrLength !== 13 || chunkName !== 'IHDR') {
    throw new Error(`${label} is missing its PNG IHDR header.`);
  }

  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);

  if (width === 0 || height === 0) {
    throw new Error(`${label} has invalid zero-sized PNG dimensions.`);
  }

  return {
    bitDepth: bytes[24] ?? 0,
    colorType: bytes[25] ?? 0,
    height,
    interlace: bytes[28] ?? 0,
    width,
  };
}
