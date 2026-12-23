import { compileRoleProgramToLayerProgram } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram, type RoleProgramPolicies } from '@/lib/automation/generalImage/roleProgramTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, ReframeSpec, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import type { MarkOptions } from '../studioAssets/pixels/contract';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import { alignApprovedBaseline, measureProductContactY, validBaselineFraction, type BaselineEvidence } from '@/lib/automation/generalImage/methodLocalFraming';
import { planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { hasAspectVariants, type ApprovedCropAnchor } from '@/lib/automation/generalImage/framing';
import { planAnchoredProductFrame, type AnchoredFramePlan, type CropScaleInterval } from '@/lib/automation/generalImage/framingRaster';
import { brandMarkAnchorBox } from '@/lib/automation/generalImage/logoPlacement';
import { MARKETPLACE_PROFILES } from '@/lib/marketplace/profiles';
import { resampleAxisWeights } from '@/lib/marketplace/resample';
import type { Rect, Size } from '@/lib/marketplace/types';
import { markPlacement } from '../studioAssets/pixels/mark';
import { AssetHold } from '../studioAssets/pixels/contract';
import type { PresentationSpec, RelativeMarkPolicy } from './spec';

type Frame = Extract<ReframeSpec, { kind: 'frame' }>;
type NamedOutput = PresentationSpec['sizes'][number];
export interface RelativeMarkVariant extends NamedOutput {
  readonly requestedWidthPx: number;
  readonly insetPx: number;
  readonly minimumApplied: boolean;
  readonly placement: Rect | null;
}
export type PresentationMarkBinding = {
  readonly sha256: string;
} & (
  | { readonly relative?: never; readonly options: MarkOptions; readonly outputs: readonly NamedOutput[] }
  | { readonly relative: RelativeMarkPolicy; readonly options: Omit<MarkOptions, 'inset'>;
      readonly artwork: Size; readonly outputs: readonly RelativeMarkVariant[] }
);

export function bindPresentationMark(
  mark: NonNullable<PresentationSpec['mark']>, sha256: string, artwork: Size, sizes: readonly NamedOutput[],
): PresentationMarkBinding {
  const { anchor, opacity } = mark;
  if (mark.mode !== 'relative') return { sha256, options: { anchor, inset: mark.inset, opacity }, outputs: sizes };
  const { mode, widthFraction, insetFraction, minHeightPx } = mark;
  const outputs = sizes.map(output => {
    const edge = Math.min(output.width, output.height);
    const requestedWidthPx = Math.max(1, Math.round(edge * widthFraction));
    const requestedHeight = Math.max(1, Math.round(requestedWidthPx * artwork.height / artwork.width));
    const minimumApplied = requestedHeight < minHeightPx;
    const width = minimumApplied ? Math.ceil(minHeightPx * artwork.width / artwork.height) : requestedWidthPx;
    const placement = brandMarkAnchorBox(output, artwork, {
      kind: 'canvas-anchor', corner: anchor, size: width / edge, insetX: insetFraction, insetY: insetFraction,
    });
    return { ...output, requestedWidthPx, insetPx: Math.round(edge * insetFraction), minimumApplied, placement };
  });
  return { sha256, options: { anchor, opacity }, relative: { mode, widthFraction, insetFraction, minHeightPx }, artwork, outputs };
}

export function relativeMarkVariant(binding: PresentationMarkBinding | null | undefined, name: string): RelativeMarkVariant | undefined {
  return binding?.relative ? binding.outputs.find(output => output.name === name) : undefined;
}
export interface PresentationFrameContinuation {
  readonly program: LayerProgram;
  readonly mark: PresentationMarkBinding | null;
  readonly cropAnchor?: PresentationCropDecision;
}

export type PresentationCropDecision = { readonly reference: string } & (
  | { readonly mode: 'linked'; readonly transform: LayoutTransform; readonly sharedScale: CropScaleInterval }
  | { readonly mode: 'independent'; readonly reason: Extract<AnchoredFramePlan, { reason: string }>['reason'] | 'subject-unverified' | 'source-resized' }
);

export const PRESENTATION_MARK_CLEARANCE_PX = 4;

function padMarkBox(output: Size, { x, y, width, height }: Rect, pad: number): Rect {
  const left = Math.max(0, x - pad), top = Math.max(0, y - pad);
  return { x: left, y: top, width: Math.min(output.width, x + width + pad) - left,
    height: Math.min(output.height, y + height + pad) - top };
}

export function relativeMarkClearance(output: RelativeMarkVariant, pad = PRESENTATION_MARK_CLEARANCE_PX): Rect | null {
  return output.placement ? padMarkBox(output, output.placement, pad) : null;
}

export function presentationMarkPlacement(output: NamedOutput, mark: PresentationMarkBinding, markSize: Size | null): Rect | null {
  if (mark.relative) return relativeMarkVariant(mark, output.name)?.placement ?? null;
  if (!markSize) return null;
  try {
    return markPlacement(output, markSize, mark.options);
  } catch (error) {
    if (error instanceof AssetHold) return null;
    throw error;
  }
}

export function presentationMarkClearance(
  output: NamedOutput, mark: PresentationMarkBinding, markSize: Size | null, pad = PRESENTATION_MARK_CLEARANCE_PX,
): Rect | null {
  if (mark.relative) {
    const variant = relativeMarkVariant(mark, output.name);
    return variant ? relativeMarkClearance(variant, pad) : null;
  }
  const placement = presentationMarkPlacement(output, mark, markSize);
  return placement && padMarkBox(output, placement, pad);
}

export function planPresentationCropVariants(input: {
  readonly source: Size;
  readonly sourceResized?: boolean;
  readonly sizes: readonly (Size & { readonly name: string })[];
  readonly subject: Rect | null;
  readonly margin: number;
  readonly anchor?: ApprovedCropAnchor;
  readonly mark: PresentationMarkBinding | null;
  readonly markSize: Size | null;
}): ReadonlyMap<string, PresentationCropDecision> {
  const { source, sizes, subject, margin, anchor, mark, markSize } = input;
  const decisions = new Map<string, PresentationCropDecision>();
  if (!anchor || !hasAspectVariants(sizes)) return decisions;
  const reference = sizes.find(size => size.name === anchor.reference);
  if (!reference) throw new Error('Approved crop reference is missing from the presentation sizes.');
  const linked: { name: string; transform: LayoutTransform }[] = [];
  const sharedScale = { min: 0, max: Number.MAX_VALUE };
  for (const output of sizes) {
    const markBox = mark ? presentationMarkClearance(output, mark, markSize) : null;
    let plan: AnchoredFramePlan | { reason: 'subject-unverified' | 'source-resized' };
    if (input.sourceResized) plan = { reason: 'source-resized' };
    else if (!subject) plan = { reason: 'subject-unverified' };
    else if (mark && !markBox) plan = { reason: 'mark-clearance' };
    else plan = planAnchoredProductFrame({
      source, output: { width: output.width, height: output.height }, subject, anchor, reference, margin,
      maxEnlargement: MARKETPLACE_PROFILES.shopify.subject.enlargementWarn, markBox,
    });
    if ('reason' in plan) {
      decisions.set(output.name, { mode: 'independent', reference: anchor.reference, reason: plan.reason });
      continue;
    }
    sharedScale.min = Math.max(sharedScale.min, plan.interval.min);
    sharedScale.max = Math.min(sharedScale.max, plan.interval.max);
    linked.push({ name: output.name, transform: plan.transform });
  }
  // Each accepted interval contains the approved scale, so their intersection retains it unchanged.
  for (const { name, transform } of linked) decisions.set(name, { mode: 'linked', reference: anchor.reference, transform, sharedScale });
  return decisions;
}

export function presentationMarkOverlapsSubject(alpha: Float32Array, output: Size, box: Rect): boolean {
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (alpha[y * output.width + x]! > 0) return true;
    }
  }
  return false;
}

export function packedMarkOverlapsSubject(
  master: Size & { readonly alpha: Float32Array }, transform: LayoutTransform, box: Rect,
): boolean {
  // Graphics Pack uses this same tent support. At its unit-or-smaller scale the
  // source intervals for adjacent output pixels have no gaps.
  const x = resampleAxisWeights(box.width, master.width, transform.scale, transform.translateX - box.x);
  const y = resampleAxisWeights(box.height, master.height, transform.scale, transform.translateY - box.y);
  for (let sy = y.lo; sy <= y.hi; sy++) {
    for (let sx = x.lo; sx <= x.hi; sx++) {
      if (master.alpha[sy * master.width + sx]! > 0) return true;
    }
  }
  return false;
}

export type MarkProductAt = (x: number, y: number) => boolean;

export function packedMarkProductAt(
  master: Size & { readonly alpha: Float32Array }, transform: LayoutTransform, box: Rect,
): MarkProductAt {
  const x = resampleAxisWeights(box.width, master.width, transform.scale, transform.translateX - box.x);
  const y = resampleAxisWeights(box.height, master.height, transform.scale, transform.translateY - box.y);
  return (px, py) => {
    const dx = px - box.x, dy = py - box.y;
    const left = x.start[dx]!, right = left + x.count[dx]!;
    const top = y.start[dy]!, bottom = top + y.count[dy]!;
    // Match the rectangle check's conservative definition of coverage: any
    // positive tent contributor owns the pixel, even if its colour rounds away.
    for (let sy = top; sy < bottom; sy++) {
      for (let sx = left; sx < right; sx++) {
        if (master.alpha[sy * master.width + sx]! > 0) return true;
      }
    }
    return false;
  };
}

export async function runPresentationFrame<T>(input: {
  readonly source: Raster;
  readonly sourceSha256: string;
  readonly subject: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly background: Rgb;
  readonly shadow: NonNullable<RoleProgramPolicies['shadow']>;
  readonly toneSync: NonNullable<RoleProgramPolicies['toneSync']>;
  readonly mark?: PresentationMarkBinding | null;
  readonly cropAnchor?: PresentationCropDecision;
  readonly baseline?: { readonly fraction: number; readonly admitted: boolean; readonly clipped: boolean; readonly markBox?: Rect | null };
  /** Where the caller puts a product that casts a long shadow; an approved crop or a ground line wins over it. */
  readonly placement?: LayoutTransform;
  readonly render: (source: Raster, frame: Frame, policies: RoleProgramPolicies, transform?: LayoutTransform) => Promise<{ raster: Raster; evidence: T }> | { raster: Raster; evidence: T };
}): Promise<{ raster: Raster; evidence: T; continuation: PresentationFrameContinuation; baseline?: BaselineEvidence }> {
  const size = { width: input.source.width, height: input.source.height };
  if (input.subject.length !== size.width * size.height) throw new Error('Presentation subject dimensions do not match the source.');
  const baseline = input.baseline;
  if (baseline && !validBaselineFraction(baseline.fraction)) throw new Error('Invalid presentation baseline.');
  const linkedCrop = input.cropAnchor?.mode === 'linked' ? input.cropAnchor : undefined;
  // A photo-specific approval owns its linked placement. An independent variant can still use the group baseline.
  let placement: ReturnType<typeof alignApprovedBaseline> | undefined;
  if (baseline && !linkedCrop) {
    const box = wholeProductBounds(input.subject, size);
    if (!box) throw new Error('Presentation subject is empty.');
    const canvas = { width: input.width, height: input.height };
    const centred = planLayout(box, size, { exportCanvas: canvas,
      fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * input.margin } });
    const clipped = baseline.clipped || box.x === 0 || box.y === 0 || box.x + box.width === size.width || box.y + box.height === size.height;
    const contactY = baseline.admitted && !clipped ? measureProductContactY(input.subject, size, box) : null;
    placement = alignApprovedBaseline(centred, baseline.fraction, contactY, input.margin, baseline.markBox, clipped);
  }
  const atlas: PartAtlas = {
    workingSize: size,
    nativeSize: size,
    listParts: () => input.mark ? ['subject', 'brand-mark-slot'] : ['subject'],
    listPicks: () => [],
    isReliable: () => true,
    getMask(ref, _grid, roi?: PixelRect) {
      if (!('part' in ref) || ref.part !== 'subject') return null;
      if (!roi) return input.subject;
      const crop = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * size.width + roi.x;
        crop.set(input.subject.subarray(start, start + roi.width), y * roi.width);
      }
      return crop;
    },
  };
  const template: RoleProgram = {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: 'presentation-frame',
    name: 'Presentation frame',
    description: 'Frame the product for the presentation.',
    execution: 'device-local',
    parameters: [],
    pre: [],
    reframe: {
      kind: 'frame', width: input.width, height: input.height,
      square: input.width === input.height, margin: input.margin, marginPixels: null,
      subject: { role: 'subject' }, padding: input.background,
    },
    post: input.mark ? [{
      id: 'mark', kind: 'patch', intent: 'Place the supplied mark.',
      where: { role: 'brand-mark-slot' },
      source: { asset: `mark:${input.mark.sha256}`, fit: 'native', opacity: input.mark.options.opacity },
      detail: 'none',
    }] : [],
    policies: { personProtection: 'fail-closed', browserFallback: 'degrade', shadow: input.shadow, toneSync: input.toneSync },
  };
  const compiled = compileRoleProgramToLayerProgram(template, { sourceSha256: input.sourceSha256, atlas, tier: 'browser-only' });
  if (compiled.missingRequiredRoles.length) throw new Error('Presentation subject could not be bound.');
  const captured: { evidence?: T } = {};
  const result = await executeLayerProgram({
    program: { ...compiled.program, post: [] },
    atlas,
    cache: createLayerRenderCache(),
    target: 'native-keep',
    workingSource: input.source,
    resolveMatte,
    runSource,
    executeReframe: async (source, frame) => {
      if (frame.kind !== 'frame') throw new Error('Expected a presentation frame.');
      const rendered = await input.render(source, frame, template.policies, linkedCrop?.transform ?? placement?.transform ?? input.placement);
      captured.evidence = rendered.evidence;
      return { raster: rendered.raster, frame: null };
    },
  });
  if (result.aborted || captured.evidence === undefined) throw new Error('Presentation framing did not produce evidence.');
  return { raster: result.raster, evidence: captured.evidence, continuation: {
    program: compiled.program, mark: input.mark ?? null, ...(input.cropAnchor ? { cropAnchor: input.cropAnchor } : {}),
  }, ...(placement ? { baseline: placement.evidence } : {}) };
}
