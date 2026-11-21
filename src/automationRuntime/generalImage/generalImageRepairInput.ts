import { parseGeneralImageLocalRepairActivation } from '@/lib/automation/generalImage/localRepairInputProtocol';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE, type GeneralImageLocalRepairInput } from '@/lib/automation/generalImage/localRepairInputTypes';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { parseGeneralImageRepairActivation, parseGeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, type GeneralImageRepairReviewReceipt, type GeneralImageRepairServiceInput } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageLocalRepairScope, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { readGeneralImageRetainedNativeFootprint, type GeneralImageRetainedNativeFootprint } from './generalImageNativeAdjustmentFootprint';
import { GENERAL_IMAGE_FINDING_SCOPE_LIMITS, GENERAL_IMAGE_LOCAL_REPAIR_FINDING_SCOPE_MAX_AREA_FRACTION, deriveGeneralImageFindingScopedMask, expandCompositeGroundingFindingBoxes, expandRepeatedPartFindingBoxes, generalImageMaskCoverageRatio, generalImageOpenFindingBoxes, generalImageVerifiedCleanBoxes, resolveGeneralImageFindingScope, type GeneralImageFindingScope } from '@/lib/automation/generalImage/findingScopedFootprint';
import type { GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { generalImageWorkingPixelDigest, generalImageWorkingScope, type GeneralImageWorkingContext } from './generalImageWorkingScope';
import { readGeneralImageRepairFootprint } from './generalImageRepairFootprint';
import { preservesGeneralImageWorkingInput } from './generalImageWorkingScope';

export interface GeneralImageRepairOrigin {
  readonly pixels: GeneralImagePixels; readonly output: GeneralImageWorkingOutputProof;
  readonly footprint?: GeneralImageRetainedNativeFootprint;
  /** The first finding-scoped base in this output's repair chain; absent outside such a chain. */
  readonly repairBase?: GeneralImageRetainedNativeFootprint;
}
export interface GeneralImageRepairSelection {
  readonly input: GeneralImageRepairServiceInput;
  /** The effective edit mask: the narrowed mask for a finding-scoped repair (all-zero when no box is reachable). */
  readonly footprint: GeneralImageAsset | null;
  readonly heldFootprint: GeneralImageRetainedNativeFootprint; readonly output: GeneralImageWorkingOutputProof;
  readonly review: GeneralImageRepairReviewReceipt; readonly isCurrent: () => boolean;
  /** Present when open localized findings narrowed the footprint; `unreachable` boxes must be refused before dispatch. */
  readonly findingScope?: GeneralImageFindingScope;
}
// A narrowed footprint remembers the base it was derived from, so a chained repair derives from that base again.
const scopedBases = new WeakMap<GeneralImageRetainedNativeFootprint, GeneralImageRetainedNativeFootprint>();
export function generalImageRepairBase(held: GeneralImageRetainedNativeFootprint): GeneralImageRetainedNativeFootprint | undefined { return scopedBases.get(held); }

/** The narrowed mask is held as a derived region resource whose effective bytes equal the worker's recomputed mask. */
async function scopedHeldFootprint(mask: GeneralImagePixels, base: GeneralImageRetainedNativeFootprint, context: GeneralImageWorkingContext, output: GeneralImageWorkingOutputProof, scope: GeneralImageFindingScope): Promise<GeneralImageRetainedNativeFootprint | null> {
  const rgba = decodeGeneralImagePixels(mask); if (!rgba) return null;
  const alpha = new Uint8Array(mask.width * mask.height); let covered = 0;
  try {
    for (let index = 0; index < alpha.length; index += 1) { alpha[index] = rgba[index * 4 + 3]!; if (alpha[index]) covered += 1; }
    let binary = ''; for (let index = 0; index < alpha.length; index += 8192) binary += String.fromCharCode(...alpha.subarray(index, index + 8192));
    const maskSha256 = await generalImageWorkingPixelDigest(mask); if (!maskSha256) return null;
    const region: GeneralImageRegionResource = Object.freeze({ id: 'finding-scope', taskId: context.taskId, intentEpoch: context.intentEpoch, sourceAssetId: 'source', sourceSha256: output.sourceSha256, maskSha256, width: mask.width, height: mask.height, version: 1, bounds: scope.bounds ?? { x: 0, y: 0, width: 0, height: 0 }, coverage: covered / alpha.length, parentIds: Object.freeze([]), overlayPreviewId: null, provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null, alpha8Base64: btoa(binary) });
    const held: GeneralImageRetainedNativeFootprint = Object.freeze({ kind: 'region-resource', region, permission: context.mask, isCurrent: base.isCurrent });
    scopedBases.set(held, base); return held;
  } finally { rgba.fill(0); alpha.fill(0); }
}
export interface GeneralImageLocalRepairSelection extends Omit<GeneralImageRepairSelection, 'input'> {
  readonly input: GeneralImageLocalRepairInput;
  readonly preserveProposal: boolean;
}
export function generalImageRepairReviewFor(request: GeneralImageModelRequest, result: GeneralImageModelTurnResult, origin: GeneralImageRepairOrigin): GeneralImageRepairReviewReceipt | null {
  const review = parseGeneralImageRepairReviewReceipt(result.workingRepairReview); const proposal = result.proposal;
  if (!review || request.role !== 'critic' || !request.shareEvidence || request.repairReviewVersion !== GENERAL_IMAGE_REPAIR_INPUT_SCHEMA || !request.workingReview || result.workingAcceptedReview || proposal.kind !== 'critique' || proposal.verdict !== 'revise') return null;
  const { output } = origin; const receipt = result.receipt;
  if (request.workingReview.outputId !== output.outputId || request.workingReview.scopeDigest !== output.scopeDigest || request.workingReview.candidate !== origin.pixels || request.taskId !== output.taskId || request.intentEpoch !== output.intentEpoch || request.taskId !== receipt.taskId || request.intentEpoch !== receipt.intentEpoch || receipt.policyId !== request.routingPolicyId || receipt.route !== request.routing.route || receipt.model !== review.model || review.routingPolicyId !== request.routingPolicyId || review.route !== receipt.route || review.taskId !== request.taskId || review.intentEpoch !== request.intentEpoch || review.outputId !== output.outputId || review.scopeDigest !== output.scopeDigest || review.candidatePixelDigest !== output.candidatePixelDigest || review.candidatePngDigest !== output.candidatePngDigest || review.effectiveMaskSha256 !== output.effectiveMaskSha256 || review.summary !== proposal.summary || JSON.stringify(review.issues) !== JSON.stringify(proposal.issues) || JSON.stringify(review.metRequirementIds) !== JSON.stringify(proposal.metRequirementIds ?? []) || JSON.stringify(review.unmetRequirementIds) !== JSON.stringify(proposal.unmetRequirementIds ?? [])) return null;
  return review;
}

/** Activation is bound to the exact retained parent, never to the incumbent or a later selected frame. */
interface RepairActivationOptions {
  readonly origin: GeneralImageRepairOrigin; readonly review: GeneralImageRepairReviewReceipt; readonly context: GeneralImageWorkingContext;
  readonly selectionRevision: number; readonly worker: GeneralImageWorkerPort; readonly signal: AbortSignal; readonly isCurrent: () => boolean; readonly now: () => number;
  /** The parent candidate's localized critic findings; open ones narrow an image-edit REPAIR footprint. */
  readonly findings?: readonly GeneralImageQualityFinding[];
  /** Task-segmented source regions; composite-grounding repairs use them to expand partial seam findings across the full subject base. */
  readonly regions?: readonly GeneralImageRegionResource[];
  /** Explicit repair-integration scope override; defaults to finding-boxes for localized near-misses. */
  readonly repairScope?: GeneralImageLocalRepairScope;
}
export function activateGeneralImageRepairSelection(input: RepairActivationOptions & { readonly localParent: GeneralImageLocalRepairInput['parent'] }): Promise<GeneralImageLocalRepairSelection | null>;
export function activateGeneralImageRepairSelection(input: RepairActivationOptions): Promise<GeneralImageRepairSelection | null>;
export async function activateGeneralImageRepairSelection(input: RepairActivationOptions & { readonly localParent?: GeneralImageLocalRepairInput['parent'] }): Promise<GeneralImageRepairSelection | GeneralImageLocalRepairSelection | null> {
  const { origin, context, review } = input;
  const current = () => !input.signal.aborted && input.isCurrent() && origin.footprint?.isCurrent() === true;
  if (!origin.footprint || !(input.localParent ? input.worker.activateLocalRepairInput : input.worker.activateRepairInput) || !context.serviceContextDigest || !current()) return null;
  const scope = await generalImageWorkingScope(context); if (!scope || !current()) return null;
  const scopeDigest = await digestGeneralImageWorkingScope(scope); if (!current() || scopeDigest !== origin.output.scopeDigest) return null;
  const footprint = await readGeneralImageRepairFootprint({ context, output: origin.output, held: origin.footprint, isCurrent: current });
  // A finding-scoped chain accumulates edits across narrowed masks; all of them lie in dilate(base, maxOutwardPx) within permission.
  const chainBase = origin.repairBase ? readGeneralImageRetainedNativeFootprint(origin.repairBase, context.mask) : undefined;
  if (origin.repairBase && chainBase === undefined) return null;
  const chainMask = origin.repairBase ? deriveGeneralImageFindingScopedMask({ base: origin.repairBase.kind === 'original-permission' ? null : chainBase!, permission: context.mask, citedBoxes: [{ x: 0, y: 0, width: context.source.width, height: context.source.height }], outwardPx: GENERAL_IMAGE_FINDING_SCOPE_LIMITS.maxOutwardPx, width: context.source.width, height: context.source.height }) : null;
  const chainSupport: GeneralImageAsset | null = chainMask ? Object.freeze({ id: 'finding-scope-chain', name: 'Finding-scoped repair chain', role: 'mask', ...chainMask }) : null;
  if (footprint === undefined || !current() || !preservesGeneralImageWorkingInput(context.source, context.source, origin.pixels, context.mask, origin.repairBase ? chainSupport ?? footprint : footprint)) return null;
  const request = { ...scope, version: GENERAL_IMAGE_PROTOCOL, purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, outputId: origin.output.outputId, reviseReviewId: review.reviseReviewId, reviewSequence: review.reviewSequence, selectionRevision: input.selectionRevision, scopeDigest, serviceContextDigest: context.serviceContextDigest, effectiveMaskSha256: origin.output.effectiveMaskSha256 };
  const activation = input.localParent
    ? parseGeneralImageLocalRepairActivation(await input.worker.activateLocalRepairInput!({ ...request, purpose: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE }, input.signal))
    : parseGeneralImageRepairActivation(await input.worker.activateRepairInput!(request, input.signal));
  if (!activation || !current()) return null;
  const activationScope = await digestGeneralImageWorkingScope(activation);
  if (!current() || activationScope !== scopeDigest || activation.taskId !== request.taskId || activation.intentEpoch !== request.intentEpoch || activation.outputId !== request.outputId || activation.reviseReviewId !== request.reviseReviewId || activation.reviewSequence !== request.reviewSequence || activation.selectionRevision !== request.selectionRevision || activation.scopeDigest !== scopeDigest || activation.effectiveMaskSha256 !== origin.output.effectiveMaskSha256 || activation.candidatePixelDigest !== origin.output.candidatePixelDigest || activation.candidatePngDigest !== origin.output.candidatePngDigest || activation.expiresAt <= input.now()) return null;
  if (origin.output.effectiveMaskSha256 !== origin.output.protectionMaskSha256 && footprint === null) return null;
  let payload: GeneralImageRepairServiceInput['footprint'] = origin.output.effectiveMaskSha256 === origin.output.protectionMaskSha256 ? Object.freeze({ kind: 'task-permission' }) : Object.freeze({ kind: 'retained-mask', pixels: Object.freeze({ width: footprint!.width, height: footprint!.height, rgbaBase64: footprint!.rgbaBase64 }) });
  let selected: Omit<GeneralImageRepairSelection, 'input'> = { footprint, heldFootprint: origin.footprint, output: origin.output, review, isCurrent: current };
  // Narrow REPAIR (both paid image-edit and local repair-integration) to open localized findings by default,
  // keeping verified-clean boxes excluded unless overlapped by an open defect box.
  const verifiedCleanBoxes = generalImageVerifiedCleanBoxes(input.findings, context.source.width, context.source.height);
  const openBoxes = input.localParent && input.repairScope === 'full-mask'
    ? []
    : generalImageOpenFindingBoxes(input.findings, context.source.width, context.source.height);
  const compositeExpanded = openBoxes.length > 0
    ? expandCompositeGroundingFindingBoxes({
        goal: context.goal,
        userDirections: context.userDirections,
        findings: input.findings,
        citedBoxes: openBoxes,
        regions: input.regions,
        width: context.source.width,
        height: context.source.height,
      })
    : openBoxes;
  const boxes = compositeExpanded.length > 0
    ? expandRepeatedPartFindingBoxes({
        source: context.source,
        citedBoxes: compositeExpanded,
        ...(verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes } : {}),
      })
    : compositeExpanded;
  if (boxes.length > 0) {
    const baseHeld = origin.repairBase ?? origin.footprint;
    const baseAsset = baseHeld === origin.footprint ? footprint : readGeneralImageRetainedNativeFootprint(baseHeld, context.mask);
    if (baseAsset === undefined || !current()) return null;
    const retained = baseHeld.kind !== 'original-permission' && baseAsset !== null;
    const resolved = resolveGeneralImageFindingScope({
      base: retained ? baseAsset : null,
      permission: context.mask,
      citedBoxes: boxes,
      ...(verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes } : {}),
      width: context.source.width,
      height: context.source.height,
    });
    if (resolved) {
      const { width, height } = context.source;
      const localAreaRatio = input.localParent
        ? generalImageMaskCoverageRatio(resolved.mask, retained ? baseAsset : context.mask, width, height)
        : 0;
      const applyNarrowedFootprint = !input.localParent
        || (resolved.mask !== null && localAreaRatio > 0 && localAreaRatio <= GENERAL_IMAGE_LOCAL_REPAIR_FINDING_SCOPE_MAX_AREA_FRACTION);
      if (applyNarrowedFootprint) {
        const mask = resolved.mask ?? encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4))!;
        const held = await scopedHeldFootprint(mask, baseHeld, context, origin.output, resolved.scope);
        if (!held || !current()) return null;
        payload = Object.freeze({
          kind: 'finding-scoped',
          base: retained ? Object.freeze({ kind: 'retained-mask', pixels: Object.freeze({ width: baseAsset!.width, height: baseAsset!.height, rgbaBase64: baseAsset!.rgbaBase64 }) }) : Object.freeze({ kind: 'task-permission' }),
          boxes: resolved.scope.citedBoxes,
          outwardPx: resolved.scope.outwardPx,
          ...(verifiedCleanBoxes.length > 0 ? { verifiedCleanBoxes } : {}),
        });
        selected = { ...selected, footprint: Object.freeze({ id: 'finding-scoped-footprint', name: 'Finding-scoped repair footprint', role: 'mask', ...mask }), heldFootprint: held, findingScope: resolved.scope };
      }
    }
  }
  const serviceInput: GeneralImageRepairServiceInput = Object.freeze({ purpose: GENERAL_IMAGE_REPAIR_INPUT_PURPOSE, activationId: activation.activationId, selectionRevision: input.selectionRevision, scopeDigest, pixels: origin.pixels, footprint: payload });
  return input.localParent ? Object.freeze({ ...selected, preserveProposal: selected.findingScope !== undefined || origin.repairBase !== undefined, input: Object.freeze({ ...serviceInput, purpose: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_PURPOSE, parent: input.localParent }) }) : Object.freeze({ ...selected, input: serviceInput });
}
