import { isVerifiedGeneralImageCohortSelection, type VerifiedGeneralImageCohortSelection } from './generalImageCohortSelection';
import { generalImageMethodPreparationOverlay, prepareGeneralImageMethodRegion, type VerifiedGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import type { GeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { sha256Text } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageMeasurement, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImagePreview } from '@/lib/automation/generalImage/types';
import type { GeneralImageCohortManifest, GeneralImageCohortManifestItem, GeneralImageCohortReceipt, GeneralImageCohortWorkerPort } from '@/lib/automation/generalImage/cohortTypes';
import { cohortChildAllowance, parseGeneralImageCohortManifest, digestGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements } from '@/lib/automation/generalImage/cohortProtocol';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodInvocation, renderGeneralImageMethodPrompt, verifyGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import { createGeneralImagePreview, createGeneralImagePreviewCrop, decodeGeneralImagePixels, measureGeneralImageCandidate } from '@/lib/automation/generalImage/pixels';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';

export const GENERAL_IMAGE_COHORT_MAX_EXPERT_CALLS = 2;

function reviewFinding(summary: string): string {
  const cleaned = summary.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 240).replace(/[\ud800-\udbff]$/, '').trimEnd() || 'The result did not receive complete visual acceptance.';
}

/** Reservations are made durably before dispatch and retained unless a trusted result proves no dispatch. */
export interface GeneralImageCohortCallBudget {
  reserve(kind: 'model' | 'image', micros: number): Promise<{ dispatched(): Promise<void>; releaseNotSent(): Promise<void> } | null>;
}
export type GeneralImageMethodItemResult = (
  | Readonly<{ status: 'ready'; taskId: string; pixels: GeneralImagePixels; candidateDigest: string; measurement: GeneralImageMeasurement; summary: string; reviewReceiptId: string }>
  | Readonly<{ status: 'needs-repair' | 'unresolved'; taskId: string; reason: string; providerBlocked?: boolean; settlementEligible?: boolean }>) & Readonly<{ preparation?: GeneralImageMethodRegionPreparationSummary; preparationOverlayPixels?: GeneralImagePixels }>;
export interface GeneralImageMethodItemInput {
  readonly manifest: GeneralImageCohortManifest;
  readonly manifestDigest: string;
  readonly receipt: GeneralImageCohortReceipt;
  readonly item: GeneralImageCohortManifestItem;
  readonly taskId: string;
  readonly source: GeneralImageAsset;
  readonly signal: AbortSignal;
  readonly budget: GeneralImageCohortCallBudget;
  readonly selection?: VerifiedGeneralImageCohortSelection;
  readonly preview?: typeof createGeneralImagePreview;
  readonly previewCrop?: typeof createGeneralImagePreviewCrop;
}

/** Executes one admitted method without a document binding or publication authority. */
export async function runGeneralImageMethodItem(worker: GeneralImageCohortWorkerPort, input: GeneralImageMethodItemInput): Promise<GeneralImageMethodItemResult> {
  const { manifest: manifestValue, manifestDigest, receipt: receiptValue, item: itemValue, taskId, source: sourceValue, signal, budget } = input;
  const manifest = parseGeneralImageCohortManifest(manifestValue);
  const source = Object.freeze({ ...sourceValue });
  const receipt = Object.freeze({ ...receiptValue });
  const item = manifest?.items.find(value => value.itemId === itemValue.itemId);
  let preparation: VerifiedGeneralImageMethodPreparation | undefined;
  let preparationOverlayPixels: GeneralImagePixels | undefined;
  const preparedResult = () => preparation ? { preparation: preparation.summary, preparationOverlayPixels } : {};
  const fail = (reason: string, providerBlocked = false, settlementEligible = false): GeneralImageMethodItemResult => ({ status: 'needs-repair', taskId, reason, ...preparedResult(), ...(providerBlocked ? { providerBlocked: true } : {}), ...(settlementEligible ? { settlementEligible: true } : {}) });
  const unresolved = (): GeneralImageMethodItemResult => ({ status: 'unresolved', taskId, ...preparedResult(), reason: 'The item could not be completed.' });
  const alive = () => !signal.aborted;
  try {
    if (!manifest || !item || JSON.stringify(item) !== JSON.stringify(itemValue)) return fail('The item does not match the admitted set.');
    const freeze = (value: unknown): void => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); } };
    freeze(manifest);
    const version = await verifyGeneralImageMethodVersion(manifest.method);
    const member = manifest.items.find(value => value.itemId === item.itemId);
    const [actualManifest, sourceDigest, invocationDigest, requirementsDigest] = await Promise.all([
      digestGeneralImageCohortManifest(manifest), digestGeneralImagePixels(source), digestGeneralImageMethodInvocation(item.invocation), digestGeneralImageCohortVisualRequirements(manifest.visualRequirements),
    ]);
    if (!alive()) return unresolved();
    if (!version || !member || JSON.stringify(member) !== JSON.stringify(item) || actualManifest !== manifestDigest || receipt.cohortId !== manifest.cohortId || receipt.manifestDigest !== manifestDigest || (source.role !== 'source' || source.id !== 'source') || source.width !== item.width || source.height !== item.height || sourceDigest !== item.sourcePixelDigest || invocationDigest !== item.invocationDigest || item.invocation.referenceBindings.length || item.invocation.targetRegionId !== undefined || version.definition.referenceSlots.length || !manifest.sharePreviews) return fail('The item does not match the admitted set.');
    const selected = input.selection;
    if (manifest.canarySelectionPolicy?.kind === 'representative' ? !isVerifiedGeneralImageCohortSelection(selected) || selected.result.status !== 'selected' || selected.result.receipt.cohortId !== receipt.cohortId || selected.result.receipt.admissionId !== receipt.admissionId || selected.result.receipt.manifestDigest !== manifestDigest : selected !== undefined) return fail('The set representative has not been selected.');
    const artifact = version.definition.artifact;
    if (artifact.kind === 'composition' || (artifact.kind === 'image-service' && artifact.target !== 'task-allowed-area' && !version.definition.regionPreparation)) return fail('This method needs unsupported inputs.');
    if (artifact.kind === 'image-service' && (!manifest.imageService || !manifest.shareImageService || !manifest.serviceContextDigest || await digestGeneralImageImageServiceContext(manifest.imageService) !== manifest.serviceContextDigest)) return fail('The image-service context changed.');
    if (!alive()) return unresolved();
    const grant = await worker.admitItem({ version: GENERAL_IMAGE_PROTOCOL, ...receipt, itemId: item.itemId, taskId, source }, signal);
    if (!alive()) return unresolved();
    if (grant.cohortId !== receipt.cohortId || grant.manifestDigest !== manifestDigest || grant.admissionId !== receipt.admissionId || grant.itemId !== item.itemId || grant.taskId !== taskId || grant.sourcePixelDigest !== sourceDigest || grant.methodContentDigest !== version.contentDigest || grant.invocationDigest !== invocationDigest || grant.visualRequirementsDigest !== requirementsDigest || JSON.stringify(grant.budgets) !== JSON.stringify(manifest.budgets)) return fail('The worker returned an invalid item grant.');
    if (version.definition.regionPreparation) {
      const status = await worker.status(signal);
      if (!alive()) return unresolved();
      const prepared = await prepareGeneralImageMethodRegion({ prepareMethodRegion: worker.prepareMethodRegion ? (request, prepareSignal) => worker.prepareMethodRegion!({ ...request, cohortBinding: { ...receipt, itemId: item.itemId } }, prepareSignal) : undefined }, { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, source, protectionMask: null, method: version, invocation: item.invocation, invocationDigest, cohortBinding: { ...receipt, itemId: item.itemId } }, status.methodRegionPreparation, signal, alive);
      if (!alive()) return unresolved();
      if (!prepared) return fail('The method target could not be prepared completely for this source.', false, true);
      preparation = prepared;
      preparationOverlayPixels = generalImageMethodPreparationOverlay(source, prepared.result.effectiveMask) ?? undefined;
      if (!preparationOverlayPixels) return fail('The prepared support could not be inspected.');
    }
    const resolvedInvocation = preparation?.result.invocation ?? item.invocation;
    const resolvedInvocationDigest = preparation?.result.receipt.resolvedInvocationDigest ?? invocationDigest;
    const effectiveMask = preparation?.result.effectiveMask ?? null;
    const execution = { definition: version.definition, contentDigest: version.contentDigest, invocation: resolvedInvocation, invocationDigest: resolvedInvocationDigest, ...(preparation ? { preparation: preparation.result.receipt } : {}), ...(manifest.serviceContextDigest ? { serviceContextDigest: manifest.serviceContextDigest } : {}) };
    let pixels: GeneralImagePixels;
    if (artifact.kind === 'python') {
      const result = await worker.experiment({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, program: artifact.program, assets: [source], ...(resolvedInvocation.targetRegionId ? { targetRegionId: resolvedInvocation.targetRegionId } : {}), method: execution }, signal);
      if (!alive()) return unresolved();
      if (result.kind !== 'candidate') return fail('The method did not produce an image.');
      pixels = result.pixels;
    } else {
      const prompt = renderGeneralImageMethodPrompt(version.definition, resolvedInvocation);
      if (!prompt || !manifest.imageService || !manifest.serviceContextDigest) return fail('The method prompt could not be prepared.');
      const reservation = await budget.reserve('image', manifest.imageService.maxCostMicrosPerCall);
      if (!reservation || !alive()) return unresolved();
      await reservation.dispatched();
      if (!alive()) return unresolved();
      let result;
      try { result = await worker.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, prompt, source, mask: null, ...(resolvedInvocation.targetRegionId ? { targetRegionId: resolvedInvocation.targetRegionId } : {}), maxCostMicros: manifest.imageService.maxCostMicrosPerCall, imageService: manifest.imageService, method: execution }, signal); }
      catch (error) {
        if (error instanceof GeneralImageImageServiceError && error.dispatch === 'notSent') await reservation.releaseNotSent();
        if (!alive()) return unresolved();
        return fail('The image service could not complete this item.', error instanceof GeneralImageImageServiceError && ['billing', 'auth', 'model-unavailable'].includes(error.kind), error instanceof GeneralImageImageServiceError && error.dispatch !== 'unknown' && error.kind !== 'unknown' && error.kind !== 'invalid');
      }
      if (!alive()) return unresolved();
      if (!result.method || result.method.contentDigest !== version.contentDigest || result.method.invocationDigest !== resolvedInvocationDigest || result.method.serviceContextDigest !== manifest.serviceContextDigest || !Number.isSafeInteger(result.chargedMicros) || result.chargedMicros < 0 || result.chargedMicros > manifest.imageService.maxCostMicrosPerCall) return fail('The image service returned an invalid receipt.');
      pixels = result.pixels;
    }
    const sourceBytes = decodeGeneralImagePixels(source), candidateBytes = decodeGeneralImagePixels(pixels);
    if (!sourceBytes || !candidateBytes || pixels.width !== source.width || pixels.height !== source.height || candidateBytes.length !== sourceBytes.length) return fail('The result has invalid pixels.');
    if (artifact.kind === 'image-service' || preparation) for (let i = 3; i < sourceBytes.length; i += 4) if (sourceBytes[i] !== candidateBytes[i]) return fail('The image service changed source transparency.');
    let visibleChange = false;
    for (let i = 0; i < sourceBytes.length; i += 4) {
      if (sourceBytes[i + 3] !== candidateBytes[i + 3] || (sourceBytes[i + 3] !== 0 && (sourceBytes[i] !== candidateBytes[i] || sourceBytes[i + 1] !== candidateBytes[i + 1] || sourceBytes[i + 2] !== candidateBytes[i + 2]))) { visibleChange = true; break; }
    }
    const measurement = measureGeneralImageCandidate(source, pixels, effectiveMask);
    if (!measurement || !visibleChange || measurement.changedPixels === 0 || (measurement.maxOutsideMaskDelta !== null && measurement.maxOutsideMaskDelta !== 0)) return fail('The result did not pass local image checks.');
    const candidateDigest = await digestGeneralImagePixels(pixels);
    const makePreview = input.preview ?? createGeneralImagePreview;
    const makeCrop = input.previewCrop ?? createGeneralImagePreviewCrop;
    const previews = await Promise.all([makePreview(source, source.id, 'source'), makePreview(pixels, 'candidate', 'candidate')]);
    if (!alive()) return unresolved();
    const canary = (manifest.canarySelectionPolicy?.kind === 'representative' ? selected!.chosenItemId : manifest.items[0]?.itemId) === item.itemId;
    let expert = canary, expertInspected = false, inspections = 0, expertCalls = 0, criticCalls = 0;
    let crops: readonly GeneralImagePreview[] = [];
    for (let turn = 0; turn < GENERAL_IMAGE_LIMITS.maxInspections + 2; turn += 1) {
      if (expert ? expertCalls >= GENERAL_IMAGE_COHORT_MAX_EXPERT_CALLS : criticCalls >= GENERAL_IMAGE_LIMITS.maxInspections + 1) return fail('The critic could not complete its review.');
      if (expert) expertCalls += 1; else criticCalls += 1;
      const route = expert ? 'expert-critic' : 'critic';
      const ceiling = manifest.routingPolicy[route].maxCostMicrosPerCall;
      const supportReference = preparation && crops.some(crop => crop.role === 'region') ? (() => { const { alpha8Base64: _alpha, ...reference } = preparation.result.region; return { ...reference, overlayPreviewId: reference.id }; })() : null;
      const request: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, role: 'critic', routingPolicyId: manifest.routingPolicy.policyId, routing: expert ? { route, reason: canary ? 'cohort-canary' : 'uncertain-review' } : { route, reason: 'critic' }, maxModelCostMicros: cohortChildAllowance(manifest.budgets.modelMicros), planAllowed: false, goal: manifest.goal, assets: [{ id: source.id, name: source.name, role: source.role, width: source.width, height: source.height }], journal: [], previews: [...previews, ...crops], feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: expert && expertInspected ? 0 : GENERAL_IMAGE_LIMITS.maxInspections - inspections, observations: [], userDirections: [], remainingExperiments: 0, imageServicesAllowed: false, maxImageCostMicros: cohortChildAllowance(manifest.budgets.imageMicros), requirements: manifest.visualRequirements, step: 1, browserMeasurement: measurement, ...(supportReference ? { regions: [supportReference] } : {}), cohortBinding: { cohortId: manifest.cohortId, itemId: item.itemId, candidatePixelDigest: candidateDigest } };
      const reservation = await budget.reserve('model', ceiling);
      if (!reservation || !alive()) return unresolved();
      await reservation.dispatched();
      if (!alive()) return unresolved();
      const turnResult = await worker.propose(request, signal);
      if (!alive()) return unresolved();
      const modelReceipt = parseGeneralImageModelReceipt(turnResult.receipt);
      if (!modelReceipt || modelReceipt.taskId !== taskId || modelReceipt.intentEpoch !== 0 || modelReceipt.policyId !== manifest.routingPolicy.policyId || modelReceipt.route !== route || modelReceipt.model !== manifest.routingPolicy[route].model || modelReceipt.reservedMicros > ceiling || (modelReceipt.usage === null && modelReceipt.reservedMicros !== ceiling) || (modelReceipt.usage && (modelReceipt.usage.inputTokens > manifest.routingPolicy.maxInputTokens || modelReceipt.usage.outputTokens > manifest.routingPolicy.maxOutputTokens))) return fail('The critic returned an invalid receipt.');
      const proposal = turnResult.proposal;
      if (proposal.kind === 'inspect') {
        if ((expert && expertInspected) || inspections >= GENERAL_IMAGE_LIMITS.maxInspections || !proposal.views.length || proposal.views.length > GENERAL_IMAGE_LIMITS.maxInspectionViews) return fail('The critic could not complete its inspection.');
        inspections += 1;
        if (expert) expertInspected = true;
        crops = await Promise.all(proposal.views.map(({ assetId, rect }) => {
          if (!alive() || !Number.isInteger(rect.x) || !Number.isInteger(rect.y) || !Number.isInteger(rect.width) || !Number.isInteger(rect.height) || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.width > 512 || rect.height > 512 || rect.x + rect.width > source.width || rect.y + rect.height > source.height) throw new Error('Invalid inspection crop.');
          if (assetId === source.id) return makeCrop(source, source.id, 'source', rect);
          if (assetId === 'candidate') return makeCrop(pixels, 'candidate', 'candidate', rect);
          if (preparation && preparationOverlayPixels && assetId === preparation.result.region.id) return makeCrop(preparationOverlayPixels, assetId, 'region', rect);
          throw new Error('Invalid inspection target.');
        }));
        if (!alive()) return unresolved();
        continue;
      }
      if (proposal.kind !== 'critique') return fail('The critic returned an invalid review.');
      if (proposal.verdict === 'uncertain' && proposal.uncertainReason === 'ambiguous-result' && !expert) { expert = true; crops = []; continue; }
      const ids = manifest.visualRequirements.map(requirement => requirement.id);
      const met = proposal.metRequirementIds ?? [], unmet = proposal.unmetRequirementIds ?? [];
      if ([...met, ...unmet].some(id => !ids.includes(id)) || new Set([...met, ...unmet]).size !== met.length + unmet.length) return fail('The critic returned an invalid review.');
      if (proposal.verdict === 'revise' || proposal.verdict === 'reject' || proposal.verdict === 'uncertain') return fail(reviewFinding(proposal.summary), false, true);
      if (proposal.verdict !== 'accept' || unmet.length || ids.some(id => !met.includes(id))) return fail('The result did not receive complete visual acceptance.', false, true);
      const reviewReceiptId = await sha256Text(JSON.stringify({ receipt: modelReceipt, sourceDigest, candidateDigest, requirementsDigest, ...(preparation ? { preparation: preparation.summary } : {}), review: proposal }), { domain: 'general-image-cohort-review-receipt-v1' });
      if (!alive()) return unresolved();
      return { status: 'ready', taskId, ...preparedResult(), pixels, candidateDigest, measurement, summary: proposal.summary, reviewReceiptId };
    }
    return fail('The critic could not complete its review.');
  } catch { return unresolved(); }
}
