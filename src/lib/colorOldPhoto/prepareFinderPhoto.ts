import type { HandPhoto } from '@/lib/hand/snapPath';
import { findFading, type Fading } from '@/lib/restoreOldPhoto/findFading';
import { findLines, lengthOf, type FoundLine } from '@/lib/restoreOldPhoto/findLines';
import { hasRim, LEAST_RIM_RING, reachBeside, RIM_RING, WIDE_SCRATCH } from '@/lib/restoreOldPhoto/scratchRim';
import type { Point } from '@/model/types';

/**
 * Certainty threshold for white scratches on the finder-only copy (real scratches score 0.78–1.00; scene railings score 0.65–0.68).
 * Matches `readOldPhoto.ts`'s `LINE` / `speaks` gate so single cables or thin bright edges on clean photos never trigger.
 */
const SCRATCH_CERTAINTY = 0.78;
const ALONE_CERTAINTY = 0.948;
const ALONE_LONG = 0.15;
const MIN_SCRATCHES = 3;

const clamp = (value: number, low = 0, high = 1): number => Math.max(low, Math.min(high, value));

const touchesBothEdges = (points: readonly Point[], width: number, height: number): boolean =>
  points.length >= 2 && [points[0]!, points.at(-1)!].every(({ x, y }) => Math.min(x, y, width - 1 - x, height - 1 - y) < 2);

/**
 * Whether a sure fading diagnosis warrants building a finder-only copy.
 * Keeps warm tone on monochrome prints (stripping warm sepia to cold gray hurts the person model on bare arms/chest).
 */
export function hasFinderFading(fading: Fading): boolean {
  return fading.isSure && Boolean(fading.contrast ?? fading.faded ?? (fading.yellowing && !fading.yellowing.monochrome));
}

/** Smoothly bridges detected white scratches via sparse harmonic relaxation so finders see continuous surfaces. */
function bridgeScratches(photo: HandPhoto, lines: readonly FoundLine[]): HandPhoto {
  const { width, height, data } = photo;
  const mask = new Uint8Array(width * height);
  const marked: number[] = [];
  const radius = Math.max(LEAST_RIM_RING, Math.max(width, height) * RIM_RING);

  for (const line of lines) {
    const own = Math.max(3, line.halfWidth + 2.2);
    // Keep `mendLines.ts`'s `WIDE` width guard for hair-thin scratches; still widen edge-to-edge bent-corner folds with dark shadows.
    const canWiden = line.halfWidth >= radius * WIDE_SCRATCH || touchesBothEdges(line.points, width, height);
    const reach = canWiden && hasRim(photo, line.points, own, own + 4) ? reachBeside(photo, line.points, own, radius) : own;
    const rad = Math.ceil(reach), reachSq = reach * reach;
    for (let i = 0; i + 1 < line.points.length; i += 1) {
      const p = line.points[i]!, q = line.points[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y)));
      for (let s = 0; s <= steps; s += 1) {
        const cx = p.x + ((q.x - p.x) * s) / steps;
        const cy = p.y + ((q.y - p.y) * s) / steps;
        const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(height - 1, Math.ceil(cy + rad));
        const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(width - 1, Math.ceil(cx + rad));
        for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
          if ((x - cx) ** 2 + (y - cy) ** 2 <= reachSq) {
            const idx = y * width + x;
            if (!mask[idx]) { mask[idx] = 1; marked.push(idx); }
          }
        }
      }
    }
  }
  if (!marked.length) return photo;

  const rF = new Float32Array(width * height);
  const gF = new Float32Array(width * height);
  const bF = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    rF[i] = data[i * 4]!;
    gF[i] = data[i * 4 + 1]!;
    bF[i] = data[i * 4 + 2]!;
  }
  const known = Uint8Array.from(mask, (v) => (v ? 0 : 1));
  let remaining = marked;
  for (let ring = 0; ring < 30 && remaining.length > 0; ring += 1) {
    const next: number[] = [];
    const filled: number[] = [];
    for (const idx of remaining) {
      const x = idx % width, y = (idx - x) / width;
      let sr = 0, sg = 0, sb = 0, count = 0;
      if (x > 0 && known[idx - 1]) { sr += rF[idx - 1]!; sg += gF[idx - 1]!; sb += bF[idx - 1]!; count += 1; }
      if (x < width - 1 && known[idx + 1]) { sr += rF[idx + 1]!; sg += gF[idx + 1]!; sb += bF[idx + 1]!; count += 1; }
      if (y > 0 && known[idx - width]) { sr += rF[idx - width]!; sg += gF[idx - width]!; sb += bF[idx - width]!; count += 1; }
      if (y < height - 1 && known[idx + width]) { sr += rF[idx + width]!; sg += gF[idx + width]!; sb += bF[idx + width]!; count += 1; }
      if (count > 0) {
        rF[idx] = sr / count; gF[idx] = sg / count; bF[idx] = sb / count;
        filled.push(idx);
      } else {
        next.push(idx);
      }
    }
    for (const idx of filled) known[idx] = 1;
    remaining = next;
  }
  for (let pass = 0; pass < 36; pass += 1) {
    for (const idx of marked) {
      const x = idx % width, y = (idx - x) / width;
      let sr = 0, sg = 0, sb = 0, count = 0;
      if (x > 0) { sr += rF[idx - 1]!; sg += gF[idx - 1]!; sb += bF[idx - 1]!; count += 1; }
      if (x < width - 1) { sr += rF[idx + 1]!; sg += gF[idx + 1]!; sb += bF[idx + 1]!; count += 1; }
      if (y > 0) { sr += rF[idx - width]!; sg += gF[idx - width]!; sb += bF[idx - width]!; count += 1; }
      if (y < height - 1) { sr += rF[idx + width]!; sg += gF[idx + width]!; sb += bF[idx + width]!; count += 1; }
      if (count > 0) {
        rF[idx] = rF[idx]! + 1.45 * (sr / count - rF[idx]!);
        gF[idx] = gF[idx]! + 1.45 * (sg / count - gF[idx]!);
        bF[idx] = bF[idx]! + 1.45 * (sb / count - bF[idx]!);
      }
    }
  }
  const out = new Uint8ClampedArray(data);
  for (const idx of marked) {
    out[idx * 4] = Math.round(clamp(rF[idx]!, 0, 255));
    out[idx * 4 + 1] = Math.round(clamp(gF[idx]!, 0, 255));
    out[idx * 4 + 2] = Math.round(clamp(bF[idx]!, 0, 255));
  }
  return { width, height, data: out };
}

/** Undoes sure contrast veil, dye fading and color-print yellowing on a copy used only by the finders. */
function removeFading(photo: HandPhoto, fading: Fading): HandPhoto {
  let { contrast } = fading;
  const { faded, yellowing } = fading;
  if (contrast && fading.isMonochrome) {
    // Finder-only copy lifts deep veil past `findFading`'s visual `MOST_VEIL = 40` cap so double-faded B&W prints regain full contrast.
    const step = Math.max(1, Math.floor(Math.sqrt((photo.width * photo.height) / 20_000)));
    const lumas: number[] = [];
    for (let y = 0; y < photo.height; y += step) for (let x = 0; x < photo.width; x += step) {
      const at = (y * photo.width + x) * 4;
      lumas.push(0.2126 * photo.data[at]! + 0.7152 * photo.data[at + 1]! + 0.0722 * photo.data[at + 2]!);
    }
    lumas.sort((a, b) => a - b);
    const p005 = lumas[Math.floor(lumas.length * 0.005)] ?? 0;
    const p995 = lumas[Math.floor(lumas.length * 0.995)] ?? 255;
    const low = clamp((p005 - 10) / 255, contrast.lowInput, 0.35);
    const high = Math.min(contrast.highInput, clamp((p995 + 15) / 255, low + 0.25, 1));
    contrast = { lowInput: low, highInput: high, gamma: contrast.gamma };
  }
  const colorYellowing = yellowing && !yellowing.monochrome ? yellowing : null;
  if (!contrast && !faded && !colorYellowing) return photo;

  const out = new Uint8ClampedArray(photo.data);
  const stretch = (value: number, low: number, high: number, gamma: number): number => {
    const t = clamp((value - low) / Math.max(1e-4, high - low));
    return gamma === 1 ? t : t ** (1 / gamma);
  };
  for (let i = 0; i < out.length; i += 4) {
    let r = out[i]! / 255, g = out[i + 1]! / 255, b = out[i + 2]! / 255;
    if (contrast) {
      r = stretch(r, contrast.lowInput, contrast.highInput, contrast.gamma);
      g = stretch(g, contrast.lowInput, contrast.highInput, contrast.gamma);
      b = stretch(b, contrast.lowInput, contrast.highInput, contrast.gamma);
    }
    if (faded) {
      r = stretch(r, faded.red[0], faded.red[1], faded.red[2]);
      g = stretch(g, faded.green[0], faded.green[1], faded.green[2]);
      b = stretch(b, faded.blue[0], faded.blue[1], faded.blue[2]);
    }
    if (colorYellowing) {
      r = clamp(r * colorYellowing.gains[0]);
      g = clamp(g * colorYellowing.gains[1]);
      b = clamp(b * colorYellowing.gains[2]);
    }
    out[i] = Math.round(r * 255);
    out[i + 1] = Math.round(g * 255);
    out[i + 2] = Math.round(b * 255);
  }
  return { width: photo.width, height: photo.height, data: out };
}

/**
 * Prepares a clean, full-contrast, scratch-bridged copy of a faded or scratched old print for the object finder,
 * person maps, and click segmenter only. Clean photos return unchanged (`changed: false`) with zero pixel edits.
 * Colors still render onto the original photo so scratches stay until the person removes them.
 */
export function prepareFinderPhoto(photo: HandPhoto, knownFading?: Fading): { readonly photo: HandPhoto; readonly changed: boolean } {
  const rawView = new Uint8Array(photo.data.buffer, photo.data.byteOffset, photo.data.byteLength);
  const fading0 = knownFading ?? findFading({ width: photo.width, height: photo.height, data: rawView }, false);
  const hasSureFading0 = hasFinderFading(fading0);
  const longEdge = Math.max(photo.width, photo.height);
  const seen = findLines({ width: photo.width, height: photo.height, data: rawView }, SCRATCH_CERTAINTY);
  const speaks = seen.some(({ certainty, points }) => certainty >= ALONE_CERTAINTY && lengthOf(points) >= ALONE_LONG * longEdge) || seen.length >= MIN_SCRATCHES;
  const lines = speaks || (hasSureFading0 && seen.length > 0) ? seen : [];

  const bridged = lines.length > 0 ? bridgeScratches(photo, lines) : photo;
  const fading = lines.length > 0
    ? findFading({ width: bridged.width, height: bridged.height, data: new Uint8Array(bridged.data.buffer, bridged.data.byteOffset, bridged.data.byteLength) }, false)
    : fading0;
  const useFading = hasFinderFading(fading);
  if (!lines.length && !useFading) return { photo, changed: false };
  return { photo: useFading ? removeFading(bridged, fading) : bridged, changed: true };
}
