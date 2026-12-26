import { analyzeHoleForGuidedFill } from '@/lib/fill/guidedFillPolicy';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/textureFill';
import {
  clearInpaintWorkingProgress,
  updateInpaintWorkingProgress,
} from '@/lib/shell/inpaintModelRequest';
import type { ScratchCover } from '@/tools/paint/healScratch';
import type { HealPoint } from './healStroke';
import type { PixelRegionRect } from './regionTileHistory';

/** Minimum brush radius (layer pixels) for a dragged Healing Brush stroke to qualify as a large-object removal. */
export const LARGE_HEAL_STROKE_MIN_RADIUS = 32;
/** Soft feather rim around the swept stroke so the healed edge blends smoothly into the photo. */
const SOFT_RIM_PX = 2;
/** Padding around the stroke box for surround-structure evaluation (covers the 24 px ring + minimum known-pixel floor). */
const POLICY_RING_PAD_PX = 96;
/** Show progress + Cancel UI only after 1 s so fast heals never flash chrome. */
const LARGE_HEAL_PROGRESS_DELAY_MS = 1000;

/**
 * Margin around a Healing Brush stroke. Small strokes keep the existing 60 px surround; large broad strokes
 * widen the surround so MI-GAN and texture synthesis see the surrounding surfaces cleanly.
 */
export function largeHealStrokeMargin(radius: number, baseSurround: number): number {
  return radius >= LARGE_HEAL_STROKE_MIN_RADIUS
    ? Math.min(240, Math.max(baseSurround, Math.ceil(radius * 2.5)))
    : baseSurround;
}

/** Single-piece index map for a large stroke without per-pixel callback overhead. */
export function makeSingleHealPieces(cover: Float32Array): Int16Array {
  const pieces = new Int16Array(cover.length);
  for (let i = 0; i < cover.length; i += 1) {
    pieces[i] = cover[i]! > 0 ? 0 : -1;
  }
  return pieces;
}

/** Delayed (> 1 s) progress and Cancel controller for large Healing Brush worker fills. */
export function createLargeHealProgress(
  signal: AbortSignal,
  onCancel?: () => void,
): { readonly onProgress: (fraction: number) => void; readonly dispose: () => void } {
  let shown = false;
  let lastQuarter = -1;
  let latestFraction: number | null = null;
  let disposed = false;
  const cancel = () => { onCancel?.(); };
  const render = () => {
    if (disposed || signal.aborted) return;
    const quarter = latestFraction === null ? 0 : Math.min(3, Math.floor(latestFraction * 4));
    const label = quarter > 0 ? `Healing larger area… · ${quarter * 25}%` : 'Healing larger area…';
    updateInpaintWorkingProgress(label, latestFraction, cancel);
  };
  const timer = typeof setTimeout === 'function'
    ? setTimeout(() => {
        if (disposed || signal.aborted) return;
        shown = true;
        render();
      }, LARGE_HEAL_PROGRESS_DELAY_MS)
    : null;
  return {
    onProgress: (fraction: number) => {
      latestFraction = Math.max(0, Math.min(1, fraction));
      const quarter = Math.min(3, Math.floor(latestFraction * 4));
      if (shown && quarter > lastQuarter) {
        lastQuarter = quarter;
        render();
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      clearInpaintWorkingProgress();
    },
  };
}

/**
 * Builds a single-piece `ScratchCover` for a large broad dragged Healing Brush stroke when `findStain` and
 * `findFold` did not classify it as a thin scratch/stain. Returns `null` unless the swept area actually meets
 * the guided-fill threshold (large hole on a structured surround), keeping small strokes and even grounds untouched.
 */
export function largeHealStrokeCover(
  radius: number,
  way: readonly HealPoint[],
  rect: PixelRegionRect,
  healedBeforeStroke: Uint8Array,
): ScratchCover | null {
  if (radius < LARGE_HEAL_STROKE_MIN_RADIUS || way.length < 2) return null;

  let minX = rect.w, minY = rect.h, maxX = -1, maxY = -1;
  const reach = Math.ceil(radius + SOFT_RIM_PX);
  for (const pt of way) {
    minX = Math.min(minX, Math.floor(pt.x - reach));
    minY = Math.min(minY, Math.floor(pt.y - reach));
    maxX = Math.max(maxX, Math.ceil(pt.x + reach));
    maxY = Math.max(maxY, Math.ceil(pt.y + reach));
  }
  const x0 = Math.max(0, minX);
  const y0 = Math.max(0, minY);
  const x1 = Math.min(rect.w, maxX);
  const y1 = Math.min(rect.h, maxY);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 96 || h < 96) return null;

  // Subsample dense pointer trails and rasterize each segment strictly inside its padded bbox.
  const stride = Math.max(1, Math.floor(way.length / 48));
  const pts: HealPoint[] = [];
  for (let i = 0; i < way.length; i += stride) pts.push(way[i]!);
  if (pts[pts.length - 1] !== way[way.length - 1]) pts.push(way[way.length - 1]!);

  const cover = new Float32Array(w * h);
  const innerR = Math.max(1, radius - SOFT_RIM_PX);
  const outerR = radius + SOFT_RIM_PX;
  const innerRSq = innerR * innerR;
  const outerRSq = outerR * outerR;
  const invFeather = outerR > innerR ? 1 / (outerR - innerR) : 0;
  let holePixels = 0;

  for (let k = 1; k < pts.length; k += 1) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const sx0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - outerR) - x0);
    const sy0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - outerR) - y0);
    const sx1 = Math.min(w, Math.ceil(Math.max(a.x, b.x) + outerR) - x0);
    const sy1 = Math.min(h, Math.ceil(Math.max(a.y, b.y) + outerR) - y0);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const invLenSq = lenSq > 1e-6 ? 1 / lenSq : 0;

    for (let y = sy0; y < sy1; y += 1) {
      const py = y0 + y + 0.5;
      const row = y * w;
      const rRow = (y0 + y) * rect.w + x0;
      for (let x = sx0; x < sx1; x += 1) {
        const idx = row + x;
        const prev = cover[idx]!;
        if (prev >= 1) continue;
        const px = x0 + x + 0.5;
        let dSq: number;
        if (invLenSq === 0) {
          const ex = px - a.x;
          const ey = py - a.y;
          dSq = ex * ex + ey * ey;
        } else {
          let t = ((px - a.x) * dx + (py - a.y) * dy) * invLenSq;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const ex = px - (a.x + t * dx);
          const ey = py - (a.y + t * dy);
          dSq = ex * ex + ey * ey;
        }
        if (dSq >= outerRSq) continue;
        const alpha = dSq <= innerRSq ? 1 : Math.max(0, Math.min(1, (outerR - Math.sqrt(dSq)) * invFeather));
        if (alpha <= prev) continue;
        cover[idx] = alpha;
        if (prev <= 0.25 && alpha > 0.25 && healedBeforeStroke[(rRow + x) * 4 + 3] === 255) {
          holePixels += 1;
        }
      }
    }
  }
  if (holePixels < 36_000) return null;

  // Evaluate surround structure on a tight padded crop around the stroke instead of scanning the full 24 MP region.
  const px0 = Math.max(0, x0 - POLICY_RING_PAD_PX);
  const py0 = Math.max(0, y0 - POLICY_RING_PAD_PX);
  const px1 = Math.min(rect.w, x1 + POLICY_RING_PAD_PX);
  const py1 = Math.min(rect.h, y1 + POLICY_RING_PAD_PX);
  const pw = px1 - px0;
  const ph = py1 - py0;
  const subPixels = new Uint8Array(pw * ph * 4);
  const subState = new Uint8Array(pw * ph);
  const cxOff = x0 - px0;
  const cyOff = y0 - py0;
  for (let y = 0; y < ph; y += 1) {
    const srcStart = ((py0 + y) * rect.w + px0) * 4;
    const dstRow = y * pw;
    subPixels.set(healedBeforeStroke.subarray(srcStart, srcStart + pw * 4), dstRow * 4);
    const inCoverY = y >= cyOff && y < cyOff + h;
    const coverRow = (y - cyOff) * w;
    for (let x = 0; x < pw; x += 1) {
      if (subPixels[(dstRow + x) * 4 + 3] !== 255) {
        subState[dstRow + x] = FILL_IGNORED;
      } else if (inCoverY && x >= cxOff && x < cxOff + w && cover[coverRow + x - cxOff]! > 0.25) {
        subState[dstRow + x] = FILL_HOLE;
      } else {
        subState[dstRow + x] = FILL_KNOWN;
      }
    }
  }

  // Only replace the dab-by-dab stroke when the guided-fill policy says MI-GAN will genuinely help here.
  const decision = analyzeHoleForGuidedFill(pw, ph, subPixels, subState);
  if (!decision.useGuided) return null;

  return { rect: { x: x0, y: y0, w, h }, cover };
}
