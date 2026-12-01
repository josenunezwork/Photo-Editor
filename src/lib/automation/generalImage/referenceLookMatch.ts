import { defaultCurveMap } from '@/engine/ops/registry';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { labelComponents } from '@/lib/marketplace/morphology';
import { chooseMarketplaceCutout, estimateStudioSweepField, studioGlassContour, studioSweepCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { luma, meanOne, measureToneBackdrop, type ToneAnchor, type ToneRgb } from '@/lib/marketplace/toneAnchorEvidence';
import { extractToneAnchors, planAnchorToneMatch, type ToneAnchorEvidence } from '@/lib/marketplace/toneAnchors';
import { buildToneChannelLuts, planBackdropToneCorrection } from '@/lib/marketplace/toneMatch';
import type { CurveControlPoint } from '@/model/AdjustmentNode';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import type { AdjustmentNodeValue, Raster } from './layerProgramTypes';
import { separateFramingCastShadow } from './localFrameSubject';
import { localMethodWorkingSource } from './methodLocalSubject';
import { inwardFeatherWeights } from './pixelLock';

const CHANNELS = ['red', 'green', 'blue'] as const;
const CODES = Array.from({ length: 33 }, (_, i) => Math.round(i * 255 / 32));
const rgb = (channel: (index: 0 | 1 | 2) => number): ToneRgb => [channel(0), channel(1), channel(2)];

interface ReferenceLookMeasurement {
  readonly grid: Raster;
  readonly evidence: ToneAnchorEvidence;
  readonly subject: Uint8Array;
  readonly backdrop: Uint8Array | null;
  readonly backdropWrite: Uint8Array | null;
  readonly backdropRgb: ToneRgb | null;
  readonly backdropWhiteBalance: boolean;
  readonly transmitsBackdrop: boolean;
}

export interface ReferenceLookAdjustment {
  readonly name: string;
  readonly node: AdjustmentNodeValue;
  readonly mask: Uint8Array;
  readonly size: Pick<Raster, 'width' | 'height'>;
}

function anchorRgb(anchor: ToneAnchor): ToneRgb {
  return rgb(c => anchor.neutralRgb[c] * anchor.luminance / luma(anchor.neutralRgb));
}

function distance(source: ToneRgb, reference: ToneRgb): number {
  return deltaE2000Lab(srgb8ToLab(...rgb(c => encodeLinear(source[c]))), srgb8ToLab(...rgb(c => encodeLinear(reference[c]))));
}

function backdropMask(grid: Raster, subject: Uint8Array, clean: Uint8Array): Uint8Array {
  const { components, labels } = labelComponents(clean, grid.width, grid.height, 4);
  const exterior = new Set(components.filter(part => part.touchesFrame).map(part => part.id));
  return subject.map((coverage, i) => !coverage && exterior.has(labels[i]!) && grid.data[i * 4 + 3] === 255 ? 255 : 0);
}

export function measureReferenceLook(source: Raster): ReferenceLookMeasurement | null {
  const grid = localMethodWorkingSource({ width: source.width, height: source.height, rgba: source.data }, 600);
  const hasAlpha = grid.data.some((value, index) => index % 4 === 3 && value < 255);
  const cutout = hasAlpha ? null : chooseMarketplaceCutout(grid, null);
  const sweep = hasAlpha ? null : cutout?.sweep ?? estimateStudioSweepField(grid);
  const studio = sweep && (cutout?.sweep && cutout.seedAlpha
    ? { alpha: cutout.alpha, unfeathered: cutout.seedAlpha, sweep } : studioSweepCutout(grid, sweep));
  const glass = studio && studioGlassContour(grid, studio);
  const subject = hasAlpha ? Uint8Array.from({ length: grid.width * grid.height }, (_, i) => grid.data[i * 4 + 3]!) : glass?.alpha ?? cutout?.alpha;
  if (!subject && !sweep) return null;
  const cast = subject && sweep && !glass ? separateFramingCastShadow(grid, subject, sweep, sweep.borderRgb)?.castShadow : undefined;
  const subjectOrEmpty = subject
    ? cast ? subject.map((coverage, index) => cast[index] ? 0 : coverage) : subject
    : new Uint8Array(grid.width * grid.height);
  const border = sweep ? null : cutoutBorderStatistics(grid);
  const clean = sweep?.cleanSweep ?? (border && Uint8Array.from(subjectOrEmpty, (coverage, i) => Number(!coverage
    && border.mean.every((level, channel) => Math.abs(level - grid.data[i * 4 + channel]!) <= 12))));
  const backdrop = clean && backdropMask(grid, subjectOrEmpty, clean);
  const evidence = extractToneAnchors({
    width: grid.width, height: grid.height, rgba: grid.data, subjectAlpha: subject ? subjectOrEmpty : null,
    ...(backdrop ? { backdrop: { uniformFraction: 1, cleanSweep: backdrop } } : {}),
  });
  const paper = backdrop && measureToneBackdrop(grid.data, backdrop, grid.width, grid.height);
  if (evidence.frameKind !== 'product'
    && (!paper?.appearance || !backdrop || backdrop.reduce((count, coverage) => count + Number(coverage > 0), 0) >= subjectOrEmpty.length * 0.98)) return null;
  const appearance = paper?.appearance;
  // Near-white clipped channels still show the backdrop brightness. They cannot measure its illuminant.
  const backdropRgb = appearance ? paper.anchor ? appearance : rgb(() => luma(appearance)) : null;
  const exterior = sweep && (cast ? sweep.sweepShadow.map((value, i) => value || cast[i] ? 1 : 0) : sweep.sweepShadow);
  const write = exterior ? backdropMask(grid, subjectOrEmpty, exterior) : backdrop;
  // Measure on clean paper. Apply through the connected shadow so its boundary does
  // not become a hard step between corrected and original backdrop.
  const backdropWrite = write && Uint8Array.from(inwardFeatherWeights(write, grid.width, grid.height),
    coverage => Math.round(coverage * 255));
  return { grid, evidence, subject: subjectOrEmpty, backdrop, backdropWrite, backdropRgb,
    backdropWhiteBalance: Boolean(paper?.anchor), transmitsBackdrop: Boolean(glass) };
}

function curves(map: (channel: 0 | 1 | 2, code: number) => number, anchor: ToneRgb): AdjustmentNodeValue {
  const curves = defaultCurveMap();
  for (const [index, channel] of CHANNELS.entries()) {
    const c = index as 0 | 1 | 2;
    const codes = [...new Set([...CODES, encodeLinear(anchor[c])])].sort((a, b) => a - b);
    curves[channel] = codes.map((code): CurveControlPoint => ({ x: code / 255, y: map(c, code) / 255 }));
  }
  return { type: 'curves', params: { space: 'perceptual', curves } };
}

function excludeDetachedMarks(sample: ReferenceLookMeasurement, mask: Uint8Array): Uint8Array {
  const { grid, evidence } = sample;
  for (const [left, top, right, bottom] of evidence.excludedRegions ?? []) {
    for (let y = Math.floor(top * grid.height); y < Math.ceil(bottom * grid.height); y++) {
      mask.fill(0, y * grid.width + Math.floor(left * grid.width), y * grid.width + Math.ceil(right * grid.width));
    }
  }
  return mask;
}

function subjectToneFromAnchor(source: ReferenceLookMeasurement, reference: ReferenceLookMeasurement,
  basis: ToneAnchor, target: ToneAnchor): ReferenceLookAdjustment | null {
  const first = { ...source.evidence, anchors: [basis], id: 'source', productGroup: null };
  const second = { ...reference.evidence, anchors: [target], id: 'reference', productGroup: null };
  const correction = planAnchorToneMatch([first, second], second.id).adjustments.get(first.id)!;
  const comparableExposure = basis.canExp && target.canExp;
  // A rejected exposure vote from two nominally comparable anchors is evidence
  // that their materials or reflections differ. Their tint is unreliable too.
  if (correction.identity || (comparableExposure && correction.expSources.length === 0)) return null;
  const luts = buildToneChannelLuts(correction);
  const anchor = anchorRgb(basis);
  const toCode = (channel: 0 | 1 | 2, code: number) => luts[channel][code]!;
  const after = rgb(c => SRGB8_TO_LINEAR[toCode(c, encodeLinear(anchor[c]))]!);
  const targetRgb = anchorRgb(target);
  // Specular highlights can vote for colour only because their brightness varies with the view.
  const perceptualPoint = (point: ToneRgb) => comparableExposure ? point : rgb(c => point[c] * 0.45 / luma(point));
  const error = (point: ToneRgb) => distance(perceptualPoint(point), perceptualPoint(targetRgb));
  if (error(after) >= error(anchor)) return null;
  return { name: COPY.referenceProductTone, node: curves(toCode, anchor),
    mask: excludeDetachedMarks(source, source.subject.slice()), size: source.grid };
}

function subjectTone(source: ReferenceLookMeasurement, reference: ReferenceLookMeasurement): ReferenceLookAdjustment | null {
  for (const kind of ['compact-hardware', 'hardware', 'backdrop', 'glint'] as const) {
    const basis = source.evidence.anchors.find(anchor => anchor.kind === kind);
    const target = reference.evidence.anchors.find(anchor => anchor.kind === kind);
    if (!basis || !target) continue;
    const correction = subjectToneFromAnchor(source, reference, basis, target);
    if (correction) return correction;
  }
  return null;
}

function backdropTone(source: ReferenceLookMeasurement, reference: ReferenceLookMeasurement): ReferenceLookAdjustment | null {
  const { backdropWrite: backdrop, backdropRgb: from } = source;
  const to = reference.backdropRgb;
  if (!backdrop || !from || !to) return null;
  const correction = planBackdropToneCorrection(from, {
    targetLuminance: luma(to), targetNeutralPoint: meanOne(to), referenceCount: 1,
  }, { matchWhiteBalance: source.backdropWhiteBalance });
  if (!correction || correction.identity) return null;
  const gain = rgb(c => correction.wbGains[c] * 2 ** correction.exposureEv);
  const toCode = (channel: 0 | 1 | 2, code: number) => encodeLinear(SRGB8_TO_LINEAR[code]! * gain[channel]);
  const after = rgb(c => SRGB8_TO_LINEAR[toCode(c, encodeLinear(from[c]))]!);
  if (distance(after, to) >= distance(from, to)) return null;
  return { name: COPY.referenceBackdropTone, node: curves(toCode, from), mask: backdrop, size: source.grid };
}

export function planReferenceLookMatch(source: Raster, reference: Raster): readonly ReferenceLookAdjustment[] {
  const from = measureReferenceLook(source), to = measureReferenceLook(reference);
  if (!from || !to) return [];
  const backdrop = backdropTone(from, to);
  if (from.transmitsBackdrop) {
    // The paper visible through clear glass must get the same curve as the paper
    // beside it. A second treatment would draw the matte into the glass.
    return backdrop ? [{ ...backdrop, name: COPY.referenceStudioLighting,
      mask: excludeDetachedMarks(from, new Uint8Array(from.subject.length).fill(255)) }] : [];
  }
  return [subjectTone(from, to), backdrop].filter(tone => tone !== null);
}
