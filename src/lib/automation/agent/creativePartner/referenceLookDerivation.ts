import { isCurveMap } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

interface CurveControlPoint {
  readonly x: number;
  readonly y: number;
}
import type { Document } from '@/model/Document';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { subjectVignettePlacement } from './lookPhotoAnalysis';
import {
  analysePhotoStatistics,
  safeTemperaturePermille,
  safeTintPermille,
  type PhotoStatistics,
} from './photoStatistics';
import { linearToSrgbUnit, srgbByteToLinear, safeNegativeExposureMilliEv, safePositiveExposureMilliEv } from './photoCorrection';

export interface DerivedToneCurve {
  readonly blackPermille: number;
  readonly toePermille: number;
  readonly midPermille: number;
  readonly shoulderPermille: number;
  readonly whitePermille: number;
}

export interface ReferenceLookProfile {
  readonly name: string;
  readonly referenceLongEdge: number;
  readonly targetLuminance: number;
  readonly targetRangeSrgb: number;
  readonly targetColorBalance: readonly [number, number, number];
  readonly temperatureOffsetPermille: number;
  readonly tintOffsetPermille: number;
  readonly targetSaturation: number;
  readonly vibranceDeltaPermille: number;
  readonly saturationDeltaPermille: number;
  readonly toneCurve: DerivedToneCurve | null;
  readonly grainPermille: number;
  readonly vignettePermille: number;
  readonly extraOperations: readonly CreativeAssignmentOperationValueV1[];
}

export interface DeriveReferenceLookInput {
  readonly name?: string;
  readonly document?: Document | null;
  readonly rgba?: Uint8Array | Uint8ClampedArray | null;
  readonly width?: number;
  readonly height?: number;
  readonly statistics?: PhotoStatistics | null;
  readonly extraWords?: string | null;
}

function clampInt(value: number, lo: number, hi: number): number {
  const rounded = Math.round(value);
  if (Object.is(rounded, -0)) return 0;
  return Math.max(lo, Math.min(hi, rounded));
}

function normalizeRgb(rgb: readonly [number, number, number]): [number, number, number] {
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  if (!(mean > 1e-6)) return [1, 1, 1];
  return [rgb[0] / mean, rgb[1] / mean, rgb[2] / mean];
}

function evaluatePiecewiseCurve(points: readonly CurveControlPoint[], x: number): number {
  if (points.length === 0) return x;
  const sorted = [...points].sort((a, b) => a.x - b.x);
  if (x <= sorted[0]!.x) return sorted[0]!.y;
  const last = sorted[sorted.length - 1]!;
  if (x >= last.x) return last.y;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i]!, b = sorted[i + 1]!;
    if (x >= a.x && x <= b.x) {
      const span = b.x - a.x;
      if (span <= 1e-6) return b.y;
      return a.y + ((x - a.x) / span) * (b.y - a.y);
    }
  }
  return x;
}

function measureSampleLookFeatures(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): {
  readonly srgbQuantiles: readonly [number, number, number, number, number];
  readonly midtoneChromaticity: readonly [number, number, number];
  readonly cornerVignettePermille: number;
} | null {
  const n = width * height;
  if (n < 16 || rgba.length !== n * 4) return null;
  const hist = new Uint32Array(256);
  let total = 0;
  let midR = 0, midG = 0, midB = 0, midCount = 0;
  let innerLuma = 0, innerCount = 0;
  let cornerLuma = 0, cornerCount = 0;

  const stride = Math.max(1, Math.floor(n / 32_768));
  for (let i = 0; i < n; i += stride) {
    const p = i * 4;
    if (rgba[p + 3]! < 32) continue;
    const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
    const srgbY = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    hist[Math.max(0, Math.min(255, srgbY))]! += 1;
    total += 1;

    if (srgbY >= 36 && srgbY <= 228) {
      midR += r / 255;
      midG += g / 255;
      midB += b / 255;
      midCount += 1;
    }

    const y = Math.floor(i / width), x = i - y * width;
    const nx = (x + 0.5) / width - 0.5;
    const ny = (y + 0.5) / height - 0.5;
    const rad2 = nx * nx + ny * ny;
    const linY = 0.2126 * srgbByteToLinear(r) + 0.7152 * srgbByteToLinear(g) + 0.0722 * srgbByteToLinear(b);
    if (rad2 >= 0.04 && rad2 <= 0.16) {
      innerLuma += linY;
      innerCount += 1;
    } else if (rad2 >= 0.34) {
      cornerLuma += linY;
      cornerCount += 1;
    }
  }
  if (total === 0) return null;

  const quantile = (q: number): number => {
    const target = Math.max(1, Math.ceil(total * q));
    let acc = 0;
    for (let code = 0; code < 256; code += 1) {
      acc += hist[code]!;
      if (acc >= target) return code / 255;
    }
    return 1;
  };

  let cornerVignettePermille = 0;
  if (innerCount >= 16 && cornerCount >= 16) {
    const innerMean = innerLuma / innerCount;
    const cornerMean = cornerLuma / cornerCount;
    if (innerMean > 0.05) {
      const drop = (innerMean - cornerMean) / innerMean;
      if (drop >= 0.22) {
        cornerVignettePermille = -clampInt((drop - 0.1) * 750, 80, 550);
      }
    }
  }

  return {
    srgbQuantiles: [quantile(0.01), quantile(0.22), quantile(0.5), quantile(0.78), quantile(0.99)],
    midtoneChromaticity: midCount >= 8 ? normalizeRgb([midR / midCount, midG / midCount, midB / midCount]) : [1, 1, 1],
    cornerVignettePermille,
  };
}

function collectDocumentEffects(document: Document | null | undefined): readonly AdjustmentNode[] {
  if (!document) return [];
  const effects: AdjustmentNode[] = [];
  for (const layer of document.layers) {
    if (!layer.visible) continue;
    for (const effect of layer.effects) {
      if (effect.enabled !== false && (effect.opacity ?? 1) > 0) effects.push(effect);
    }
  }
  return effects;
}

function interpretExtraWords(
  words: string,
  width: number,
  height: number,
  photoStatistics: PhotoStatistics | null,
): readonly CreativeAssignmentOperationValueV1[] {
  const trimmed = words.trim();
  if (!trimmed) return [];
  const digest = '0'.repeat(64);
  const source = {
    documentId: 'ask-set-ref',
    revision: 0,
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 1,
    rendererGeneration: 1,
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    sourceDigest: digest,
    sourceDigestAlgorithm: 'sha256-native-source-v1' as const,
    sourceTier: 'S0' as const,
  };
  try {
    const interpreted = interpretCreativeAssignmentLocallyV1({
      attempt: {
        sessionId: 'ask-set-ref',
        assignmentId: 'ask-set-ref',
        intentRevision: 1,
        workEpoch: 1,
        attemptId: 'ask-set-ref:1',
        source,
        parentBranchId: null,
        origin: 'local',
      },
      brief: {
        version: 'creative-assignment-v1',
        assignmentId: 'ask-set-ref',
        originalText: trimmed,
        intentRevision: 1,
        involvement: 'collaborate',
        context: null,
        clauses: [],
      },
      graph: { version: 'creative-assignment-graph-v1', sourceDigest: digest, operations: [], regions: [], protection: null },
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: trimmed,
      photoStatistics,
    });
    if (!interpreted || interpreted.code !== 'interpreted') return [];
    return interpreted.graph.operations
      .filter(op => op.scope.kind === 'whole-photo')
      .map(({ instanceId: _id, scope: _scope, ...value }) => value);
  } catch {
    return [];
  }
}

/**
 * Derives a reusable look profile from a reference photo's active adjustment nodes, its measured
 * pixel appearance (white balance, tone curve, saturation, vignette), and any explicit look words.
 */
export function deriveReferenceLookProfile(input: DeriveReferenceLookInput): ReferenceLookProfile {
  const width = input.width ?? input.document?.width ?? 1500;
  const height = input.height ?? input.document?.height ?? 1500;
  const referenceLongEdge = Math.max(1, width, height);

  const computedStats = input.statistics
    ?? (input.rgba && width * height <= 256 * 256
      ? analysePhotoStatistics(input.rgba, undefined, { width, height })
      : null);
  const sampleFeatures = input.rgba ? measureSampleLookFeatures(input.rgba, width, height) : null;

  let targetLuminance = computedStats ? Math.max(0.03, Math.min(0.72, computedStats.medianLuminance)) : 0.2;
  const targetRangeSrgb = computedStats
    ? Math.max(0.15, linearToSrgbUnit(computedStats.highLuminance) - linearToSrgbUnit(computedStats.lowLuminance))
    : 0.72;
  let targetColorBalance: readonly [number, number, number] = sampleFeatures
    ? sampleFeatures.midtoneChromaticity
    : computedStats && computedStats.neutralCount >= 8
      ? normalizeRgb(computedStats.neutralMean)
      : [1, 1, 1];
  const targetSaturation = computedStats ? computedStats.medianSaturation : 0.22;

  let temperatureOffsetPermille = 0;
  let tintOffsetPermille = 0;
  let vibranceDeltaPermille = 0;
  let saturationDeltaPermille = 0;
  let toneCurve: DerivedToneCurve | null = null;
  let grainPermille = 0;
  let vignettePermille = sampleFeatures?.cornerVignettePermille ?? 0;
  const extraMap = new Map<string, CreativeAssignmentOperationValueV1>();

  if (sampleFeatures) {
    const [q01, , , , q99] = sampleFeatures.srgbQuantiles;
    const liftedBlack = q01 >= 0.045 ? clampInt(q01 * 1000, 0, 220) : 0;
    const matteWhite = q99 <= 0.93 ? clampInt((q99 - 1) * 1000, -220, 0) : 0;
    if (liftedBlack >= 35 || matteWhite <= -45) {
      toneCurve = {
        blackPermille: liftedBlack,
        toePermille: Math.round(liftedBlack * 0.35),
        midPermille: 0,
        shoulderPermille: Math.round(matteWhite * 0.35),
        whitePermille: matteWhite,
      };
    }
  }

  for (const node of collectDocumentEffects(input.document)) {
    const scale = typeof node.opacity === 'number' ? Math.max(0, Math.min(1, node.opacity)) : 1;
    const num = (key: string, fallback = 0): number => {
      const v = node.params?.[key];
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    };
    switch (node.type) {
      case 'exposure': {
        if (!input.rgba && !input.statistics) {
          targetLuminance = Math.max(0.03, Math.min(0.72, targetLuminance * 2 ** (num('exposure') * scale)));
        }
        break;
      }
      case 'color-temperature': {
        temperatureOffsetPermille = clampInt(temperatureOffsetPermille + num('temperature') * 1000 * scale, -1000, 1000);
        tintOffsetPermille = clampInt(tintOffsetPermille + num('tint') * 1000 * scale, -250, 250);
        break;
      }
      case 'vibrance': {
        vibranceDeltaPermille = clampInt(vibranceDeltaPermille + num('vibrance') * 1000 * scale, -1000, 1000);
        saturationDeltaPermille = clampInt(saturationDeltaPermille + num('saturation') * 1000 * scale, -1000, 1000);
        break;
      }
      case 'curves': {
        const rawCurves = node.params?.curves;
        if (isCurveMap(rawCurves) && rawCurves.value.length > 0) {
          const pts = rawCurves.value;
          toneCurve = {
            blackPermille: clampInt(evaluatePiecewiseCurve(pts, 0) * 1000 * scale, -1000, 1000),
            toePermille: clampInt((evaluatePiecewiseCurve(pts, 0.22) - 0.22) * 1000 * scale, -1000, 1000),
            midPermille: clampInt((evaluatePiecewiseCurve(pts, 0.5) - 0.5) * 1000 * scale, -1000, 1000),
            shoulderPermille: clampInt((evaluatePiecewiseCurve(pts, 0.78) - 0.78) * 1000 * scale, -1000, 1000),
            whitePermille: clampInt((evaluatePiecewiseCurve(pts, 1) - 1) * 1000 * scale, -1000, 1000),
          };
        }
        break;
      }
      case 'brightness-contrast': {
        const c = num('contrast') * scale;
        const b = num('brightness') * scale;
        if (!toneCurve && (Math.abs(c) >= 0.04 || Math.abs(b) >= 0.03)) {
          toneCurve = {
            blackPermille: 0,
            toePermille: clampInt((-c * 140 + b * 180), -400, 400),
            midPermille: clampInt(b * 240, -400, 400),
            shoulderPermille: clampInt((c * 140 + b * 180), -400, 400),
            whitePermille: 0,
          };
        }
        break;
      }
      case 'film-grain': {
        grainPermille = Math.max(grainPermille, clampInt(num('intensity') * 1000 * scale, 0, 1000));
        break;
      }
      case 'vignette': {
        vignettePermille = clampInt(num('amount') * 1000 * scale, -1000, 1000);
        break;
      }
      case 'sepia': {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'sepia',
          sepiaPermille: clampInt(num('amount') * 1000 * scale, 0, 1000),
        });
        if (parsed) extraMap.set('sepia', parsed);
        break;
      }
      case 'glow': {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'glow',
          glowPermille: clampInt(num('strength') * 1000 * scale, 0, 2000),
        });
        if (parsed) extraMap.set('glow', parsed);
        break;
      }
      case 'clarity': {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'clarity',
          amountPermille: clampInt(num('amount') * 1000 * scale, -1000, 1000),
          radiusPixels: clampInt(num('radius', 24), 1, 64),
        });
        if (parsed) extraMap.set('clarity', parsed);
        break;
      }
      case 'split-toning': {
        const amt = clampInt(num('amount') * 1000 * scale, 0, 1000);
        if (amt > 0) {
          const shadowHex = typeof node.params?.shadowColor === 'string' ? node.params.shadowColor.toLowerCase() : '';
          const sign = shadowHex.startsWith('#f') || shadowHex.startsWith('#e') ? -1 : 1;
          const parsed = parseCreativeAssignmentOperationValueV1({
            kind: 'split-tone',
            splitTonePermille: sign * amt,
          });
          if (parsed) extraMap.set('split-tone', parsed);
        }
        break;
      }
      default:
        break;
    }
  }

  if (input.extraWords) {
    for (const op of interpretExtraWords(input.extraWords, width, height, computedStats)) {
      switch (op.kind) {
        case 'exposure':
          targetLuminance = Math.max(0.03, Math.min(0.72, targetLuminance * 2 ** (op.exposureMilliEv / 1000)));
          break;
        case 'temperature':
          temperatureOffsetPermille = clampInt(temperatureOffsetPermille + op.temperaturePermille, -1000, 1000);
          tintOffsetPermille = clampInt(tintOffsetPermille + op.tintPermille, -250, 250);
          break;
        case 'vibrance':
          vibranceDeltaPermille = clampInt(vibranceDeltaPermille + op.vibrancePermille, -1000, 1000);
          saturationDeltaPermille = clampInt(saturationDeltaPermille + op.saturationPermille, -1000, 1000);
          break;
        case 'curves':
          toneCurve = {
            blackPermille: clampInt((toneCurve?.blackPermille ?? 0) + op.blackPermille, -1000, 1000),
            toePermille: clampInt((toneCurve?.toePermille ?? 0) + op.toePermille, -1000, 1000),
            midPermille: clampInt((toneCurve?.midPermille ?? 0) + op.midPermille, -1000, 1000),
            shoulderPermille: clampInt((toneCurve?.shoulderPermille ?? 0) + op.shoulderPermille, -1000, 1000),
            whitePermille: clampInt((toneCurve?.whitePermille ?? 0) + op.whitePermille, -1000, 1000),
          };
          break;
        case 'brightness-contrast':
          if (!toneCurve) {
            toneCurve = {
              blackPermille: 0,
              toePermille: clampInt(Math.round(-op.contrastPermille * 0.14 + op.brightnessPermille * 0.18), -400, 400),
              midPermille: clampInt(Math.round(op.brightnessPermille * 0.24), -400, 400),
              shoulderPermille: clampInt(Math.round(op.contrastPermille * 0.14 + op.brightnessPermille * 0.18), -400, 400),
              whitePermille: 0,
            };
          }
          break;
        case 'film-grain':
          grainPermille = Math.max(grainPermille, op.grainPermille);
          break;
        case 'vignette':
          vignettePermille = op.vignettePermille;
          break;
        case 'sepia':
        case 'glow':
        case 'clarity':
        case 'split-tone':
        case 'color-range':
        case 'shadows-highlights':
          extraMap.set(op.kind, op);
          break;
        default:
          break;
      }
    }
  }

  // If the reference already rendered its temperature node into `rgba`, avoid double-counting.
  if (input.rgba && input.document && temperatureOffsetPermille !== 0 && !input.extraWords) {
    targetColorBalance = [1, 1, 1];
  }

  return Object.freeze({
    name: input.name?.trim() || input.extraWords?.trim() || input.document?.name || 'Matched look',
    referenceLongEdge,
    targetLuminance,
    targetRangeSrgb,
    targetColorBalance,
    temperatureOffsetPermille,
    tintOffsetPermille,
    targetSaturation,
    vibranceDeltaPermille,
    saturationDeltaPermille,
    toneCurve,
    grainPermille,
    vignettePermille,
    extraOperations: Object.freeze([...extraMap.values()]),
  });
}

/**
 * Fits a derived reference look to a specific target photograph using its own measured luminance,
 * colour balance, contrast range, highlight ceilings, and subject bounds.
 */
export function fitReferenceLookToTarget(
  profile: ReferenceLookProfile,
  targetStats: PhotoStatistics,
  options?: {
    readonly targetSample?: {
      readonly width: number;
      readonly height: number;
      readonly rgba: Uint8Array | Uint8ClampedArray;
    } | null;
  },
): readonly CreativeAssignmentOperationValueV1[] {
  const operations: CreativeAssignmentOperationValueV1[] = [];
  const pushValid = (candidate: CreativeAssignmentOperationValueV1) => {
    const parsed = parseCreativeAssignmentOperationValueV1(candidate);
    if (parsed) operations.push(parsed);
  };

  // 1. Fit exposure per photo toward reference luminance within highlight/shadow safety ceilings.
  let residualMidLiftPermille = 0;
  if (targetStats.medianLuminance > 0.005) {
    const rawMilliEv = clampInt(
      Math.log2(Math.max(0.03, profile.targetLuminance) / Math.max(0.015, targetStats.medianLuminance)) * 1000,
      -850,
      850,
    );
    const safeMilliEv = rawMilliEv > 0
      ? safePositiveExposureMilliEv(targetStats.safeHighlightByte, rawMilliEv)
      : safeNegativeExposureMilliEv(targetStats.safeShadowByte, rawMilliEv);
    if (Math.abs(safeMilliEv) >= 45) {
      pushValid({ kind: 'exposure', exposureMilliEv: safeMilliEv });
    }
    if (rawMilliEv - safeMilliEv >= 120) {
      residualMidLiftPermille = clampInt((rawMilliEv - safeMilliEv) * 0.22, 25, 160);
    }
  }

  // 2. Fit tone curve (transferring matte black/white endpoints + adapting contrast slope).
  const targetRangeSrgb = Math.max(
    0.1,
    linearToSrgbUnit(targetStats.highLuminance) - linearToSrgbUnit(targetStats.lowLuminance),
  );
  const rangeDelta = clampInt((profile.targetRangeSrgb - targetRangeSrgb) * 180, -90, 90);
  if (profile.toneCurve || Math.abs(rangeDelta) >= 35 || residualMidLiftPermille > 0) {
    const base = profile.toneCurve ?? {
      blackPermille: 0,
      toePermille: 0,
      midPermille: 0,
      shoulderPermille: 0,
      whitePermille: 0,
    };
    const toe = clampInt(base.toePermille - Math.round(rangeDelta * 0.5) + Math.round(residualMidLiftPermille * 0.65), -450, 450);
    const mid = clampInt(base.midPermille + residualMidLiftPermille, -350, 350);
    const shoulder = clampInt(base.shoulderPermille + Math.round(rangeDelta * 0.5) + Math.round(residualMidLiftPermille * 0.25), -450, 450);
    if (
      Math.abs(base.blackPermille) >= 15
      || Math.abs(toe) >= 15
      || Math.abs(mid) >= 15
      || Math.abs(shoulder) >= 15
      || Math.abs(base.whitePermille) >= 15
    ) {
      pushValid({
        kind: 'curves',
        blackPermille: clampInt(base.blackPermille, 0, 300),
        toePermille: toe,
        midPermille: mid,
        shoulderPermille: shoulder,
        whitePermille: clampInt(base.whitePermille, -300, 0),
      });
    }
  }

  // 3. Fit white balance (colour cast + reference neutral/midtone chromaticity).
  const sampleChroma = options?.targetSample
    ? measureSampleLookFeatures(
        options.targetSample.rgba,
        options.targetSample.width,
        options.targetSample.height,
      )?.midtoneChromaticity
    : null;
  const sourceRgb = sampleChroma
    ?? (targetStats.neutralCount >= 8 ? normalizeRgb(targetStats.neutralMean) : [1, 1, 1]);
  const [refR, refG, refB] = profile.targetColorBalance;
  const gainR = refR / Math.max(0.35, sourceRgb[0]);
  const gainG = refG / Math.max(0.35, sourceRgb[1]);
  const gainB = refB / Math.max(0.35, sourceRgb[2]);
  const normGains = normalizeRgb([gainR, gainG, gainB]);
  const measuredTempPermille = clampInt(((normGains[0] - normGains[2]) / 0.6) * 750, -550, 550);
  const measuredTintPermille = clampInt((((normGains[0] + normGains[2]) / 2 - normGains[1]) / 0.18) * 550, -180, 180);

  const wantedTemp = clampInt(measuredTempPermille + profile.temperatureOffsetPermille, -750, 750);
  const wantedTint = clampInt(measuredTintPermille + profile.tintOffsetPermille, -220, 220);
  const safeTint = safeTintPermille(targetStats, wantedTint);
  const safeTemp = safeTemperaturePermille(targetStats, wantedTemp, safeTint);
  if (Math.abs(safeTemp) >= 25 || Math.abs(safeTint) >= 20) {
    pushValid({ kind: 'temperature', temperaturePermille: safeTemp, tintPermille: safeTint });
  }

  // 4. Fit saturation / vibrance per target toward the reference chroma.
  const satGapPermille = clampInt((profile.targetSaturation - targetStats.medianSaturation) * 650, -320, 320);
  const wantedVib = clampInt(profile.vibranceDeltaPermille + satGapPermille, -600, 600);
  const safeVib = wantedVib > 0
    ? Math.min(wantedVib, targetStats.safeVibrancePermille ?? wantedVib)
    : wantedVib;
  const safeSat = clampInt(profile.saturationDeltaPermille, -600, 600);
  if (Math.abs(safeVib) >= 35 || Math.abs(safeSat) >= 25) {
    pushValid({ kind: 'vibrance', vibrancePermille: safeVib, saturationPermille: safeSat });
  }

  // 5. Transfer additional look operations (`split-tone`, `sepia`, `glow`, `clarity`, etc.).
  for (const extra of profile.extraOperations) {
    pushValid(extra);
  }

  // 6. Transfer vignette (placed around the target's subject when known) and grain if present.
  if (Math.abs(profile.vignettePermille) >= 40) {
    const placement = targetStats.subjectBounds ? subjectVignettePlacement(targetStats.subjectBounds) : null;
    pushValid({
      kind: 'vignette',
      vignettePermille: clampInt(profile.vignettePermille, -1000, 1000),
      ...(placement ?? {}),
    });
  }
  if (profile.grainPermille >= 25) {
    pushValid({
      kind: 'film-grain',
      grainPermille: clampInt(profile.grainPermille, 0, 1000),
    });
  }

  return Object.freeze(operations);
}
