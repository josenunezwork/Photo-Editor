/**
 * The image the filters and merges in this folder take and return: straight
 * (non-premultiplied) RGBA, 8 bits per channel, row-major, `data.length ===
 * width * height * 4`. It is structurally the same as the DOM's `ImageData`
 * and `@/lib/seamCarving`'s `CarveImage`, so either passes without conversion.
 */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** Rec. 709 luma weights, applied to sRGB bytes by the stylisation and denoise ops. */
export const REC709 = [0.2126, 0.7152, 0.0722] as const;

/**
 * Returns `data`'s own `ArrayBuffer` when the view spans the whole buffer and
 * transferring ownership is allowed, avoiding a full-frame copy; otherwise
 * copies into a fresh `ArrayBuffer`.
 */
export function transferableRgbaBuffer(
  data: Uint8Array | Uint8ClampedArray,
  allowOwn = true,
): ArrayBuffer {
  if (
    allowOwn
    && data.byteOffset === 0
    && data.byteLength === data.buffer.byteLength
    && data.buffer instanceof ArrayBuffer
  ) {
    return data.buffer;
  }
  const copy = new Uint8ClampedArray(data.length);
  copy.set(data);
  return copy.buffer;
}
