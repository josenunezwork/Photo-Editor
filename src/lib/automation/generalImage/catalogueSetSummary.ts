import { deltaE2000Lab, SRGB8_TO_LINEAR, srgb8ToLab } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { Doubt, PartAtlas, PixelRect, Raster, Rgb, Verdict } from './layerProgramTypes';
import { planMethodEscalation, type MethodEscalationPlan, type MethodException } from './methodEscalation';
import type {
  CatalogueOutlier,
  CatalogueOutlierReason,
  CataloguePhotoMeasurement,
  CatalogueSetSummary,
  RobustSpread,
  RoleProgram,
} from './roleProgramTypes';

const ROUND4 = (value: number): number => Math.round(value * 10_000) / 10_000;

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function mad(values: readonly number[], center = median(values)): number {
  if (values.length === 0) return 0;
  return median(values.map(v => Math.abs(v - center)));
}

export function computeRobustSpread(values: readonly number[]): RobustSpread | null {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return null;
  const med = median(finite);
  return {
    count: finite.length,
    median: ROUND4(med),
    mad: ROUND4(mad(finite, med)),
  };
}

function measureBackgroundBorder(raster: Raster, expectedBg: Rgb): {
  readonly rgb: readonly [number, number, number];
  readonly residualRms: number;
  readonly whiteBalanceLog2: readonly [number, number] | null;
} {
  const { width, height, data } = raster;
  const band = Math.max(1, Math.min(8, Math.floor(Math.min(width, height) * 0.015)));
  const rVals: number[] = [];
  const gVals: number[] = [];
  const bVals: number[] = [];
  let sqDiff = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(Math.max(width, height) / 128));

  const sample = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (data[idx + 3]! < 245) return;
    const r = data[idx]!;
    const g = data[idx + 1]!;
    const b = data[idx + 2]!;
    rVals.push(r);
    gVals.push(g);
    bVals.push(b);
    const dr = r - expectedBg[0];
    const dg = g - expectedBg[1];
    const db = b - expectedBg[2];
    sqDiff += dr * dr + dg * dg + db * db;
    count++;
  };

  for (let y = 0; y < band; y++) {
    for (let x = 0; x < width; x += step) {
      sample(x, y);
      sample(x, height - 1 - y);
    }
  }
  for (let y = band; y < height - band; y += step) {
    for (let x = 0; x < band; x++) {
      sample(x, y);
      sample(width - 1 - x, y);
    }
  }
  if (count === 0) {
    return { rgb: expectedBg, residualRms: 0, whiteBalanceLog2: null };
  }
  const medRgb: readonly [number, number, number] = [
    Math.round(median(rVals)),
    Math.round(median(gVals)),
    Math.round(median(bVals)),
  ];
  const rms = Math.sqrt(sqDiff / (count * 3));
  const chroma = Math.max(...medRgb) - Math.min(...medRgb);
  const neutral = Math.min(...medRgb) >= 150 && chroma <= 32;
  let wb: readonly [number, number] | null = null;
  if (neutral) {
    const lr = Math.max(0.001, SRGB8_TO_LINEAR[medRgb[0]]!);
    const lg = Math.max(0.001, SRGB8_TO_LINEAR[medRgb[1]]!);
    const lb = Math.max(0.001, SRGB8_TO_LINEAR[medRgb[2]]!);
    wb = [ROUND4(Math.log2(lr / lg)), ROUND4(Math.log2(lb / lg))];
  }
  return { rgb: medRgb, residualRms: ROUND4(rms), whiteBalanceLog2: wb };
}

function measureForegroundOnBackdrop(
  raster: Raster,
  expectedBg: Rgb,
  placedMarkBoxes: readonly PixelRect[],
): {
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  readonly touchesBorder: boolean;
  readonly exposureLog2: number | null;
} {
  const { width, height, data } = raster;
  const exclusion = placedMarkBoxes.length ? placedMarkBoxes.map(({ x, y, width, height }) => ({
    left: x - 2, top: y - 2, right: x + width + 2, bottom: y + height + 2,
  })) : null;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const luminances: number[] = [];
  const stride = Math.max(1, Math.floor((width * height) / 32_768));

  for (let y = 0; y < height; y++) {
    const excludedSpans = exclusion?.filter(box => y >= box.top && y < box.bottom);
    pixels: for (let x = 0; x < width; x++) {
      if (excludedSpans?.length) {
        for (const span of excludedSpans) {
          if (x >= span.left && x < span.right) continue pixels;
        }
      }
      const idx = (y * width + x) * 4;
      const a = data[idx + 3]!;
      if (a < 16) continue;
      const diff = Math.max(
        Math.abs(data[idx]! - expectedBg[0]),
        Math.abs(data[idx + 1]! - expectedBg[1]),
        Math.abs(data[idx + 2]! - expectedBg[2]),
      );
      if (diff > 14) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (((y * width + x) % stride) === 0) {
          const lum = 0.2126 * SRGB8_TO_LINEAR[data[idx]!]!
            + 0.7152 * SRGB8_TO_LINEAR[data[idx + 1]!]!
            + 0.0722 * SRGB8_TO_LINEAR[data[idx + 2]!]!;
          if (lum > 0.001 && lum < 0.98) luminances.push(lum);
        }
      }
    }
  }

  if (maxX < minX || maxY < minY) return { box: null, touchesBorder: false, exposureLog2: null };
  return {
    box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    touchesBorder: minX === 0 || minY === 0 || maxX === width - 1 || maxY === height - 1,
    exposureLog2: luminances.length >= 16 ? ROUND4(Math.log2(median(luminances))) : null,
  };
}

/** Reads the unmasked corner patches so a new logo cannot hide old ink underneath it. */
export function measureCornerMarkResidual(raster: Raster, expectedBg: Rgb): number {
  const { width, height, data } = raster;
  // Measure corner residual energy in the outer 7% corner patches (where corner badges sit outside centered products).
  const cw = Math.max(4, Math.floor(width * 0.07));
  const ch = Math.max(4, Math.floor(height * 0.07));
  const corners = [
    [0, 0],
    [width - cw, 0],
    [0, height - ch],
    [width - cw, height - ch],
  ] as const;
  let maxCornerFraction = 0;
  for (const [cx, cy] of corners) {
    let dirty = 0;
    const total = cw * ch;
    for (let y = cy; y < cy + ch; y++) {
      for (let x = cx; x < cx + cw; x++) {
        const idx = (y * width + x) * 4;
        const diff = Math.max(
          Math.abs(data[idx]! - expectedBg[0]),
          Math.abs(data[idx + 1]! - expectedBg[1]),
          Math.abs(data[idx + 2]! - expectedBg[2]),
        );
        if (diff > 18) dirty++;
      }
    }
    maxCornerFraction = Math.max(maxCornerFraction, dirty / Math.max(1, total));
  }

  return ROUND4(maxCornerFraction);
}

export function measureSourceExposureLog2(source: Raster, subjectMask: Uint8Array | null): number | null {
  const { width, height, data } = source;
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / 32_768));
  const luminances: number[] = [];
  for (let i = 0; i < total; i += stride) {
    if (subjectMask && subjectMask[i]! < 128) continue;
    const p = i * 4;
    if (data[p + 3]! < 240) continue;
    const lum = 0.2126 * SRGB8_TO_LINEAR[data[p]!]!
      + 0.7152 * SRGB8_TO_LINEAR[data[p + 1]!]!
      + 0.0722 * SRGB8_TO_LINEAR[data[p + 2]!]!;
    if (lum > 0.001 && lum < 0.98) luminances.push(lum);
  }
  return luminances.length >= 16 ? ROUND4(Math.log2(median(luminances))) : null;
}

export interface CataloguePlacedMarkMeasurement {
  readonly placedMarkBoxes: readonly PixelRect[];
  readonly beforeMarkPlacement: Raster;
}

export function measureCataloguePhoto(input: {
  readonly photoId: string;
  readonly sourceSha256: string;
  readonly source: Raster;
  readonly rendered: Raster;
  readonly atlas: PartAtlas;
  readonly expectedBg: Rgb;
  readonly outsideMatteMaxDelta: number;
  readonly cornerMarksDetected: number;
  readonly personDetected: boolean;
  readonly enlargementScale: number | null;
} & Partial<CataloguePlacedMarkMeasurement>): CataloguePhotoMeasurement {
  const subjectMask = input.atlas.getMask({ part: 'subject' }, 'working');
  const subjectBox = subjectMask ? alphaBoundingBox(subjectMask, input.atlas.workingSize, 128) : null;
  const subjectFound = subjectBox !== null;
  const subjectReliable = subjectFound && input.atlas.isReliable({ part: 'subject' });

  const border = measureBackgroundBorder(input.rendered, input.expectedBg);
  const renderedFg = measureForegroundOnBackdrop(input.rendered, input.expectedBg,
    input.beforeMarkPlacement ? input.placedMarkBoxes ?? [] : []);
  const outW = input.rendered.width;
  const outH = input.rendered.height;

  const box = renderedFg.box;
  const fill = box ? ROUND4(Math.max(box.width / outW, box.height / outH)) : null;
  const center: readonly [number, number] | null = box
    ? [ROUND4((box.x + box.width / 2) / outW), ROUND4((box.y + box.height / 2) / outH)]
    : null;
  const margins: readonly [number, number, number, number] | null = box
    ? [
        ROUND4(box.x / outW),
        ROUND4(box.y / outH),
        ROUND4((outW - box.x - box.width) / outW),
        ROUND4((outH - box.y - box.height) / outH),
      ]
    : null;

  return {
    photoId: input.photoId,
    sourceSha256: input.sourceSha256,
    width: input.source.width,
    height: input.source.height,
    outputWidth: outW,
    outputHeight: outH,
    subjectFound,
    subjectReliable,
    touchesBorder: renderedFg.touchesBorder,
    personDetected: input.personDetected,
    fill,
    center,
    margins,
    backgroundRgb: border.rgb,
    backgroundResidualRms: border.residualRms,
    exposureLog2: renderedFg.exposureLog2,
    whiteBalanceLog2: border.whiteBalanceLog2,
    enlargementScale: input.enlargementScale === null ? null : ROUND4(input.enlargementScale),
    outsideMatteMaxDelta: input.outsideMatteMaxDelta,
    cornerMarkResidual: input.beforeMarkPlacement || box
      ? measureCornerMarkResidual(input.beforeMarkPlacement ?? input.rendered, input.expectedBg) : 0,
    cornerMarksDetected: input.cornerMarksDetected,
  };
}

/** Summarizes the catalogue run's own measurements at 0 LLM tokens. */
export function summarizeCatalogueSet(input: {
  readonly templateDigest: string;
  readonly photos: readonly {
    readonly measurement: CataloguePhotoMeasurement;
    readonly verdict: Verdict;
    readonly outlier?: CatalogueOutlier | null;
  }[];
  readonly learnedBrandMarkTemplates?: number;
  readonly targetReframe?: CatalogueSetSummary['targetReframe'];
}): CatalogueSetSummary {
  const fills: number[] = [];
  const cx: number[] = [];
  const cy: number[] = [];
  const rms: number[] = [];
  const exp: number[] = [];
  const wbR: number[] = [];
  const wbB: number[] = [];
  const scales: number[] = [];

  let cleanCount = 0;
  let lookCount = 0;
  let partialCount = 0;
  let outlierCount = 0;

  for (const item of input.photos) {
    if (item.verdict.state === 'clean') cleanCount++;
    else if (item.verdict.state === 'look') lookCount++;
    else partialCount++;
    if (item.outlier) outlierCount++;

    const m = item.measurement;
    if (m.fill !== null) fills.push(m.fill);
    if (m.center) {
      cx.push(m.center[0]);
      cy.push(m.center[1]);
    }
    rms.push(m.backgroundResidualRms);
    if (m.exposureLog2 !== null) exp.push(m.exposureLog2);
    if (m.whiteBalanceLog2) {
      wbR.push(m.whiteBalanceLog2[0]);
      wbB.push(m.whiteBalanceLog2[1]);
    }
    if (m.enlargementScale !== null) scales.push(m.enlargementScale);
  }

  return {
    schema: 'catalogue-set-summary-v1',
    templateDigest: input.templateDigest,
    count: input.photos.length,
    cleanCount,
    lookCount,
    partialCount,
    outlierCount,
    tokensUsed: 0,
    providerCalls: 0,
    spendMicros: 0,
    fill: computeRobustSpread(fills),
    centerX: computeRobustSpread(cx),
    centerY: computeRobustSpread(cy),
    backgroundResidualRms: computeRobustSpread(rms),
    exposureLog2: computeRobustSpread(exp),
    whiteBalanceRedLog2: computeRobustSpread(wbR),
    whiteBalanceBlueLog2: computeRobustSpread(wbB),
    enlargementScale: computeRobustSpread(scales),
    learnedBrandMarkTemplates: input.learnedBrandMarkTemplates ?? 0,
    targetReframe: input.targetReframe ?? null,
  };
}

/**
 * Flags catalogue outliers strictly from the run's own measurements and host-derived doubts.
 * Uses robust set medians/MADs combined with physical tolerances so uniform clean sets stay
 * silent while real defects (seeded or organic) are captured and escalated reliably.
 */
export function detectCatalogueOutliers(input: {
  readonly template: RoleProgram;
  readonly summary: CatalogueSetSummary;
  readonly photos: readonly {
    readonly photoId: string;
    readonly sourceSha256: string;
    readonly measurement: CataloguePhotoMeasurement;
    readonly verdict: Verdict;
  }[];
}): readonly CatalogueOutlier[] {
  const { template, summary, photos } = input;
  const frame = template.reframe?.kind === 'frame' ? template.reframe : null;
  const targetFill = frame && frame.margin !== null ? 1 - 2 * frame.margin : null;
  const maxEnlargement = frame?.maxEnlargement ?? template.policies.maxEnlargement ?? 4.0;
  const whenTooSmall = frame?.whenTooSmall ?? template.policies.whenTooSmall ?? 'needs-check';
  const removeMarks = template.policies.logos === 'remove' || template.policies.logos === 'replace';
  const hasPeers = photos.length >= 3;

  const outliers: CatalogueOutlier[] = [];

  for (const photo of photos) {
    const m = photo.measurement;
    const reasons: CatalogueOutlierReason[] = [];
    const extraDoubts: Doubt[] = [];
    let metricValue: number | null = null;
    let escalate = false;

    const addReason = (reason: CatalogueOutlierReason, isEscalate: boolean, value: number | null, doubt?: Doubt) => {
      if (!reasons.includes(reason)) reasons.push(reason);
      if (isEscalate) escalate = true;
      if (metricValue === null && value !== null) metricValue = value;
      if (doubt) extraDoubts.push(doubt);
    };

    if (m.personDetected) {
      addReason('person-detected', true, 1, {
        layerId: 'catalogue-safety',
        primitive: 'protected-detail',
        about: 'where',
        box: null,
        from: 'measured',
        gating: true,
        note: 'Person detected in photo; fail-closed protection held the photo for review.',
      });
    }

    if (!m.subjectFound) {
      addReason('subject-missing', true, 0, {
        layerId: 'reframe',
        primitive: 'composition',
        about: 'where',
        box: null,
        from: 'measured',
        gating: true,
        note: 'No foreground subject mask could be isolated.',
      });
    } else if (!m.subjectReliable) {
      addReason('subject-unreliable', true, 0, {
        layerId: 'reframe',
        primitive: 'seam',
        about: 'where',
        box: null,
        from: 'measured',
        gating: true,
        note: 'Subject matte confidence is below the catalogue admission floor.',
      });
    }

    if (frame && (m.outputWidth !== frame.width || m.outputHeight !== frame.height)) {
      addReason('output-size-mismatch', true, Math.abs(m.outputWidth - frame.width) + Math.abs(m.outputHeight - frame.height), {
        layerId: 'reframe',
        primitive: 'composition',
        about: 'what',
        box: null,
        from: 'measured',
        gating: true,
        note: `Rendered ${m.outputWidth} × ${m.outputHeight} px instead of ${frame.width} × ${frame.height} px.`,
      });
    }

    if (m.outsideMatteMaxDelta > 0) {
      addReason('outside-matte-delta', true, m.outsideMatteMaxDelta, {
        layerId: 'matte-guard',
        primitive: 'protected-detail',
        about: 'where',
        box: null,
        from: 'measured',
        gating: true,
        note: `Exterior pixel changed by ${m.outsideMatteMaxDelta}/255 outside the resolved matte.`,
      });
    }

    if (whenTooSmall !== 'keep-size' && m.enlargementScale !== null && m.enlargementScale > maxEnlargement + 1e-4) {
      addReason('enlargement-exceeded', true, m.enlargementScale, {
        layerId: 'reframe',
        primitive: 'surface',
        about: 'what',
        box: null,
        from: 'measured',
        gating: true,
        note: `Required scale ${m.enlargementScale.toFixed(2)}× exceeds max enlargement ${maxEnlargement.toFixed(2)}×.`,
      });
    }

    const bgFloor = 4.5;
    const bgLimit = hasPeers && summary.backgroundResidualRms
      ? Math.max(bgFloor, summary.backgroundResidualRms.median + 3.5 * Math.max(0.5, summary.backgroundResidualRms.mad))
      : bgFloor;
    if (m.backgroundResidualRms > bgLimit) {
      addReason('background-residual-outlier', true, m.backgroundResidualRms, {
        layerId: 'normalize-backdrop',
        primitive: 'edit-effect',
        about: 'what',
        box: null,
        from: 'measured',
        gating: true,
        note: `Background residual RMS ${m.backgroundResidualRms.toFixed(2)} exceeds limit ${bgLimit.toFixed(2)}.`,
      });
    }

    if (removeMarks && m.cornerMarkResidual > 0.015) {
      addReason('corner-mark-residual', true, m.cornerMarkResidual, {
        layerId: 'remove-corner-marks',
        primitive: 'edit-effect',
        about: 'what',
        box: null,
        from: 'measured',
        gating: true,
        note: `Corner zone still contains ${(m.cornerMarkResidual * 100).toFixed(1)}% non-background pixels.`,
      });
    }

    if (m.fill !== null) {
      const targetDiff = targetFill !== null ? Math.abs(m.fill - targetFill) : 0;
      const setDiff = hasPeers && summary.fill ? Math.abs(m.fill - summary.fill.median) : 0;
      const setLimit = hasPeers && summary.fill ? Math.max(0.08, 3.5 * summary.fill.mad) : 0.08;
      if (targetDiff > 0.08 || (hasPeers && setDiff > setLimit)) {
        const deviation = Math.max(targetDiff, setDiff);
        addReason('fill-outlier', deviation > 0.12, ROUND4(deviation), {
          layerId: 'reframe',
          primitive: 'composition',
          about: 'what',
          box: null,
          from: 'measured',
          gating: deviation > 0.12,
          note: `Subject fill ${(m.fill * 100).toFixed(1)}% deviates from catalogue framing target.`,
        });
      }
    }

    if (m.center !== null) {
      const targetCenterDiff = Math.max(Math.abs(m.center[0] - 0.5), Math.abs(m.center[1] - 0.5));
      const setCenterDiff = hasPeers && summary.centerX && summary.centerY
        ? Math.max(Math.abs(m.center[0] - summary.centerX.median), Math.abs(m.center[1] - summary.centerY.median))
        : 0;
      const setLimit = hasPeers && summary.centerX && summary.centerY
        ? Math.max(0.05, 3.5 * Math.max(summary.centerX.mad, summary.centerY.mad))
        : 0.05;
      if (targetCenterDiff > 0.05 || (hasPeers && setCenterDiff > setLimit)) {
        const deviation = Math.max(targetCenterDiff, setCenterDiff);
        addReason('centering-outlier', deviation > 0.09, ROUND4(deviation), {
          layerId: 'reframe',
          primitive: 'composition',
          about: 'what',
          box: null,
          from: 'measured',
          gating: deviation > 0.09,
          note: `Subject centre (${m.center[0].toFixed(3)}, ${m.center[1].toFixed(3)}) sits off-centre.`,
        });
      }
    }

    // Cross-photo subject luminance compares exposure only when tone syncing is active;
    // under `preserve`, distinct SKUs legitimately differ in surface albedo (for example dark blue vs pale tan),
    // so only near-black/corrupted frames flag as exposure outliers.
    const toneSyncActive = template.policies.toneSync === 'set-median' || template.policies.toneSync === 'reference';
    if (m.exposureLog2 !== null && m.exposureLog2 < -5.5) {
      addReason('exposure-outlier', true, m.exposureLog2, {
        layerId: 'match-set-tone',
        primitive: 'surface',
        about: 'what',
        box: null,
        from: 'measured',
        gating: true,
        note: `Subject exposure (${m.exposureLog2.toFixed(2)} log2 luminance) is severely crushed.`,
      });
    } else if (toneSyncActive && hasPeers && m.exposureLog2 !== null && summary.exposureLog2 && summary.exposureLog2.count >= 3) {
      const expDiff = Math.abs(m.exposureLog2 - summary.exposureLog2.median);
      const expLimit = Math.max(0.85, 3.5 * Math.max(0.15, summary.exposureLog2.mad));
      if (expDiff > expLimit) {
        addReason('exposure-outlier', expDiff > 1.35, ROUND4(expDiff), {
          layerId: 'match-set-tone',
          primitive: 'surface',
          about: 'what',
          box: null,
          from: 'measured',
          gating: expDiff > 1.35,
          note: `Subject exposure differs from the set median by ${expDiff.toFixed(2)} EV.`,
        });
      }
    }

    if (hasPeers && m.whiteBalanceLog2 && summary.whiteBalanceRedLog2 && summary.whiteBalanceBlueLog2) {
      const wbDiff = Math.max(
        Math.abs(m.whiteBalanceLog2[0] - summary.whiteBalanceRedLog2.median),
        Math.abs(m.whiteBalanceLog2[1] - summary.whiteBalanceBlueLog2.median),
      );
      const wbLimit = Math.max(0.09, 3.5 * Math.max(0.015, summary.whiteBalanceRedLog2.mad, summary.whiteBalanceBlueLog2.mad));
      if (wbDiff > wbLimit) {
        addReason('white-balance-outlier', wbDiff > 0.16, ROUND4(wbDiff), {
          layerId: 'normalize-backdrop',
          primitive: 'surface',
          about: 'what',
          box: null,
          from: 'measured',
          gating: false,
          note: `Backdrop neutral balance shifts by ${wbDiff.toFixed(3)} log2 stops from set median.`,
        });
      }
    }

    if (photo.verdict.doubts.some(doubt => doubt.gating) && reasons.length === 0) {
      addReason('gating-doubt', true, null);
    }

    if (reasons.length > 0) {
      const mergedDoubts = [...photo.verdict.doubts, ...extraDoubts];
      outliers.push({
        photoId: photo.photoId,
        sourceSha256: photo.sourceSha256,
        severity: escalate ? 'escalate' : 'review',
        reasons,
        metricValue,
        doubts: mergedDoubts,
        note: extraDoubts[0]?.note ?? photo.verdict.doubts[0]?.note ?? reasons.join(', '),
      });
    }
  }

  return outliers;
}

/**
 * Plans bounded engine escalation for catalogue outliers using the existing fail-closed
 * `planMethodEscalation` arithmetic. Makes zero network calls and reserves $0.
 */
export function planCatalogueOutlierEscalation(
  outliers: readonly CatalogueOutlier[],
  perPhotoCapMicros: number | null | undefined,
  options?: { readonly includeReview?: boolean },
): MethodEscalationPlan | null {
  const eligible = options?.includeReview
    ? outliers
    : outliers.filter(outlier => outlier.severity === 'escalate');
  const exceptions: MethodException[] = eligible.map(outlier => ({
    photo: outlier.photoId,
    check: outlier.reasons[0] ?? 'unknown',
    value: outlier.metricValue,
  }));
  return planMethodEscalation(exceptions, perPhotoCapMicros);
}

// ---------------------------------------------------------------------------------------------------------------
// Set metrics measured against the set's own backdrop (not a hardcoded white), with shadow style, four-sided
// margins, ground line and per-metric MAD outlier flags. Additive: nothing above calls this, so the run summary,
// outliers and receipts of `summarizeCatalogueSet` / `detectCatalogueOutliers` are unchanged.
// ---------------------------------------------------------------------------------------------------------------

export type CatalogueShadowStyle = 'none' | 'contact' | 'directional' | 'unknown';
export type CatalogueSetShadowStyle = CatalogueShadowStyle | 'mixed';

/** One photo's backdrop, framing and shadow, measured on its own pixels (callers pass rasters of about 512 px). */
export interface CatalogueSetRowMetrics {
  readonly photoId: string;
  readonly width: number;
  readonly height: number;
  readonly backdropRgb: readonly [number, number, number];
  readonly backdropLab: readonly [number, number, number];
  /** Border is a plain sweep (low residual, not dark), so shadows on it can be measured. */
  readonly backdropPlain: boolean;
  readonly subjectBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  /** Fractions of the frame: left and right of width, top and bottom of height. */
  readonly margins: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | null;
  /** Where the product meets the ground: subject bottom edge as a fraction of height. */
  readonly groundlineY: number | null;
  readonly shadow: {
    readonly style: CatalogueShadowStyle;
    /** Median linear-light darkening of the backdrop inside the shadow (0..1). */
    readonly opacity: number | null;
    /** Shadow centroid direction from the subject centre: 0 = straight down, +90 = right, -90 = left, 180 = up. */
    readonly directionDeg: number | null;
    /** Shadow pixel count over the subject box area. */
    readonly coverage: number | null;
    /**
     * Edge falloff width over subject box height (about 0.01 hard-edged, 0.1 and up soft); null when there is no
     * measurable shadow edge. Absent on rows built before this field existed.
     */
    readonly softness?: number | null;
  };
}

export type CatalogueSetMetric =
  | 'backdrop-de00'
  | 'margin-left'
  | 'margin-top'
  | 'margin-right'
  | 'margin-bottom'
  | 'groundline-y'
  | 'shadow-style'
  | 'shadow-opacity'
  | 'shadow-direction'
  | 'shadow-softness';

export interface CatalogueSetMetricFlag {
  readonly metric: CatalogueSetMetric;
  readonly value: number;
  readonly median: number;
  readonly limit: number;
}

export interface CatalogueSetMetrics {
  readonly schema: 'catalogue-set-metrics-v1';
  readonly count: number;
  readonly backdrop: {
    readonly medianRgb: readonly [number, number, number];
    readonly hex: string;
    readonly labMedian: readonly [number, number, number];
    /** Each row's CIEDE2000 distance to the set-median backdrop. */
    readonly de00: RobustSpread | null;
    readonly plainRate: number;
  };
  readonly margins: {
    readonly left: RobustSpread | null;
    readonly top: RobustSpread | null;
    readonly right: RobustSpread | null;
    readonly bottom: RobustSpread | null;
  };
  readonly groundlineY: RobustSpread | null;
  readonly shadow: {
    readonly style: CatalogueSetShadowStyle;
    readonly measuredCount: number;
    readonly presenceRate: number | null;
    readonly styleCounts: { readonly none: number; readonly contact: number; readonly directional: number };
    readonly opacity: RobustSpread | null;
    readonly directionDeg: RobustSpread | null;
    /** Spread of per-row `softness`. Additive. */
    readonly softness?: RobustSpread | null;
  };
  readonly rows: readonly {
    readonly photoId: string;
    readonly backdropDe00: number;
    readonly flags: readonly CatalogueSetMetricFlag[];
  }[];
  readonly outlierCount: number;
}

const BACKDROP_MATCH_DELTA = 10;
const PLAIN_BACKDROP_MAX_RMS = 6;
const PLAIN_BACKDROP_MIN_L = 55;
const SHADOW_MIN_RATIO = 0.25;
const SHADOW_MAX_RATIO = 0.98;
const SHADOW_MAX_CHANNEL_SPREAD = 0.08;
/** Modified z-score: 3.5 robust standard deviations (MAD scaled by 1.4826). */
const OUTLIER_Z = 3.5 * 1.4826;
/** Share of measurable rows one style needs before the set is called that style instead of mixed. */
const SHADOW_CONSENSUS_SHARE = 0.75;

const toHex = (rgb: readonly [number, number, number]): string =>
  `#${rgb.map(c => c.toString(16).padStart(2, '0')).join('')}`;

/**
 * Measures backdrop, four-sided margins, ground line and shadow on one raster. The subject is `subjectMask` when
 * given (same size, >= 128 is subject); otherwise every non-backdrop pixel that is not a uniform linear-light
 * darkening of the backdrop, filled row-wise between its outermost subject pixels. Without a mask a mostly neutral
 * product cannot be told from its shadow: the whole foreground is then the subject and the shadow is `unknown`.
 */
export function measureCatalogueSetRow(input: {
  readonly photoId: string;
  readonly raster: Raster;
  readonly subjectMask?: Uint8Array | null;
}): CatalogueSetRowMetrics {
  const { raster, photoId } = input;
  const { width, height, data } = raster;
  const border = measureBackgroundBorder(raster, [255, 255, 255]);
  const bg = border.rgb;
  const plainness = measureBackgroundBorder(raster, bg);
  const bgLab = srgb8ToLab(bg[0], bg[1], bg[2]);
  const backdropLab: readonly [number, number, number] = [ROUND4(bgLab.l), ROUND4(bgLab.a), ROUND4(bgLab.b)];
  const backdropPlain = plainness.residualRms <= PLAIN_BACKDROP_MAX_RMS && bgLab.l >= PLAIN_BACKDROP_MIN_L;
  const mask = input.subjectMask && input.subjectMask.length === width * height ? input.subjectMask : null;

  const bgLin = [SRGB8_TO_LINEAR[bg[0]]!, SRGB8_TO_LINEAR[bg[1]]!, SRGB8_TO_LINEAR[bg[2]]!] as const;
  const bgLuma = 0.2126 * bgLin[0] + 0.7152 * bgLin[1] + 0.0722 * bgLin[2];
  // 0 backdrop, 1 subject, 2 shadow candidate
  const kind = new Uint8Array(width * height);
  let subjectCount = 0;
  let shadowCount = 0;
  for (let i = 0, n = width * height; i < n; i++) {
    const p = i * 4;
    if (data[p + 3]! < 16) continue;
    const r = data[p]!;
    const g = data[p + 1]!;
    const b = data[p + 2]!;
    if (mask) {
      if (mask[i]! >= 128) { kind[i] = 1; subjectCount++; continue; }
    }
    const diff = Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2]));
    if (diff <= BACKDROP_MATCH_DELTA) continue;
    let shadowLike = false;
    if (backdropPlain && bgLin[0] > 0.02 && bgLin[1] > 0.02 && bgLin[2] > 0.02) {
      const rr = SRGB8_TO_LINEAR[r]! / bgLin[0];
      const rg = SRGB8_TO_LINEAR[g]! / bgLin[1];
      const rb = SRGB8_TO_LINEAR[b]! / bgLin[2];
      const lo = Math.min(rr, rg, rb);
      const hi = Math.max(rr, rg, rb);
      shadowLike = lo >= SHADOW_MIN_RATIO && hi <= SHADOW_MAX_RATIO && hi - lo <= SHADOW_MAX_CHANNEL_SPREAD;
    }
    if (shadowLike) { kind[i] = 2; shadowCount++; }
    else if (!mask) { kind[i] = 1; subjectCount++; }
  }

  let shadowMeasurable = backdropPlain;
  if (!mask) {
    if (subjectCount < 0.25 * (subjectCount + shadowCount)) {
      // Mostly neutral foreground: the colour test cannot separate product from shadow.
      for (let i = 0; i < kind.length; i++) if (kind[i] === 2) kind[i] = 1;
      subjectCount += shadowCount;
      shadowCount = 0;
      shadowMeasurable = false;
    } else {
      // Neutral parts of the product sit between its coloured edges on the same row.
      for (let y = 0; y < height; y++) {
        let lo = -1;
        let hi = -1;
        for (let x = 0; x < width; x++) {
          if (kind[y * width + x] === 1) { if (lo < 0) lo = x; hi = x; }
        }
        for (let x = lo + 1; lo >= 0 && x < hi; x++) {
          const i = y * width + x;
          if (kind[i] === 2) { kind[i] = 1; subjectCount++; shadowCount--; }
        }
      }
    }
  }

  let minX = width; let minY = height; let maxX = -1; let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (kind[y * width + x] !== 1) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) {
    return {
      photoId, width, height, backdropRgb: bg, backdropLab, backdropPlain,
      subjectBox: null, margins: null, groundlineY: null,
      shadow: { style: 'unknown', opacity: null, directionDeg: null, coverage: null, softness: null },
    };
  }
  const box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const margins = {
    left: ROUND4(minX / width),
    top: ROUND4(minY / height),
    right: ROUND4((width - 1 - maxX) / width),
    bottom: ROUND4((height - 1 - maxY) / height),
  };
  const groundlineY = ROUND4((maxY + 1) / height);
  const unknownShadow = { style: 'unknown' as const, opacity: null, directionDeg: null, coverage: null, softness: null };
  if (!shadowMeasurable) {
    return { photoId, width, height, backdropRgb: bg, backdropLab, backdropPlain, subjectBox: box, margins, groundlineY, shadow: unknownShadow };
  }

  const boxArea = box.width * box.height;
  const drops: number[] = [];
  let sx = 0; let sy = 0; let n = 0; let topY = height;
  const dropStride = Math.max(1, Math.floor(shadowCount / 32_768));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (kind[i] !== 2) continue;
      sx += x; sy += y; n++;
      if (y < topY) topY = y;
      if (n % dropStride === 0) {
        const p = i * 4;
        const luma = 0.2126 * SRGB8_TO_LINEAR[data[p]!]! + 0.7152 * SRGB8_TO_LINEAR[data[p + 1]!]!
          + 0.0722 * SRGB8_TO_LINEAR[data[p + 2]!]!;
        drops.push(1 - luma / Math.max(1e-6, bgLuma));
      }
    }
  }
  const coverage = ROUND4(n / Math.max(1, boxArea));
  if (n < Math.max(16, 0.01 * boxArea)) {
    return {
      photoId, width, height, backdropRgb: bg, backdropLab, backdropPlain, subjectBox: box, margins, groundlineY,
      shadow: { style: 'none', opacity: null, directionDeg: null, coverage, softness: null },
    };
  }
  const subjectCx = box.x + box.width / 2;
  const subjectCy = box.y + box.height / 2;
  const dx = sx / n - subjectCx;
  const dy = sy / n - subjectCy;
  const directionDeg = ROUND4(Math.atan2(dx, dy) * 180 / Math.PI);
  const contact = Math.abs(dx) <= 0.2 * box.width && topY >= maxY - 0.2 * box.height;
  return {
    photoId, width, height, backdropRgb: bg, backdropLab, backdropPlain, subjectBox: box, margins, groundlineY,
    shadow: {
      style: contact ? 'contact' : 'directional', opacity: ROUND4(median(drops)), directionDeg, coverage,
      softness: measureShadowSoftness(kind, data, width, height, bgLuma, box.height),
    },
  };
}

/**
 * Edge falloff of the shadow: along each row, from a shadow run end that meets plain backdrop, the pixels needed to
 * reach 80% of the run's 90th-percentile darkening. Median over runs, divided by the subject box height.
 */
function measureShadowSoftness(
  kind: Uint8Array, data: Uint8ClampedArray | Uint8Array, width: number, height: number, bgLuma: number, boxHeight: number,
): number | null {
  const dropAt = (i: number): number => {
    const p = i * 4;
    const luma = 0.2126 * SRGB8_TO_LINEAR[data[p]!]! + 0.7152 * SRGB8_TO_LINEAR[data[p + 1]!]!
      + 0.0722 * SRGB8_TO_LINEAR[data[p + 2]!]!;
    return 1 - luma / Math.max(1e-6, bgLuma);
  };
  const widths: number[] = [];
  for (let y = 0; y < height; y++) {
    let x = 0;
    while (x < width) {
      if (kind[y * width + x] !== 2) { x++; continue; }
      const start = x;
      while (x < width && kind[y * width + x] === 2) x++;
      const end = x - 1;
      const len = end - start + 1;
      if (len < 4) continue;
      const drops: number[] = [];
      for (let k = start; k <= end; k++) drops.push(dropAt(y * width + k));
      const sorted = [...drops].sort((a, b) => a - b);
      const target = 0.8 * sorted[Math.min(sorted.length - 1, Math.floor(0.9 * sorted.length))]!;
      if (target <= 0) continue;
      const half = len >> 1;
      const ramp = (from: number, dir: 1 | -1): number => {
        let steps = 1;
        for (let k = 0; k < half; k++, steps++) if (drops[dir === 1 ? k : len - 1 - k]! >= target) break;
        return steps;
      };
      // An end only counts when it meets backdrop, not the product or the frame edge.
      if (start > 0 && kind[y * width + start - 1] === 0) widths.push(ramp(start, 1));
      if (end < width - 1 && kind[y * width + end + 1] === 0) widths.push(ramp(end, -1));
    }
  }
  if (widths.length < 4 || boxHeight <= 0) return null;
  return ROUND4(median(widths) / boxHeight);
}

/**
 * Median of angles on the circle (degrees, result in (-180, 180]): values are unwrapped around the circular mean,
 * then the plain median is taken. When no value moves in that unwrap the plain median is returned unchanged, so sets
 * away from the +-180 seam keep exactly their linear result.
 */
export function circularMedianDeg(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const rad = Math.PI / 180;
  const ref = Math.atan2(values.reduce((a, v) => a + Math.sin(v * rad), 0), values.reduce((a, v) => a + Math.cos(v * rad), 0)) / rad;
  const unwrapped = values.map(v => ref + wrapDeg(v - ref));
  if (unwrapped.every((u, i) => Math.abs(u - values[i]!) < 1e-9)) return median(values);
  return wrapDeg(median(unwrapped));
}

/** Median absolute circular distance from `center`, in degrees. */
export function circularMadDeg(values: readonly number[], center = circularMedianDeg(values)): number {
  if (values.length === 0) return 0;
  return median(values.map(v => Math.abs(wrapDeg(v - center))));
}

function wrapDeg(d: number): number {
  const m = ((d % 360) + 360) % 360;
  return m > 180 ? m - 360 : m;
}

function computeCircularSpreadDeg(values: readonly number[]): RobustSpread | null {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return null;
  const med = circularMedianDeg(finite);
  return { count: finite.length, median: ROUND4(med), mad: ROUND4(circularMadDeg(finite, med)) };
}

const angleDiff = (a: number, b: number): number => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

function robustLimit(spread: RobustSpread, floor: number): number {
  return Math.max(floor, OUTLIER_Z * spread.mad);
}

/**
 * Summarizes rows against the set-median CIELAB backdrop and flags, per metric, rows whose distance from the set
 * median exceeds both a physical floor and 3.5 robust standard deviations. Needs 3 rows before anything is flagged.
 */
export function summarizeCatalogueSetMetrics(rows: readonly CatalogueSetRowMetrics[]): CatalogueSetMetrics {
  const medianRgb: readonly [number, number, number] = rows.length
    ? [0, 1, 2].map(c => Math.round(median(rows.map(r => r.backdropRgb[c]!)))) as unknown as [number, number, number]
    : [255, 255, 255];
  const labMedian: readonly [number, number, number] = rows.length
    ? [0, 1, 2].map(c => ROUND4(median(rows.map(r => r.backdropLab[c]!)))) as unknown as [number, number, number]
    : [100, 0, 0];
  const setLab = { l: labMedian[0], a: labMedian[1], b: labMedian[2] };
  const de00s = rows.map(r => ROUND4(deltaE2000Lab(setLab, { l: r.backdropLab[0], a: r.backdropLab[1], b: r.backdropLab[2] })));

  const side = (key: 'left' | 'top' | 'right' | 'bottom') =>
    computeRobustSpread(rows.flatMap(r => r.margins ? [r.margins[key]] : []));
  const margins = { left: side('left'), top: side('top'), right: side('right'), bottom: side('bottom') };
  const groundlineY = computeRobustSpread(rows.flatMap(r => r.groundlineY === null ? [] : [r.groundlineY]));

  const styleCounts = { none: 0, contact: 0, directional: 0 };
  for (const r of rows) if (r.shadow.style !== 'unknown') styleCounts[r.shadow.style]++;
  const measuredCount = styleCounts.none + styleCounts.contact + styleCounts.directional;
  let style: CatalogueSetShadowStyle = 'unknown';
  if (measuredCount > 0 && measuredCount >= 0.5 * rows.length) {
    const top = (['contact', 'none', 'directional'] as const).find(s => styleCounts[s] >= SHADOW_CONSENSUS_SHARE * measuredCount);
    style = top ?? 'mixed';
  }
  const opacity = computeRobustSpread(rows.flatMap(r => r.shadow.opacity === null ? [] : [r.shadow.opacity]));
  const directionDeg = computeCircularSpreadDeg(rows.flatMap(r => r.shadow.directionDeg === null ? [] : [r.shadow.directionDeg]));
  const softness = computeRobustSpread(rows.flatMap(r => r.shadow.softness == null ? [] : [r.shadow.softness]));

  const hasPeers = rows.length >= 3;
  const de00Spread = computeRobustSpread(de00s);
  const rowsOut = rows.map((r, index) => {
    const flags: CatalogueSetMetricFlag[] = [];
    if (hasPeers) {
      const check = (metric: CatalogueSetMetric, value: number | null, spread: RobustSpread | null, floor: number,
        distance: (a: number, b: number) => number = (a, b) => Math.abs(a - b)) => {
        if (value === null || !spread || spread.count < 3) return;
        const limit = ROUND4(robustLimit(spread, floor));
        if (distance(value, spread.median) > limit) flags.push({ metric, value, median: spread.median, limit });
      };
      // ΔE00 is already a distance from the set median backdrop.
      const de = de00s[index]!;
      const deLimit = ROUND4(Math.max(2, (de00Spread?.median ?? 0) + OUTLIER_Z * (de00Spread?.mad ?? 0)));
      if (de > deLimit) flags.push({ metric: 'backdrop-de00', value: de, median: 0, limit: deLimit });
      if (r.margins) {
        check('margin-left', r.margins.left, margins.left, 0.03);
        check('margin-top', r.margins.top, margins.top, 0.03);
        check('margin-right', r.margins.right, margins.right, 0.03);
        check('margin-bottom', r.margins.bottom, margins.bottom, 0.03);
      }
      check('groundline-y', r.groundlineY, groundlineY, 0.03);
      if ((style === 'contact' || style === 'none' || style === 'directional')
        && r.shadow.style !== 'unknown' && r.shadow.style !== style) {
        flags.push({ metric: 'shadow-style', value: 1, median: 0, limit: 0 });
      }
      check('shadow-opacity', r.shadow.opacity, opacity, 0.1);
      check('shadow-direction', r.shadow.directionDeg, directionDeg, 25, angleDiff);
      check('shadow-softness', r.shadow.softness ?? null, softness, 0.05);
    }
    return { photoId: r.photoId, backdropDe00: de00s[index]!, flags };
  });

  return {
    schema: 'catalogue-set-metrics-v1',
    count: rows.length,
    backdrop: {
      medianRgb,
      hex: toHex(medianRgb),
      labMedian,
      de00: de00Spread,
      plainRate: rows.length ? ROUND4(rows.filter(r => r.backdropPlain).length / rows.length) : 0,
    },
    margins,
    groundlineY,
    shadow: {
      style,
      measuredCount,
      presenceRate: measuredCount ? ROUND4((styleCounts.contact + styleCounts.directional) / measuredCount) : null,
      styleCounts,
      opacity,
      directionDeg,
      softness,
    },
    rows: rowsOut,
    outlierCount: rowsOut.filter(r => r.flags.length > 0).length,
  };
}
