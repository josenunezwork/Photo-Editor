import { fitObjectEdgeToPhoto, type ObjectEdgePhoto } from './objectEdgeFit';

/** Half width of the band a hard outline is given for the fit, in pixels. */
const BAND = 2;
/** A patch of fewer pixels than this, or than this share of the photo, is noise beside the outline and not a part. */
const CRUMB_PIXELS = 12, CRUMB_SHARE = 2e-5;
/** An opening of at most this many pixels is a glint the backdrop's colour was mistaken for. */
const PINHOLE_PIXELS = 12;
/** Larger photos get their outline from the full-size refiner, and this would hold the page too long there. */
const MOST_PIXELS = 4_000_000;
/** Partly kept pixels per outline pixel from which an outline is soft already. */
const SOFT_SHARE = 0.25;

/** Whether nearly every pixel of the outline is wholly in or wholly out. False above `MOST_PIXELS` where `fitHardCutoutEdge` is a no-op. */
export function hasHardOutline(mask: Uint8Array, width: number, height: number): boolean {
  if (mask.length > MOST_PIXELS) return false;
  let outline = 0, partial = 0;
  for (let y = 1; y < height - 1; y += 1) for (let i = y * width + 1, end = i + width - 2; i < end; i += 1) {
    const m = mask[i]!;
    if (m > 5 && m < 250) partial += 1;
    else if (m >= 250 && (mask[i - 1]! < 128 || mask[i + 1]! < 128 || mask[i - width]! < 128 || mask[i + width]! < 128)) outline += 1;
  }
  return outline > 0 && partial < outline * SOFT_SHARE;
}

/** Turns patches of `from` with at most `most` pixels, touching side by side and clear of the border, into `to`. */
function clearPatches(solid: Uint8Array, width: number, height: number, from: 0 | 1, most: number): void {
  const seen = new Uint8Array(solid.length);
  const patch = new Int32Array(solid.length);
  for (let start = 0; start < solid.length; start += 1) {
    if (seen[start] || solid[start] !== from) continue;
    let size = 1, atBorder = false;
    patch[0] = start;
    seen[start] = 1;
    for (let next = 0; next < size; next += 1) {
      const i = patch[next]!, x = i % width;
      if (x === 0 || x === width - 1 || i < width || i >= solid.length - width) atBorder = true;
      if (x > 0 && !seen[i - 1] && solid[i - 1] === from) { seen[i - 1] = 1; patch[size++] = i - 1; }
      if (x < width - 1 && !seen[i + 1] && solid[i + 1] === from) { seen[i + 1] = 1; patch[size++] = i + 1; }
      if (i >= width && !seen[i - width] && solid[i - width] === from) { seen[i - width] = 1; patch[size++] = i - width; }
      if (i + width < solid.length && !seen[i + width] && solid[i + width] === from) { seen[i + width] = 1; patch[size++] = i + width; }
    }
    if (size <= most && !atBorder) for (let k = 0; k < size; k += 1) solid[patch[k]!] = 1 - from;
  }
}

/** Mean of each pixel and its eight neighbours; the frame's border repeats. */
function soften(source: Float32Array, width: number, height: number): Float32Array {
  const across = new Float32Array(source.length), out = new Float32Array(source.length);
  for (let y = 0; y < height; y += 1) for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
    across[i] = (source[x > 0 ? i - 1 : i]! + source[i]! + source[x < width - 1 ? i + 1 : i]!) / 3;
  }
  for (let y = 0; y < height; y += 1) for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
    out[i] = (across[y > 0 ? i - width : i]! + across[i]! + across[y < height - 1 ? i + width : i]!) / 3;
  }
  return out;
}

/**
 * A cut-out on a plain backdrop is found by colour, so its outline is all or nothing: the half-covered pixels and the
 * compression noise round the product stay in it whole, and show as a pale, crumbled line on any other backdrop. This
 * clears the noise and lets the photo itself say how much of each outline pixel is product. `mask` holds 0 to 255 and
 * comes back unchanged when its outline is soft already or the photo brings its own transparency.
 */
export function fitHardCutoutEdge(mask: Uint8Array, photo: ObjectEdgePhoto): Uint8Array {
  const { width, height, data } = photo;
  if (mask.length > MOST_PIXELS || mask.length !== width * height || data.length !== mask.length * 4 || !hasHardOutline(mask, width, height)) return mask;
  for (let p = 3; p < data.length; p += 4) if (data[p] !== 255) return mask;
  const solid = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) solid[i] = mask[i]! >= 128 ? 1 : 0;
  clearPatches(solid, width, height, 1, Math.max(CRUMB_PIXELS, Math.round(mask.length * CRUMB_SHARE)));
  clearPatches(solid, width, height, 0, PINHOLE_PIXELS);
  const banded = soften(soften(Float32Array.from(solid), width, height), width, height);
  const fitted = fitObjectEdgeToPhoto(banded, photo, BAND);
  // The photo shows no edge along the outline at all: as it was found, not blurred.
  if (fitted === banded) return mask;
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(fitted[i]! * 255);
  return out;
}
