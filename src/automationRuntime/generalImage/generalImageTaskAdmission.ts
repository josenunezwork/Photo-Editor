import { GENERAL_IMAGE_LIMITS, type GeneralImageApprovedReference, type GeneralImageAsset, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { boundGeneralImageReferenceAsset, GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS } from '@/lib/automation/generalImage/approvedReferences';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { copyGeneralImagePreviewMemo, isValidGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { copyGeneralImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { parseGeneralImageOriginalReferenceAdmission } from '@/lib/automation/generalImage/originalReferenceProtocol';
import { GENERAL_IMAGE_CURRENT_ASSET_ID } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_ASSET_ID } from '@/lib/automation/generalImage/repairInputTypes';
import { verifyProjectMethodEvidence } from '@/lib/automation/generalImage/methodLibrary';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { GENERAL_IMAGE_METHOD_SCHEMA_V6 } from '@/lib/automation/generalImage/methodTypes';
import { GeneralImageMethods } from './generalImageMethods';
import { ordinaryGeneralImageSelectedReferenceCapability, ordinaryGeneralImageSelectedSupportSetCapability } from './generalImagePreparedReference';

const PREVIOUS_CANDIDATE_ID = 'previous-candidate';
const CONTINUATION_PARENT_ID = 'continuation-parent';

const reservedAssetIds = new Set([PREVIOUS_CANDIDATE_ID, GENERAL_IMAGE_CURRENT_ASSET_ID, GENERAL_IMAGE_REPAIR_ASSET_ID, CONTINUATION_PARENT_ID]);
export const isReservedTaskAssetId = (id: string): boolean => reservedAssetIds.has(id);

export function isValidAsset(asset: GeneralImageAsset): boolean {
  return (
    Number.isSafeInteger(asset.width)
    && Number.isSafeInteger(asset.height)
    && asset.width > 0
    && asset.height > 0
    && asset.width * asset.height <= GENERAL_IMAGE_LIMITS.maxPixels
    && isValidGeneralImagePixels(asset)
  );
}

export function sourceAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const sources = assets.filter(asset => asset.role === 'source');
  return sources.length === 1 ? sources[0]! : null;
}

export function maskAsset(assets: readonly GeneralImageAsset[]): GeneralImageAsset | null {
  const masks = assets.filter(asset => asset.role === 'mask');
  return masks.length === 0 ? null : masks.length === 1 ? masks[0]! : null;
}

export function detachAsset(asset: GeneralImageAsset): GeneralImageAsset {
  const detached = Object.freeze({ ...asset });
  copyGeneralImagePreviewMemo(asset, detached);
  copyGeneralImageInspectionCapture(asset, detached);
  return detached;
}

export function validateGeneralImageTaskInput(nextInput: GeneralImageTaskInput):
  { error: string } | { source: GeneralImageAsset; originalReferenceConsent: ReturnType<typeof parseGeneralImageOriginalReferenceAdmission> } {
  const source = sourceAsset(nextInput.assets);
  const mask = maskAsset(nextInput.assets);
  const maskCount = nextInput.assets.filter(asset => asset.role === 'mask').length;
  const totalPixels = nextInput.assets.reduce((total, asset) => total + asset.width * asset.height, 0);
  const ids = new Set(nextInput.assets.map(asset => asset.id));
  if (
    nextInput.goal.trim().length === 0
    || nextInput.goal.length > GENERAL_IMAGE_LIMITS.maxGoalCharacters
    || source === null
    || maskCount > 1
    || [...ids].some(isReservedTaskAssetId)
    || ids.size !== nextInput.assets.length
    || nextInput.assets.length > GENERAL_IMAGE_LIMITS.maxAssets - 1
    || totalPixels + (source?.width ?? 0) * (source?.height ?? 0) > GENERAL_IMAGE_LIMITS.maxTotalPixels
    || nextInput.assets.some(asset => !isValidAsset(asset))
    || (mask !== null && (mask.width !== source.width || mask.height !== source.height))
    || nextInput.binding === null
    || !Number.isSafeInteger(nextInput.maxImageCostMicros)
    || nextInput.maxImageCostMicros < 0
    || nextInput.maxImageCostMicros > 100_000_000
    || !Number.isSafeInteger(nextInput.maxModelCostMicros)
    || nextInput.maxModelCostMicros < 0
    || nextInput.maxModelCostMicros > 100_000_000
  ) {
    return { error: 'The submitted task has invalid assets, source binding, or limits.' };
  }
  if (nextInput.approvedImageReferences !== undefined) {
    const rawApproved = nextInput.approvedImageReferences;
    const seenApproved = new Set<string>();
    const validApproved =
      Array.isArray(rawApproved)
      && rawApproved.length <= GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxCount
      && rawApproved.every(entry => {
        if (
          !entry
          || entry.disclosed !== true
          || typeof entry.assetId !== 'string'
          || typeof entry.purpose !== 'string'
          || !entry.purpose.trim()
          || entry.purpose.length > GENERAL_IMAGE_APPROVED_REFERENCE_LIMITS.maxPurposeCharacters
          || seenApproved.has(entry.assetId)
        ) {
          return false;
        }
        seenApproved.add(entry.assetId);
        return nextInput.assets.some(asset => asset.id === entry.assetId && asset.role === 'reference');
      });
    if (!validApproved) {
      return { error: 'The submitted reference photo disclosure is invalid.' };
    }
  }
  const originalReferenceConsent = parseGeneralImageOriginalReferenceAdmission(nextInput.originalReferenceSharing);
  return { source, originalReferenceConsent };
}

export async function loadGeneralImageTaskMethods(
  nextInput: GeneralImageTaskInput,
  worker: GeneralImageWorkerPort,
  makeTaskId: () => string,
  geometry: boolean,
  signal: AbortSignal,
  current: () => boolean,
): Promise<{ error: string } | { methods: GeneralImageMethods } | null> {
  const selectedReferenceCapability =
    geometry
      ? undefined
      : await ordinaryGeneralImageSelectedReferenceCapability(worker, nextInput.selectedMethods ?? [], signal);
  if (!current()) return null;
  const selectedSupportSetCapability =
    geometry || nextInput.assets.some(asset => asset.role === 'reference')
      ? undefined
      : await ordinaryGeneralImageSelectedSupportSetCapability(worker, nextInput.selectedMethods ?? [], signal);
  if (!current()) return null;
  const methods = new GeneralImageMethods(makeTaskId, selectedReferenceCapability, selectedSupportSetCapability);
  const allSelectedMethods = nextInput.selectedMethods ?? [];
  const v6SelectedMethods = allSelectedMethods.filter(
    method => method?.definition?.schema === GENERAL_IMAGE_METHOD_SCHEMA_V6,
  );
  const nonV6SelectedMethods = allSelectedMethods.filter(
    method => method?.definition?.schema !== GENERAL_IMAGE_METHOD_SCHEMA_V6,
  );
  let v6SelectedValid = true;
  for (const method of v6SelectedMethods) {
    const parsedV6 = parseStoredGeneralImageMethodVersion(method);
    if (!parsedV6 || (await digestGeneralImageMethodDefinition(parsedV6.definition)) !== parsedV6.contentDigest) {
      v6SelectedValid = false;
      break;
    }
  }
  const nonV6Digests = new Set(nonV6SelectedMethods.map(m => `${m.methodId}:${m.contentDigest}`));
  const nonV6Evidence = (nextInput.selectedMethodEvidence ?? []).filter(ev =>
    nonV6Digests.has(`${ev.methodId}:${ev.contentDigest}`),
  );
  const nonV6Learning = (nextInput.selectedMethodLearning ?? []).filter(entry =>
    nonV6Digests.has(`${entry.methodId}:${entry.contentDigest}`),
  );
  if (
    !v6SelectedValid
    || !verifyProjectMethodEvidence(nextInput.selectedMethodEvidence ?? [])
    || !(await methods.addSelected(nonV6SelectedMethods, nonV6Evidence, nonV6Learning))
  ) {
    return { error: 'A selected project method is invalid.' };
  }
  if (!current()) return null;
  return { methods };
}

export async function prepareGeneralImageApprovedTaskReferences(
  nextInput: GeneralImageTaskInput,
  current: () => boolean,
): Promise<{ error: string } | { references: readonly (GeneralImageApprovedReference & { readonly pixelSha256: string })[] } | null> {
  const preparedApprovedRefs: (GeneralImageApprovedReference & { readonly pixelSha256: string })[] = [];
  for (const entry of nextInput.approvedImageReferences ?? []) {
    const refAsset = nextInput.assets.find(asset => asset.id === entry.assetId && asset.role === 'reference');
    const bounded = refAsset ? boundGeneralImageReferenceAsset(refAsset) : null;
    if (!bounded) {
      return { error: 'A reference photo could not be bounded for the image service.' };
    }
    const pixelSha256 = await digestGeneralImagePixels(bounded);
    if (!current()) return null;
    preparedApprovedRefs.push(
      Object.freeze({
        asset: detachAsset(bounded),
        purpose: entry.purpose.trim(),
        disclosed: true as const,
        pixelSha256,
      }),
    );
  }
  return { references: Object.freeze(preparedApprovedRefs) };
}
