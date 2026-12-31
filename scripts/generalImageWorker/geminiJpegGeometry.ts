/** Reads the size in the head of a JPEG. Imports nothing: the Mac app's own type check reaches this file. */
const MAX_JPEG_BYTES = 16 * 1024 * 1024;
const FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2]);
const OTHER_FRAMES = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Returns dimensions only after the complete single-frame JPEG profile is validated. */
export function readGeminiJpegGeometry(bytes: Uint8Array): Readonly<{ width: number; height: number }> | null {
  if (bytes.length < 8 || bytes.length > MAX_JPEG_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
  let offset = 2, inScan = false, foundScan = false;
  let frame: Readonly<{ width: number; height: number }> | null = null;
  while (offset + 1 < bytes.length) {
    if (inScan) {
      while (offset + 1 < bytes.length && bytes[offset] !== 0xff) offset++;
      if (offset + 1 >= bytes.length) return null;
      const markerStart = offset;
      while (offset < bytes.length && bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === undefined) return null;
      if (marker === 0 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (marker === 0xd9) return frame && foundScan && offset === bytes.length ? frame : null;
      offset = markerStart;
      inScan = false;
      continue;
    }
    if (bytes[offset] !== 0xff) return null;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xdc || marker >= 0xd0 && marker <= 0xd7 || OTHER_FRAMES.has(marker)) return null;
    if (marker === 0x01) continue;
    if (offset + 1 >= bytes.length) return null;
    const length = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (length < 2 || offset + length > bytes.length) return null;
    if (FRAME_MARKERS.has(marker)) {
      if (frame || length < 11 || bytes[offset + 2] !== 8) return null;
      const actualHeight = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const actualWidth = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const components = bytes[offset + 7]!;
      if (actualWidth < 1 || actualHeight < 1 || ![1, 3, 4].includes(components) || length !== 8 + 3 * components) return null;
      frame = Object.freeze({ width: actualWidth, height: actualHeight });
    }
    if (marker === 0xda) {
      if (!frame || length < 6) return null;
      foundScan = true;
      inScan = true;
    }
    offset += length;
  }
  return null;
}
