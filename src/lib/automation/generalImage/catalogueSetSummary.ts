import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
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
