import type { GeneralImageQualityEvidenceCapability } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { acquireGeneralImageActiveItemSlot } from './generalImageActiveItemSlots';
import { GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS, runGeneralImageFiniteMethod, type GeneralImageFiniteCallBudget, type GeneralImageFiniteMethodResult } from './generalImageFiniteMethod';
import { isVerifiedGeneralImageCohortSelection, type VerifiedGeneralImageCohortSelection } from './generalImageCohortSelection';
import { prepareGeneralImageMethodRegion } from './generalImageMethodPreparation';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset } from '@/lib/automation/generalImage/types';
import type { GeneralImageCohortManifest, GeneralImageCohortManifestItem, GeneralImageCohortReceipt, GeneralImageCohortWorkerPort } from '@/lib/automation/generalImage/cohortTypes';
import { parseGeneralImageCohortManifest, digestGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements } from '@/lib/automation/generalImage/cohortProtocol';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodInvocation, verifyGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { createGeneralImagePreview, createGeneralImagePreviewCrop } from '@/lib/automation/generalImage/pixels';

export const GENERAL_IMAGE_COHORT_MAX_EXPERT_CALLS = GENERAL_IMAGE_FINITE_MAX_EXPERT_CALLS;
export type GeneralImageCohortCallBudget = GeneralImageFiniteCallBudget;
export type GeneralImageMethodItemResult = GeneralImageFiniteMethodResult;
export interface GeneralImageMethodItemInput {
  readonly qualityEvidenceCapability?: GeneralImageQualityEvidenceCapability;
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
  const fail = (reason: string, providerBlocked = false, settlementEligible = false): GeneralImageMethodItemResult => ({ status: 'needs-repair', taskId, reason, ...(providerBlocked ? { providerBlocked: true } : {}), ...(settlementEligible ? { settlementEligible: true } : {}) });
  const unresolved = (): GeneralImageMethodItemResult => ({ status: 'unresolved', taskId, reason: 'The item could not be completed.' });
  const alive = () => !signal.aborted;
  let qualityEvidenceCapability = input.qualityEvidenceCapability;
  let release: (() => void) | null = null;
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
    release = await acquireGeneralImageActiveItemSlot(signal);
    if (!release || !alive()) return unresolved();
    const grant = await worker.admitItem({ version: GENERAL_IMAGE_PROTOCOL, ...receipt, itemId: item.itemId, taskId, source }, signal);
    if (!alive()) return unresolved();
    if (grant.cohortId !== receipt.cohortId || grant.manifestDigest !== manifestDigest || grant.admissionId !== receipt.admissionId || grant.itemId !== item.itemId || grant.taskId !== taskId || grant.sourcePixelDigest !== sourceDigest || grant.methodContentDigest !== version.contentDigest || grant.invocationDigest !== invocationDigest || grant.visualRequirementsDigest !== requirementsDigest || JSON.stringify(grant.budgets) !== JSON.stringify(manifest.budgets)) return fail('The worker returned an invalid item grant.');
    return await runGeneralImageFiniteMethod({
      experiment: (request, requestSignal) => worker.experiment(request, requestSignal),
      imageEdit: (request, requestSignal) => worker.imageEdit(request, requestSignal),
      propose: async (request, requestSignal, candidatePixelDigest) => {
        return worker.propose({ ...request, cohortBinding: { cohortId: manifest.cohortId, itemId: item.itemId, candidatePixelDigest } }, requestSignal);
      },
    }, { get qualityEvidenceCapability() { return qualityEvidenceCapability; }, kind: 'cohort', task: manifest, invocation: item.invocation, invocationDigest, requirementsDigest, taskId, source, signal, budget,
      isCanary: (manifest.canarySelectionPolicy?.kind === 'representative' ? selected!.chosenItemId : manifest.items[0]?.itemId) === item.itemId,
      prepare: async () => {
        const status = await worker.status(signal); qualityEvidenceCapability = status.qualityEvidence;
        if (!alive()) return null;
        return prepareGeneralImageMethodRegion({ prepareMethodRegion: worker.prepareMethodRegion ? (request, prepareSignal) => worker.prepareMethodRegion!({ ...request, cohortBinding: { ...receipt, itemId: item.itemId } }, prepareSignal) : undefined }, { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 0, source, protectionMask: null, method: version, invocation: item.invocation, invocationDigest, cohortBinding: { ...receipt, itemId: item.itemId } }, status.methodRegionPreparation, signal, alive);
      }, ...(input.preview ? { preview: input.preview } : {}), ...(input.previewCrop ? { previewCrop: input.previewCrop } : {}) });
  } catch { return unresolved(); }
  finally { release?.(); }
}
