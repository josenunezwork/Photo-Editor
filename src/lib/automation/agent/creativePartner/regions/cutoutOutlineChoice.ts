import { labelComponents } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField, sampleStudioSweepAt, sweepShadowWeight, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { settleSubjectEdge } from '@/lib/selection/subjectEdge';
import { fitSubjectOutline } from '@/lib/selection/subjectOutline';
import { leastProduct } from './backdropReach';

export interface CutoutOutlineChoiceInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  /** Finished subject-finder alpha (0..255) on the working grid. */
  readonly finderAlpha: Uint8Array;
  /** Pre-finish finder alpha (before notch-filling), used only to re-open proven backdrop gaps. */
  readonly rawFinderAlpha?: Uint8Array | null;
  /** Classical plain-wall / studio-glass alpha (0..255) on the same grid, if the wall route separated the photo. */
  readonly wallAlpha?: Uint8Array | null;
  /** True when `wallAlpha` came from the refractive glass route (`STUDIO_GLASS_SUBJECT_ROUTE`). */
  readonly wallIsGlass?: boolean;
  readonly hasFace?: boolean;
  readonly guidedByRegion?: boolean;
  readonly sweep?: StudioSweepField | null;
}

export interface CutoutOutlineChoiceResult {
  readonly alpha: Uint8Array;
  /** True when the outline was adjusted from `finderAlpha` (interior protection, wall part recovery, or gap reopen). */
  readonly modified: boolean;
}

function isInteriorOnePx(mask: Uint8Array, width: number, height: number, x: number, y: number): boolean {
  if (x < 1 || x >= width - 1 || y < 1 || y >= height - 1) return false;
  const i = y * width + x;
  return mask[i - 1]! >= 128 && mask[i + 1]! >= 128
    && mask[i - width]! >= 128 && mask[i + width]! >= 128;
}

/**
 * Chooses the cleaner subject outline by measuring the finished finder matte against the photo's backdrop and,
 * when available, the classical plain-wall outline.
 *
 * - Where both outlines agree within a few pixels, keeps the finder's soft edge.
 * - Where the finder keeps a piece the wall way calls wall (such as a pale sole), the finder stays.
 * - Where the wall way keeps a genuine product piece the finder dropped (pale vase rim, white-on-white body,
 *   thin wire, refractive glass, or enclosed hole) — and not a soft cast floor shadow — restores that piece
 *   and re-settles its edge.
 * - Where post-finish notch-filling closed a backdrop opening that both the raw finder and wall outline left
 *   open, re-opens that backdrop gap.
 */
export function chooseCutoutOutline(input: CutoutOutlineChoiceInput): CutoutOutlineChoiceResult {
  const { width, height, rgba, finderAlpha, rawFinderAlpha, wallAlpha, wallIsGlass, hasFace, guidedByRegion } = input;
  const n = width * height;
  if (width < 1 || height < 1 || finderAlpha.length !== n || rgba.length !== n * 4 || guidedByRegion || hasFace) {
    return { alpha: finderAlpha, modified: false };
  }

  const out = finderAlpha.slice();
  const changed = new Uint8Array(n);
  let modified = false;
  const protectedInterior = new Uint8Array(n);
  const sweep = input.sweep !== undefined ? input.sweep : estimateStudioSweepField({ width, height, data: rgba });

  const bgSample = new Float64Array(3);
  const bgAt = (x: number, y: number): Float64Array => {
    if (sweep) {
      const sx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
      const sy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
      sampleStudioSweepAt(sweep, sx, sy, bgSample);
      return bgSample;
    }
    bgSample[0] = rgba[0]!;
    bgSample[1] = rgba[1]!;
    bgSample[2] = rgba[2]!;
    return bgSample;
  };

  // 1. Recover pale interior parts that backdrop flood-fill cannot reach (e.g. white cup on cream, pale laces),
  //    never filling an enclosed opening (e.g. a mug handle hole) whose color is close to the wall.
  const least = leastProduct(width, height, rgba, out);
  if (least && least !== 'unsure') {
    const leastOnly = new Uint8Array(n);
    let leastOnlyCount = 0;
    for (let i = 0; i < n; i += 1) {
      if (least[i]! >= 128 && out[i]! < 128) {
        leastOnly[i] = 1;
        leastOnlyCount += 1;
      }
    }
    const skipLeast = new Uint8Array(n);
    if (leastOnlyCount > 0) {
      const { components, labels } = labelComponents(leastOnly, width, height, 4);
      for (const comp of components) {
        let touchFinder = 0;
        let touchOut = 0;
        let distSum = 0;
        let chromaSum = 0;
        const { x: bx, y: by, width: bw, height: bh } = comp.box;
        for (let y = by; y < by + bh; y += 1) {
          for (let x = bx; x < bx + bw; x += 1) {
            const i = y * width + x;
            if (labels[i] !== comp.id) continue;
            const p = i * 4;
            const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
            const bg = bgAt(x, y);
            distSum += Math.max(Math.abs(r - bg[0]!), Math.abs(g - bg[1]!), Math.abs(b - bg[2]!));
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;
            const bgLuma = 0.299 * bg[0]! + 0.587 * bg[1]! + 0.114 * bg[2]!;
            const sc = bgLuma > 8 ? luma / bgLuma : 1;
            chromaSum += Math.max(Math.abs(r - bg[0]! * sc), Math.abs(g - bg[1]! * sc), Math.abs(b - bg[2]! * sc));
            for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
              if (nx < 0 || nx >= width || ny < 0 || ny >= height) { touchOut += 1; continue; }
              const j = ny * width + nx;
              if (labels[j] === comp.id) continue;
              if (out[j]! >= 128) touchFinder += 1;
              else touchOut += 1;
            }
          }
        }
        const enclosed = touchOut === 0 || touchFinder / Math.max(1, touchFinder + touchOut) >= 0.7;
        if (enclosed && distSum / comp.pixels < 32 && chromaSum / comp.pixels < 18) {
          for (let y = by; y < by + bh; y += 1) {
            for (let x = bx; x < bx + bw; x += 1) {
              const i = y * width + x;
              if (labels[i] === comp.id) skipLeast[i] = 1;
            }
          }
        }
      }
    }
    for (let i = 0; i < n; i += 1) {
      if (!skipLeast[i] && least[i]! > out[i]!) {
        out[i] = least[i]!;
        changed[i] = 1;
        if (least[i]! >= 180) protectedInterior[i] = 1;
        modified = true;
      }
    }
  }

  // 2. Compare finder against plain-wall / glass outline: keep real product parts dropped by finder, reject floor cast shadows.
  if (wallAlpha && wallAlpha.length === n) {
    let finderTop = height;
    let finderBottom = 0;
    const wallOnly = new Uint8Array(n);
    let wallOnlyCount = 0;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        if (out[i]! >= 128) {
          if (y < finderTop) finderTop = y;
          if (y > finderBottom) finderBottom = y;
        } else if (wallAlpha[i]! >= 128) {
          wallOnly[i] = 1;
          wallOnlyCount += 1;
        }
      }
    }
    const floorBandY = finderTop <= finderBottom
      ? finderTop + Math.round((finderBottom - finderTop) * 0.65)
      : Math.round(height * 0.65);

    if (wallOnlyCount > 0) {
      const { components, labels } = labelComponents(wallOnly, width, height, 4);
      for (const comp of components) {
        if (comp.pixels < 8) continue;
        let touchFinder = 0;
        let touchOrigFinder = 0;
        let touchOut = 0;
        let shadeSum = 0;
        let nonShade = 0;
        let distSum = 0;
        let chromaDistSum = 0;
        let brighterCount = 0;
        let outerStepSum = 0;
        let outerStepN = 0;
        const { x: bx, y: by, width: bw, height: bh } = comp.box;
        for (let y = by; y < by + bh; y += 1) {
          for (let x = bx; x < bx + bw; x += 1) {
            const i = y * width + x;
            if (labels[i] !== comp.id) continue;
            const p = i * 4;
            const r = rgba[p]!;
            const g = rgba[p + 1]!;
            const b = rgba[p + 2]!;
            const bg = bgAt(x, y);
            const sw = sweepShadowWeight(r, g, b, bg);
            shadeSum += sw;
            const d = Math.max(Math.abs(r - bg[0]!), Math.abs(g - bg[1]!), Math.abs(b - bg[2]!));
            distSum += d;
            if (sw < 0.35 && d >= 5) nonShade += 1;
            const luma = 0.299 * r + 0.587 * g + 0.114 * b;
            const bgLuma = 0.299 * bg[0]! + 0.587 * bg[1]! + 0.114 * bg[2]!;
            if (luma >= bgLuma - 2) brighterCount += 1;
            // Luminance-normalized chromatic deviation from the wall (cast shadows darken the wall with low chroma shift).
            const scaleBg = bgLuma > 8 ? luma / bgLuma : 1;
            const cd = Math.max(
              Math.abs(r - bg[0]! * scaleBg),
              Math.abs(g - bg[1]! * scaleBg),
              Math.abs(b - bg[2]! * scaleBg),
            );
            chromaDistSum += cd;

            const neighbors: readonly (readonly [number, number])[] = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
            for (const [nx, ny] of neighbors) {
              if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
                touchOut += 1;
                continue;
              }
              const j = ny * width + nx;
              if (labels[j] === comp.id) continue;
              if (out[j]! >= 128) {
                touchFinder += 1;
                if (finderAlpha[j]! >= 128) touchOrigFinder += 1;
              } else {
                touchOut += 1;
                const ox = Math.max(0, Math.min(width - 1, x + (nx - x) * 3));
                const oy = Math.max(0, Math.min(height - 1, y + (ny - y) * 3));
                const ix = Math.max(0, Math.min(width - 1, x - (nx - x) * 2));
                const iy = Math.max(0, Math.min(height - 1, y - (ny - y) * 2));
                const op = (oy * width + ox) * 4;
                const ip = (iy * width + ix) * 4;
                const step = Math.max(
                  Math.abs(rgba[ip]! - rgba[op]!),
                  Math.abs(rgba[ip + 1]! - rgba[op + 1]!),
                  Math.abs(rgba[ip + 2]! - rgba[op + 2]!),
                );
                outerStepSum += step;
                outerStepN += 1;
              }
            }
          }
        }
        const rim = Math.max(1, touchFinder + touchOut);
        const touchShare = touchFinder / rim;
        const enclosed = touchOut === 0 || touchOrigFinder / rim >= 0.68;
        const joinsBroadly = touchShare >= 0.14;
        const meanShade = shadeSum / comp.pixels;
        const meanDist = distSum / comp.pixels;
        const meanChromaDist = chromaDistSum / comp.pixels;
        const nonShadeShare = nonShade / comp.pixels;
        const brighterShare = brighterCount / comp.pixels;
        const meanOuterStep = outerStepSum / Math.max(1, outerStepN);
        const aboveFloorBand = comp.box.y + comp.box.height * 0.5 < floorBandY;

        // An enclosed opening in finderAlpha (e.g. a mug handle hole) is always marked 255 by classical
        // border flood-fill; only fill it back if it is unmistakably not shaded/bounced wall.
        const isEnclosedHole = enclosed && meanDist >= 35 && meanChromaDist >= 18 && meanShade < 0.25;
        // Upper-body piece dropped by finder (top rim of white vase, bottle cap wire, strap) — never an enclosed backdrop hole.
        const isUpperPart = !enclosed && aboveFloorBand && touchFinder >= 2 && meanDist >= 5 && meanOuterStep >= 10
          && (joinsBroadly || comp.pixels <= 800) && (meanShade < 0.7 || brighterShare >= 0.45 || meanDist >= 8);
        // Broadly joined non-shadow product piece in the lower band (white sole, light shoe heel on gray wall).
        const isFloorProductPart = !enclosed && joinsBroadly && comp.pixels >= 16
          && ((brighterShare >= 0.45 && meanDist >= 3.5 && meanOuterStep >= 6)
            || (meanShade < 0.25 && nonShadeShare >= 0.6 && meanChromaDist >= 20 && meanOuterStep >= 14));
        // Thin wire, lace, or strap attached to finder with sharp contrast against the wall.
        const isThinWire = !enclosed && touchFinder >= 2 && meanShade < 0.25 && nonShadeShare >= 0.6 && meanOuterStep >= 20 && comp.pixels <= 1800;
        // Refractive glass body/contour separated by the studio-glass route.
        const isGlassPart = !enclosed && wallIsGlass === true && joinsBroadly && meanOuterStep >= 6 && (aboveFloorBand || meanShade < 0.45);

        if (isEnclosedHole || isUpperPart || isFloorProductPart || isThinWire || isGlassPart) {
          for (let y = by; y < by + bh; y += 1) {
            for (let x = bx; x < bx + bw; x += 1) {
              const i = y * width + x;
              if (labels[i] !== comp.id) continue;
              out[i] = wallAlpha[i]!;
              changed[i] = 1;
              if (wallAlpha[i]! >= 250) protectedInterior[i] = 1;
              modified = true;
            }
          }
        }
      }
    }
  }

  // 3. Re-open backdrop gaps that post-finish notch filling over-filled, only when BOTH raw finder and wall left them open.
  if (rawFinderAlpha && rawFinderAlpha.length === n && wallAlpha && wallAlpha.length === n) {
    const filledGap = new Uint8Array(n);
    let gapCount = 0;
    for (let i = 0; i < n; i += 1) {
      if (out[i]! >= 128 && rawFinderAlpha[i]! < 128 && wallAlpha[i]! < 128 && !protectedInterior[i]) {
        filledGap[i] = 1;
        gapCount += 1;
      }
    }
    if (gapCount >= 40) {
      const { components, labels } = labelComponents(filledGap, width, height, 4);
      for (const comp of components) {
        if (comp.pixels < 40) continue;
        let distSum = 0;
        let shadeMatch = 0;
        const { x: bx, y: by, width: bw, height: bh } = comp.box;
        for (let y = by; y < by + bh; y += 1) {
          for (let x = bx; x < bx + bw; x += 1) {
            const i = y * width + x;
            if (labels[i] !== comp.id) continue;
            const p = i * 4;
            const bg = bgAt(x, y);
            const d = Math.max(
              Math.abs(rgba[p]! - bg[0]!),
              Math.abs(rgba[p + 1]! - bg[1]!),
              Math.abs(rgba[p + 2]! - bg[2]!),
            );
            distSum += d;
            if (d <= 12 || sweepShadowWeight(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, bg) >= 0.7) shadeMatch += 1;
          }
        }
        if (distSum / comp.pixels <= 14 && shadeMatch / comp.pixels >= 0.85) {
          for (let y = by; y < by + bh; y += 1) {
            for (let x = bx; x < bx + bw; x += 1) {
              const i = y * width + x;
              if (labels[i] === comp.id) {
                out[i] = rawFinderAlpha[i]!;
                changed[i] = 1;
                modified = true;
              }
            }
          }
        }
      }
    }
  }

  if (!modified) return { alpha: out, modified: false };

  // 4. Re-settle only around modified regions so untouched parts of the finder's soft edge stay exact.
  const scale = Math.min(1, 360 / Math.max(width, height));
  const lw = Math.max(1, Math.round(width * scale));
  const lh = Math.max(1, Math.round(height * scale));
  const seed = new Uint8Array(lw * lh);
  for (let y = 0; y < lh; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / lh));
    for (let x = 0; x < lw; x += 1) {
      const sx = Math.min(width - 1, Math.floor((x + 0.5) * width / lw));
      seed[y * lw + x] = out[sy * width + sx]! >= 128 ? 255 : 0;
    }
  }
  const line = { width, height, data: fitSubjectOutline(seed, lw, lh, { width, height, data: rgba }, 4) };
  const settled = settleSubjectEdge(out, { width, height, data: rgba }, line, false);
  // Dilate `changed` by 4px so only edges near an added/reopened piece take the re-settled alpha.
  const halo = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!changed[row + x]) continue;
      const x0 = Math.max(0, x - 4), x1 = Math.min(width - 1, x + 4);
      const y0 = Math.max(0, y - 4), y1 = Math.min(height - 1, y + 4);
      for (let yy = y0; yy <= y1; yy += 1) halo.fill(1, yy * width + x0, yy * width + x1 + 1);
    }
  }
  const finalAlpha = out.slice();
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (!halo[i]) continue;
      let next = settled[i]!;
      if (protectedInterior[i] && next < out[i]! && isInteriorOnePx(out, width, height, x, y)) {
        next = out[i]!;
      }
      finalAlpha[i] = next;
    }
  }
  return { alpha: finalAlpha, modified: true };
}
