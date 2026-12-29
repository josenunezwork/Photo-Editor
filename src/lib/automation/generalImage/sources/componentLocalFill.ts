import { loadTextureFillWasm, type TextureFillNative } from '@/lib/fill/textureFillWasm';
import { labelComponents, type MaskComponent } from '@/lib/pixelOps/connectedComponents';
import { cleanSpeckPatch } from '@/lib/specks/cleanSpecks';
import type { ComponentLocalReplay, PixelRect, Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';

/**
 * Scattered small marks (crumbs, specks, dust) each heal from their own clean collar. One surround colour for every
 * speck stamps flat squares on wood or fabric; a local texture search keeps the grain under each speck.
 */
export const COMPONENT_LOCAL_FILL = Object.freeze({
  /** Larger components are not specks; the whole mask is left to the other candidates (unless `partial`). */
  maxComponentPx: 64,
  /** Components at most this wide use the short collar. */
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
  /**
   * With `partial`: ROI-sized, 1 on the pixels of components too large to heal, whose crop pixels are the frame's own.
   * Null when every component healed.
   */
  readonly left: Uint8Array | null;
  readonly leftComponents: number;
}

let native: TextureFillNative | null = null;

/** Fetches the fill's native loops. Whoever is about to heal awaits it; without them the same bytes only come slower. */
export async function preloadComponentLocalFill(): Promise<void> {
  native ??= await loadTextureFillWasm();
}

/** Whether `least` patches of the fill's size hold no excluded pixel. */
function hasCleanPatches(exclude: Uint8Array, width: number, height: number, least: number): boolean {
  const size = 7;
  const column = new Int32Array(width);
  let found = 0;
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row = exclude[y * width + x] ? 0 : row + 1;
      column[x] = row >= size ? column[x]! + 1 : 0;
      if (column[x]! >= size && ++found >= least) return true;
    }
  }
  return false;
}

/**
 * Heals each speck cluster of `alpha` (ROI-sized, positioned at `roi` in `frame`) from its own clean collar with the
 * fill Find Specks uses, which copies from unmarked, unexcluded frame pixels only and evens its own seam. Collars are
 * clamped to the frame, so a speck on the frame edge samples inward. Returns null when the mask is not a set of specks
 * or any cluster has no clean source.
 */
export function componentLocalFill(
  frame: Raster, roi: PixelRect, alpha: Uint8Array, options: ComponentLocalFillOptions = {},
): ComponentLocalFillResult | null {
  const run = healClusters(frame, roi, alpha, options);
  for (;;) {
    const step = run.next();
    if (step.done) return step.value;
  }
}

/** The same heal in slices of about 40 ms, so hundreds of specks do not stop the window. Null once `signal` aborts. */
export async function componentLocalFillInSlices(
  frame: Raster, roi: PixelRect, alpha: Uint8Array, options: ComponentLocalFillOptions, signal?: AbortSignal,
): Promise<ComponentLocalFillResult | null> {
  await preloadComponentLocalFill();
  const run = healClusters(frame, roi, alpha, options);
  let since = performance.now();
  while (!signal?.aborted) {
    const step = run.next();
    if (step.done) return step.value;
    if (performance.now() - since < 40) continue;
    await new Promise<void>(resolve => { setTimeout(resolve); });
    since = performance.now();
  }
  return null;
}

/** `componentLocalFill`, stopping after each cluster. */
function* healClusters(
  frame: Raster, roi: PixelRect, alpha: Uint8Array, options: ComponentLocalFillOptions,
): Generator<undefined, ComponentLocalFillResult | null, undefined> {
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
  for (const { box, componentIds } of plan.clusters) {
    const small = Math.max(box.width, box.height) <= smallComponentPx;
    const members = new Set(componentIds);
    const mask = new Uint8Array(box.width * box.height);
    for (let i = 0; i < mask.length; i++) {
      const p = (box.y + Math.floor(i / box.width)) * roi.width + box.x + i % box.width;
      if (alpha[p]! > 0 && members.has(plan.labels[p]!)) mask[i] = 1;
    }
    let healed: Uint8Array | null = null;
    for (let step = 1; step <= collarSteps && !healed; step++) {
      const pad = (small ? collarPx.small : collarPx.medium) * step;
      const left = Math.max(0, roi.x + box.x - pad), top = Math.max(0, roi.y + box.y - pad);
      const width = Math.min(frame.width, roi.x + box.x + box.width + pad) - left;
      const height = Math.min(frame.height, roi.y + box.y + box.height + pad) - top;
      const surround = new Uint8Array(width * height * 4);
      const exclude = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const fx = left + x, fy = top + y, i = y * width + x, f = fy * frame.width + fx;
          surround.set(frame.data.subarray(f * 4, f * 4 + 3), i * 4);
          // The fill reads alpha as "may be used"; here `exclude` says that, and a see-through mark is healed too.
          surround[i * 4 + 3] = 255;
          if (marked(fx, fy) || options.excludedFrame?.[f] || frame.data[f * 4 + 3]! < 240) exclude[i] = 1;
        }
      }
      if (!hasCleanPatches(exclude, width, height, minSourcePatches)) continue;
      healed = cleanSpeckPatch({
        surround: { x: left, y: top, w: width, h: height },
        rect: { x: roi.x + box.x, y: roi.y + box.y, w: box.width, h: box.height }, mask,
      }, surround, [{ left, top, width, height, mask: exclude }], native, options.seed);
    }
    if (!healed) return null;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      const o = ((box.y + Math.floor(i / box.width)) * roi.width + box.x + i % box.width) * 4;
      out.set(healed.subarray(i * 4, i * 4 + 4), o);
    }
    yield;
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
