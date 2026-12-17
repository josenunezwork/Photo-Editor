import { inpaintDetailed } from '@/lib/patchMatch';
import { labelComponents, type MaskComponent } from '@/lib/pixelOps/connectedComponents';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import type { ComponentLocalReplay, PixelRect, Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';

/**
 * Scattered small marks (crumbs, specks, dust) each heal from their own clean collar. One surround colour for every
 * speck stamps flat squares on wood or fabric; a local texture search keeps the grain under each speck.
 */
export const COMPONENT_LOCAL_FILL = Object.freeze({
  /** Larger components are not specks; the whole mask is left to the other candidates (unless `partial`). */
  maxComponentPx: 64,
  /** Components at most this wide use a 5 px patch and the short collar. */
  smallComponentPx: 16,
  /** Components closer than this heal together, so neither samples the other's pixels. */
  clusterGapPx: 8,
  collarPx: Object.freeze({ small: 24, medium: 36 }),
  /** Collar growth steps when the first collar has too few clean source patches. */
  collarSteps: 3,
  minSourcePatches: 32,
  /** Beyond this the pairwise clustering would cost more than a candidate is worth. */
  maxComponents: 2048,
});

export interface ComponentCluster {
  /** Box in mask coordinates. */
  readonly box: PixelRect;
  readonly componentIds: readonly number[];
}

export interface ComponentClusterPlan {
  readonly labels: Int32Array;
  readonly clusters: readonly ComponentCluster[];
  readonly components: number;
  /** Component ids too large to heal as specks (only with `partial`); their pixels are left as they are. */
  readonly left: readonly number[];
}

export interface ComponentClusterOptions {
  /** Speck size limit on the working grid (default `COMPONENT_LOCAL_FILL.maxComponentPx`); scaled like the rest. */
  readonly maxComponentPx?: number;
  /** Heal the speck-sized components and leave larger ones instead of declining the whole mask. */
  readonly partial?: boolean;
}

/**
 * The speck limit for a working frame: the scattered-speck detector admits specks up to `speckLimits` (5% of the long
 * edge across) and then grows each by its halo (0.3% of the long edge) on both sides. Never below the fixed limit.
 * Mirrors `speckLimits` in scatteredSpecks.ts without importing it (a test pins the two together).
 */
export function componentLocalMaxPx(width: number, height: number): number {
  const longEdge = Math.max(width, height);
  const maxDiameter = Math.max(5, Math.round(longEdge * 0.05));
  const halo = Math.max(1, Math.round(longEdge * 0.003));
  return Math.max(COMPONENT_LOCAL_FILL.maxComponentPx, maxDiameter + 2 * halo);
}

function boxGap(a: MaskComponent['box'], b: MaskComponent['box']): number {
  const dx = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const dy = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
  return Math.max(dx, dy);
}

/** Pixel thresholds on a grid `scale` times the working grid; a projected working pixel spans up to `ceil(scale)`. */
function scaledLimits(scale: number, maxComponentPx: number = COMPONENT_LOCAL_FILL.maxComponentPx) {
  const { smallComponentPx, clusterGapPx, collarPx } = COMPONENT_LOCAL_FILL;
  if (scale === 1) return { maxComponentPx, smallComponentPx, clusterGapPx, collarPx };
  const slack = Math.ceil(scale);
  return {
    maxComponentPx: Math.round(maxComponentPx * scale) + slack,
    smallComponentPx: Math.round(smallComponentPx * scale) + slack,
    clusterGapPx: Math.round(clusterGapPx * scale),
    collarPx: { small: Math.round(collarPx.small * scale), medium: Math.round(collarPx.medium * scale) },
  };
}

/** Working-grid pixels a collar can reach beyond the mask ROI; Keep carries the source exclusion this far. */
export const COMPONENT_LOCAL_REACH_PX = COMPONENT_LOCAL_FILL.collarPx.medium * COMPONENT_LOCAL_FILL.collarSteps;

/**
 * Groups the written pixels of a multi-component mask into tight clusters. Returns null (no candidate) unless the
 * mask has at least two components and every one is speck-sized; with `partial`, larger components are listed in
 * `left` instead, as long as one speck-sized component remains. `scale` > 1 plans on a grid that many times the
 * working grid (native Keep), with the speck and gap thresholds scaled to match.
 */
export function planComponentClusters(
  alpha: Uint8Array, width: number, height: number, scale = 1, options: ComponentClusterOptions = {},
): ComponentClusterPlan | null {
  if (alpha.length !== width * height) return null;
  const { labels, components: all } = labelComponents(alpha, width, height, 8);
  const { maxComponents } = COMPONENT_LOCAL_FILL;
  const { maxComponentPx, clusterGapPx } = scaledLimits(scale, options.maxComponentPx);
  if (all.length < 2 || all.length > maxComponents) return null;
  const oversized = (box: MaskComponent['box']) => Math.max(box.width, box.height) > maxComponentPx;
  if (!options.partial && all.some(({ box }) => oversized(box))) return null;
  const components = all.filter(({ box }) => !oversized(box));
  if (components.length === 0) return null;
  const left = Object.freeze(all.filter(({ box }) => oversized(box)).map(({ id }) => id));
  const parent = components.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let a = 0; a < components.length; a++) {
    for (let b = a + 1; b < components.length; b++) {
      if (boxGap(components[a]!.box, components[b]!.box) > clusterGapPx) continue;
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    }
  }
  const groups = new Map<number, number[]>();
  components.forEach((_, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), i]);
  });
  const clusters: ComponentCluster[] = [];
  for (const members of groups.values()) {
    let left = width, top = height, right = 0, bottom = 0;
    for (const i of members) {
      const { box } = components[i]!;
      left = Math.min(left, box.x);
      top = Math.min(top, box.y);
      right = Math.max(right, box.x + box.width);
      bottom = Math.max(bottom, box.y + box.height);
    }
    clusters.push(Object.freeze({
      box: Object.freeze({ x: left, y: top, width: right - left, height: bottom - top }),
      componentIds: Object.freeze(members.map(i => components[i]!.id)),
    }));
  }
  return Object.freeze({ labels, clusters: Object.freeze(clusters), components: components.length, left });
}

export interface ComponentLocalFillOptions {
  /** Frame-sized; non-zero pixels (protected parts, people, other marks) never enter a source patch. */
  readonly excludedFrame?: Uint8Array;
  readonly seed?: number;
  /**
   * Native Keep: `frame` is this many times the working grid. Speck size, cluster gap and collar scale with it; the
   * result carries no replay marker. Default 1 (the working grid).
   */
  readonly scale?: number;
  /** Speck size limit on the working grid; default `COMPONENT_LOCAL_FILL.maxComponentPx`. */
  readonly maxComponentPx?: number;
  /** Heal the speck-sized components and report larger ones in `left` instead of returning null. */
  readonly partial?: boolean;
}

export interface ComponentLocalFillResult {
  /** The ROI crop with every written mask pixel healed and opaque. */
  readonly crop: RgbCrop;
  readonly clusters: number;
  readonly components: number;
  /** Clusters whose Poisson seam correction ran (the rest keep the PatchMatch synthesis). */
  readonly blended: number;
  /**
   * With `partial`: ROI-sized, 1 on the pixels of components too large to heal, whose crop pixels are the frame's own.
   * Null when every component healed.
   */
  readonly left: Uint8Array | null;
  readonly leftComponents: number;
}

/**
 * Heals each speck cluster of `alpha` (ROI-sized, positioned at `roi` in `frame`) from its own clean collar with
 * PatchMatch confined to unmarked, unexcluded frame pixels, then corrects the seam with a linear-light screened
 * Poisson solve. Collars are clamped to the frame, so a speck on the frame edge samples inward. Returns null when the
 * mask is not a set of specks or any cluster has no clean source.
 */
export function componentLocalFill(
  frame: Raster, roi: PixelRect, alpha: Uint8Array, options: ComponentLocalFillOptions = {},
): ComponentLocalFillResult | null {
  const frameCount = frame.width * frame.height;
  if (frame.data.length !== frameCount * 4 || alpha.length !== roi.width * roi.height
    || roi.x < 0 || roi.y < 0 || roi.x + roi.width > frame.width || roi.y + roi.height > frame.height) return null;
  if (options.excludedFrame && options.excludedFrame.length !== frameCount) return null;
  const scale = options.scale ?? 1;
  if (!(scale >= 1)) return null;
  const plan = planComponentClusters(alpha, roi.width, roi.height, scale,
    { maxComponentPx: options.maxComponentPx, partial: options.partial });
  if (!plan) return null;
  const marked = (fx: number, fy: number) => {
    const x = fx - roi.x, y = fy - roi.y;
    return x >= 0 && y >= 0 && x < roi.width && y < roi.height && alpha[y * roi.width + x]! > 0;
  };
  const out = new Uint8Array(roi.width * roi.height * 4);
  for (let row = 0; row < roi.height; row++) {
    const start = ((roi.y + row) * frame.width + roi.x) * 4;
    out.set(frame.data.subarray(start, start + roi.width * 4), row * roi.width * 4);
  }
  const { collarSteps, minSourcePatches } = COMPONENT_LOCAL_FILL;
  const { smallComponentPx, collarPx } = scaledLimits(scale, options.maxComponentPx);
  // Native grain is `scale` times coarser; a working-size patch cannot lock onto it. Measured on planted specks.
  const nativePatchGrowth = 2 * Math.round(1.5 * (Math.min(scale, 4) - 1));
  let blended = 0;
  for (let c = 0; c < plan.clusters.length; c++) {
    const { box, componentIds } = plan.clusters[c]!;
    const small = Math.max(box.width, box.height) <= smallComponentPx;
    const members = new Set(componentIds);
    let healed = null as { image: Raster; hole: Uint8Array; window: PixelRect; guarded: boolean } | null;
    for (let step = 1; step <= collarSteps && !healed; step++) {
      const pad = (small ? collarPx.small : collarPx.medium) * step;
      const left = Math.max(0, roi.x + box.x - pad), top = Math.max(0, roi.y + box.y - pad);
      const right = Math.min(frame.width, roi.x + box.x + box.width + pad);
      const bottom = Math.min(frame.height, roi.y + box.y + box.height + pad);
      const window = { x: left, y: top, width: right - left, height: bottom - top };
      const data = new Uint8ClampedArray(window.width * window.height * 4);
      const hole = new Uint8Array(window.width * window.height);
      const exclude = new Uint8Array(window.width * window.height);
      for (let y = 0; y < window.height; y++) {
        for (let x = 0; x < window.width; x++) {
          const fx = window.x + x, fy = window.y + y, i = y * window.width + x, f = fy * frame.width + fx;
          data.set(frame.data.subarray(f * 4, f * 4 + 4), i * 4);
          const rx = fx - roi.x, ry = fy - roi.y;
          const inRoi = rx >= 0 && ry >= 0 && rx < roi.width && ry < roi.height;
          if (inRoi && members.has(plan.labels[ry * roi.width + rx]!) && alpha[ry * roi.width + rx]! > 0) hole[i] = 1;
          if (marked(fx, fy) || options.excludedFrame?.[f] || frame.data[f * 4 + 3]! < 240) exclude[i] = 1;
        }
      }
      const { image, validSources } = inpaintDetailed({ ...window, data }, hole, {
        patchSize: (small ? 5 : 7) + nativePatchGrowth, iterations: small ? 4 : 6, seed: (options.seed ?? 1) + c, excludeSourceMask: exclude,
      });
      if (validSources < minSourcePatches) continue;
      // A seam against a protected or transparent neighbour would pull that colour into the speck.
      let guarded = false;
      for (let i = 0; i < hole.length && !guarded; i++) {
        if (!hole[i]) continue;
        const x = i % window.width, y = Math.floor(i / window.width);
        for (let dy = -1; dy <= 1 && !guarded; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= window.width || ny >= window.height) continue;
            const j = ny * window.width + nx;
            if (exclude[j] && !marked(window.x + nx, window.y + ny)) { guarded = true; break; }
          }
        }
      }
      healed = { image: { ...window, data: Uint8Array.from(image.data) }, hole, window, guarded };
    }
    if (!healed) return null;
    const { image, hole, window, guarded } = healed;
    let result = image;
    // On a native grid the seam solve flattens fine texture (a 4x weave: truth MAE 3.05 without, 8.49 with).
    if (!guarded && scale === 1) try {
      const draft = { ...image, data: Uint8Array.from(image.data, (v, i) => i % 4 === 3 && hole[i >> 2] ? 255 : v) };
      const seam = screenedPoissonBlend(draft, hole.map(v => v ? 255 : 0));
      result = seam.raster;
      if (seam.raster !== draft) blended++;
    } catch {
      // A seam the solver cannot measure (a transparent side) keeps the PatchMatch synthesis.
    }
    for (let i = 0; i < hole.length; i++) {
      if (!hole[i]) continue;
      const x = window.x + i % window.width - roi.x, y = window.y + Math.floor(i / window.width) - roi.y;
      const o = (y * roi.width + x) * 4;
      out[o] = result.data[i * 4]!;
      out[o + 1] = result.data[i * 4 + 1]!;
      out[o + 2] = result.data[i * 4 + 2]!;
      out[o + 3] = 255;
    }
  }
  const replay = scale === 1 ? componentLocalReplay(frame, roi, alpha, options) : undefined;
  let left = null as Uint8Array | null;
  if (plan.left.length > 0) {
    const ids = new Set(plan.left);
    left = new Uint8Array(alpha.length);
    for (let i = 0; i < alpha.length; i++) if (alpha[i]! > 0 && ids.has(plan.labels[i]!)) left[i] = 1;
  }
  return Object.freeze({
    crop: Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: out,
      ...(replay ? { componentLocalReplay: replay } : {}) }),
    clusters: plan.clusters.length,
    components: plan.components,
    blended,
    left,
    leftComponents: plan.left.length,
  });
}

/**
 * The marker a working-grid fill carries so Keep can heal again on native pixels: its seed and its source exclusion
 * within collar reach of the ROI. Mask value 2 is the mark itself, 1 any other excluded pixel (protected part, person).
 */
function componentLocalReplay(
  frame: Raster, roi: PixelRect, alpha: Uint8Array, options: ComponentLocalFillOptions,
): ComponentLocalReplay {
  const reach = COMPONENT_LOCAL_REACH_PX;
  const left = Math.max(0, roi.x - reach), top = Math.max(0, roi.y - reach);
  const rect = Object.freeze({
    x: left, y: top,
    width: Math.min(frame.width, roi.x + roi.width + reach) - left,
    height: Math.min(frame.height, roi.y + roi.height + reach) - top,
  });
  const mask = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const fx = rect.x + x, fy = rect.y + y, rx = fx - roi.x, ry = fy - roi.y;
      if (rx >= 0 && ry >= 0 && rx < roi.width && ry < roi.height && alpha[ry * roi.width + rx]! > 0) mask[y * rect.width + x] = 2;
      else if (options.excludedFrame?.[fy * frame.width + fx]) mask[y * rect.width + x] = 1;
    }
  }
  return Object.freeze({ seed: options.seed ?? 1, excluded: Object.freeze({ rect, mask }) });
}
