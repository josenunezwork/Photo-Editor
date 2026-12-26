import {
  buildNamedPaintPalette,
  clampPaintColorCount,
  downsampleToWorkingOklab,
  quantizeOklabPaletteSteps,
  renderReferenceThumbnail,
  resampleMaskToWorking,
  rollingGuidanceSmoothSteps,
  type OklabImage,
} from './coloringPageColor';
import { buildCleanRegionPartitionSteps, computeOklabGradient } from './coloringPageRegions';
import {
  ColoringPageCancelledError,
  type ColoringPageOptions,
  type ColoringPageResult,
  type ColoringPageSubjectGuide,
} from './coloringPageTypes';
import { traceColoringPageVectorsSteps } from './coloringPageVector';

/** Long-edge working resolution for vector curve tracing (scales infinitely sharp to 4K / 300 DPI PDF). */
const WORKING_MAX_EDGE = 768;

export interface ColoringPageAnalysisCache {
  readonly original: OklabImage;
  readonly subjectMask: Uint8Array | null;
  readonly thingMapBase: Uint8Array;
  readonly protectMask: Uint8Array | null;
  readonly hasSubject: boolean;
  readonly userPicked: boolean;
}

/** Measures what share of a subject mask's non-frame perimeter lies near a genuine visual edge. */
function subjectMaskEdgeAlignment(mask: Uint8Array, grad: Float32Array, width: number, height: number): number {
  let borderCount = 0;
  let alignedCount = 0;
  for (let y = 2; y < height - 2; y += 1) {
    const row = y * width;
    for (let x = 2; x < width - 2; x += 1) {
      const i = row + x;
      if (mask[i]! < 128) continue;
      if (
        mask[i - 1]! >= 128
        && mask[i + 1]! >= 128
        && mask[i - width]! >= 128
        && mask[i + width]! >= 128
      ) continue;
      borderCount += 1;
      let maxG = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        const nr = (y + dy) * width + x;
        for (let dx = -2; dx <= 2; dx += 1) {
          const g = grad[nr + dx]!;
          if (g > maxG) maxG = g;
        }
      }
      if (maxG >= 0.045) alignedCount += 1;
    }
  }
  return borderCount > 0 ? alignedCount / borderCount : 0;
}

/**
 * Generator stepper preparing the working OKLab image and resampled on-device subject/thing/face masks once
 * per opened photo so the worker can yield to incoming cancel/guide updates between stages.
 */
export function* prepareColoringPageSourceSteps(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  guide: ColoringPageSubjectGuide | null,
  signal?: AbortSignal,
): Generator<number, ColoringPageAnalysisCache, void> {
  const original = downsampleToWorkingOklab(rgba, srcW, srcH, WORKING_MAX_EDGE, signal);
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.5;

  const { width, height } = original;
  const n = width * height;

  const userPicked = Boolean(guide?.userPicked);
  let subjectMask: Uint8Array | null = null;
  let hasSubject = false;

  if (guide?.subjectAlpha && guide.width > 0 && guide.height > 0) {
    const resampled = resampleMaskToWorking(guide.subjectAlpha, guide.width, guide.height, width, height);
    let fgCount = 0;
    for (let i = 0; i < n; i += 1) {
      if (resampled[i]! >= 128) fgCount += 1;
    }
    const share = fgCount / Math.max(1, n);
    if (share >= 0.015 && share <= 0.94) {
      // Reject noisy automatic landscape cutouts whose perimeter slices across smooth sky/background
      // in a high-contrast scene (explicit user clicks and dark/flat photos with a provided mask stay valid).
      let valid = true;
      if (!userPicked) {
        const origGrad = computeOklabGradient(original);
        let gradMean = 0;
        for (let i = 0; i < n; i += 4) gradMean += origGrad[i]!;
        gradMean /= Math.max(1, n / 4);
        if (gradMean >= 0.015) {
          const align = subjectMaskEdgeAlignment(resampled, origGrad, width, height);
          if (align < 0.52) valid = false;
        }
      }
      if (valid) {
        subjectMask = resampled;
        hasSubject = true;
      }
    }
  }

  // Smooth the subject matte gently with 2 passes of majority vote so fur/hair silhouettes draw cleanly.
  const thingMapBase = new Uint8Array(n);
  if (subjectMask) {
    let cur = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (subjectMask[i]! >= 128) cur[i] = 1;
    }
    let nxt = new Uint8Array(n);
    for (let pass = 0; pass < 2; pass += 1) {
      if (signal?.aborted) throw new ColoringPageCancelledError();
      nxt.set(cur);
      for (let y = 2; y < height - 2; y += 1) {
        const row = y * width;
        for (let x = 2; x < width - 2; x += 1) {
          const i = row + x;
          let sum = 0;
          for (let dy = -2; dy <= 2; dy += 1) {
            const nr = (y + dy) * width + x;
            sum += cur[nr - 2]! + cur[nr - 1]! + cur[nr]! + cur[nr + 1]! + cur[nr + 2]!;
          }
          nxt[i] = sum >= 13 ? 1 : 0;
        }
      }
      const tmp = cur; cur = nxt; nxt = tmp;
    }
    thingMapBase.set(cur);
    for (let i = 0; i < n; i += 1) subjectMask[i] = cur[i] ? 255 : 0;
  }
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.8;

  if (guide?.thingMasks && guide.width > 0 && guide.height > 0) {
    let nextId = 2;
    for (const rawThing of guide.thingMasks) {
      if (nextId > 16) break;
      const resampled = resampleMaskToWorking(rawThing, guide.width, guide.height, width, height);
      let wrote = 0;
      for (let i = 0; i < n; i += 1) {
        if (resampled[i]! >= 128) {
          thingMapBase[i] = nextId;
          wrote += 1;
        }
      }
      if (wrote > n * 0.005) nextId += 1;
    }
  }

  let protectMask: Uint8Array | null = null;
  if (guide?.faceBoxes && guide.faceBoxes.length > 0) {
    protectMask = new Uint8Array(n);
    for (const box of guide.faceBoxes) {
      const x0 = Math.max(0, Math.floor(box.x * width));
      const y0 = Math.max(0, Math.floor(box.y * height));
      const x1 = Math.min(width - 1, Math.ceil((box.x + box.width) * width));
      const y1 = Math.min(height - 1, Math.ceil((box.y + box.height) * height));
      for (let y = y0; y <= y1; y += 1) {
        const row = y * width;
        for (let x = x0; x <= x1; x += 1) protectMask[row + x] = 1;
      }
    }
  }

  return { original, subjectMask, thingMapBase, protectMask, hasSubject, userPicked };
}

export function prepareColoringPageSource(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  guide: ColoringPageSubjectGuide | null,
  signal?: AbortSignal,
): ColoringPageAnalysisCache {
  const gen = prepareColoringPageSourceSteps(rgba, srcW, srcH, guide, signal);
  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

/**
 * Generator stepper building a complete Coloring Page or Paint by Numbers vector result.
 * Yields progress values `0..1` every ~15-25 ms so the Web Worker can immediately dequeue
 * `{ kind: 'cancel' }` and supersede outdated slider drags instead of blocking the worker thread.
 */
export function* buildColoringPageFromCacheSteps(
  cache: ColoringPageAnalysisCache,
  options: ColoringPageOptions,
  hooks: Readonly<{ signal?: AbortSignal; onProgress?: (progress: number) => void }> = {},
): Generator<number, ColoringPageResult, void> {
  const { signal, onProgress } = hooks;
  const { original, subjectMask, thingMapBase, protectMask, hasSubject, userPicked } = cache;
  const { width, height } = original;
  const n = width * height;
  const detail = Math.max(0, Math.min(100, Number.isFinite(options.detail) ? options.detail : 50));
  const t = detail / 100;
  const effectiveScope = options.scope === 'subject' && hasSubject && subjectMask ? 'subject' : 'whole';
  const subjectOnly = effectiveScope === 'subject';

  const emit = (p: number) => {
    onProgress?.(p);
    return p;
  };

  yield emit(0.05);
  if (signal?.aborted) throw new ColoringPageCancelledError();

  let activeMask: Uint8Array | null = null;
  if (subjectOnly && subjectMask) {
    activeMask = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      if (subjectMask[i]! >= 128) activeMask[i] = 1;
    }
  }

  // Only enforce `thingMap` as a hard partition wall when isolating the subject or when the person
  // explicitly picked a thing (`userPicked`). In Whole photo mode, partial saliency masks (e.g. half
  // of a sunlit dog or half of a white sneaker) must NEVER draw fake walls across real objects; instead
  // `subjectMask` acts softly to boost outline weight on real image edges.
  const useHardThingWall = subjectOnly || userPicked;
  const thingMap = useHardThingWall ? thingMapBase.slice() : new Uint8Array(n);
  if (subjectOnly && activeMask) {
    for (let i = 0; i < n; i += 1) {
      if (!activeMask[i]) thingMap[i] = 0;
    }
  }

  // 1. Rolling Guidance Filter (yielding per pass).
  // Coloring Page uses a tighter edge-preserving radius so fine texture (grass, knit, fur) vanishes
  // while eyes, dog noses, mug rims, shoe soles, and furniture seams stay crisp.
  const sigmaSpatial = options.kind === 'coloring'
    ? 4.6 - t * 2.2
    : 5.8 - t * 2.8;
  const sigmaRange = options.kind === 'coloring'
    ? 0.078 - t * 0.022
    : 0.095 - t * 0.025;
  const rgfGen = rollingGuidanceSmoothSteps(original, {
    sigmaSpatial,
    sigmaRange,
    iterations: 3,
    thingWall: useHardThingWall && hasSubject ? thingMap : null,
    protectMask,
    preserveSubjectDarkFeatures: options.kind === 'coloring',
    signal,
  });
  let smoothed: OklabImage;
  while (true) {
    const step = rgfGen.next();
    if (step.done) { smoothed = step.value; break; }
    yield emit(0.05 + step.value * 0.37);
    if (signal?.aborted) throw new ColoringPageCancelledError();
  }

  // 2. Harmonious OKLab quantization (yielding across Lloyd refinement).
  // Coloring Page starts with 12..24 tonal building blocks so distinct objects (blue sole, dog vs sand,
  // mug dark interior, green sofa vs wood table) separate along real edges before smooth-ramp merging.
  const requestedColors = options.kind === 'paint-by-numbers'
    ? clampPaintColorCount(options.colorCount)
    : Math.round(12 + t * 12);

  const quantGen = quantizeOklabPaletteSteps(smoothed, requestedColors, {
    activeMask,
    subjectMask,
    enforceDistinct: options.kind === 'paint-by-numbers',
    signal,
  });
  let quantized: { readonly labels: Int32Array; readonly palette: readonly import('./coloringPageColor').PaletteColorLab[] };
  while (true) {
    const step = quantGen.next();
    if (step.done) { quantized = step.value; break; }
    yield emit(0.42 + step.value * 0.18);
    if (signal?.aborted) throw new ColoringPageCancelledError();
  }

  // 3. Clean planar region partition (yielding per merge round).
  const segGen = buildCleanRegionPartitionSteps({
    smoothed,
    original,
    initialColorMap: quantized.labels,
    palette: quantized.palette,
    thingMap,
    activeMask,
    protectMask,
    kind: options.kind,
    detail,
    requestedColors,
    paperSize: options.paperSize,
    hasSubject: hasSubject && !subjectOnly,
    signal,
  });
  let segmented: import('./coloringPageRegions').SegmentedPage;
  while (true) {
    const step = segGen.next();
    if (step.done) { segmented = step.value; break; }
    yield emit(0.60 + step.value * 0.22);
    if (signal?.aborted) throw new ColoringPageCancelledError();
  }

  // Compact palette for Paint by Numbers to only colors actually used in surviving regions,
  // renumbering cleanly 1..K so every entry in the legend appears on the page.
  let finalPalette = [...segmented.palette];
  let finalRegions = segmented.regions;
  let finalNumbers = segmented.numbers;
  let colorMapForThumb = segmented.colorMap;

  if (options.kind === 'paint-by-numbers') {
    const usedCounts = new Float64Array(finalPalette.length);
    let totalActivePx = 0;
    for (const reg of segmented.regions) {
      if (reg.colorIndex >= 0 && reg.colorIndex < usedCounts.length) {
        usedCounts[reg.colorIndex] = usedCounts[reg.colorIndex]! + reg.pixels;
        totalActivePx += reg.pixels;
      }
    }
    const oldToNew = new Int32Array(finalPalette.length).fill(-1);
    const compactedPalette = [];
    for (let c = 0; c < finalPalette.length; c += 1) {
      if (usedCounts[c]! > 0) {
        oldToNew[c] = compactedPalette.length;
        compactedPalette.push(finalPalette[c]!);
      }
    }
    if (compactedPalette.length > 0 && compactedPalette.length < finalPalette.length) {
      finalPalette = compactedPalette;
      colorMapForThumb = new Int32Array(segmented.colorMap.length);
      for (let i = 0; i < segmented.colorMap.length; i += 1) {
        const oldC = segmented.colorMap[i]!;
        colorMapForThumb[i] = oldC >= 0 ? oldToNew[oldC]! : -1;
      }
      finalRegions = segmented.regions.map((r) => ({ ...r, colorIndex: oldToNew[r.colorIndex]! }));
      finalNumbers = segmented.numbers
        .map((num) => {
          const remapped = oldToNew[num.colorNumber - 1]!;
          return remapped >= 0 ? { ...num, colorNumber: remapped + 1 } : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
    }

    const areaShares = finalPalette.map((_, idx) => {
      const px = finalRegions.reduce((acc, r) => (r.colorIndex === idx ? acc + r.pixels : acc), 0);
      return px / Math.max(1, totalActivePx);
    });
    const namedPalette = buildNamedPaintPalette(finalPalette, areaShares);

    // 4. Trace closed smooth cubic Bezier curves + numbers (yielding per stage).
    const traceGen = traceColoringPageVectorsSteps({
      page: { ...segmented, palette: finalPalette, regions: finalRegions, numbers: finalNumbers, colorMap: colorMapForThumb },
      original,
      smoothed,
      protectMask,
      subjectHint: subjectMask,
      kind: options.kind,
      detail,
      subjectOnly,
      signal,
    });
    let traced: import('./coloringPageVector').TracedColoringVectors;
    while (true) {
      const step = traceGen.next();
      if (step.done) { traced = step.value; break; }
      yield emit(0.82 + step.value * 0.16);
      if (signal?.aborted) throw new ColoringPageCancelledError();
    }

    const referenceImage = renderReferenceThumbnail(colorMapForThumb, width, height, finalPalette, 240);
    onProgress?.(1);

    return {
      kind: options.kind,
      scope: effectiveScope,
      width,
      height,
      outerLines: traced.outerLines,
      innerLines: traced.innerLines,
      numberLines: traced.numberLines,
      palette: namedPalette,
      numbers: finalNumbers,
      referenceImage,
      quality: segmented.quality,
      outerStrokeWidth: traced.outerStrokeWidth,
      innerStrokeWidth: traced.innerStrokeWidth,
    };
  }

  // Plain Coloring Page
  const traceGen = traceColoringPageVectorsSteps({
    page: segmented,
    original,
    smoothed,
    protectMask,
    subjectHint: subjectMask,
    kind: 'coloring',
    detail,
    subjectOnly,
    signal,
  });
  let traced: import('./coloringPageVector').TracedColoringVectors;
  while (true) {
    const step = traceGen.next();
    if (step.done) { traced = step.value; break; }
    yield emit(0.82 + step.value * 0.16);
    if (signal?.aborted) throw new ColoringPageCancelledError();
  }

  onProgress?.(1);

  return {
    kind: 'coloring',
    scope: effectiveScope,
    width,
    height,
    outerLines: traced.outerLines,
    innerLines: traced.innerLines,
    numberLines: { shapes: [] },
    palette: [],
    numbers: [],
    referenceImage: null,
    quality: segmented.quality,
    outerStrokeWidth: traced.outerStrokeWidth,
    innerStrokeWidth: traced.innerStrokeWidth,
  };
}

export function buildColoringPageFromCache(
  cache: ColoringPageAnalysisCache,
  options: ColoringPageOptions,
  hooks: Readonly<{ signal?: AbortSignal; onProgress?: (progress: number) => void }> = {},
): ColoringPageResult {
  const gen = buildColoringPageFromCacheSteps(cache, options, hooks);
  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

/** One-shot helper combining `prepareColoringPageSource` + `buildColoringPageFromCache`. */
export function buildColoringPage(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  options: ColoringPageOptions,
  guide: ColoringPageSubjectGuide | null = null,
  hooks: Readonly<{ signal?: AbortSignal; onProgress?: (progress: number) => void }> = {},
): ColoringPageResult {
  const cache = prepareColoringPageSource(rgba, srcW, srcH, guide, hooks.signal);
  return buildColoringPageFromCache(cache, options, hooks);
}
