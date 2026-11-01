import { isDeepStrictEqual } from 'node:util';
import { createGeneralImageMethodReferenceWitness, digestGeneralImageMethodReferenceWitness, verifyGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import type { GeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitnessTypes';
import type { GeneralImageMethodRegionPreparationRequest } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

export interface PreparedMethodReference {
  readonly asset: GeneralImageAsset;
  readonly witness: GeneralImageMethodReferenceWitness;
  readonly witnessDigest: string;
}

/** Reference content is checked against the exact task registry before any source segmentation. */
export async function prepareMethodReference(
  request: GeneralImageMethodRegionPreparationRequest,
  assets: readonly GeneralImageAsset[],
  resolveReference: ((request: GeneralImageMethodRegionPreparationRequest) => Promise<GeneralImageAsset | null>) | undefined,
  current: () => boolean,
): Promise<PreparedMethodReference | null> {
  if (request.method.definition.schema !== 'general-image-method-v4' || !request.referencePreparation || !current()) return null;
  const binding = request.invocation.referenceBindings[0];
  if (request.invocation.referenceBindings.length !== 1 || !binding || request.method.definition.referenceSlots.length !== 1 || request.method.definition.referenceSlots[0]?.name !== binding.name) return null;
  const candidate = request.referencePreparation.kind === 'task-reference'
    ? request.referencePreparation.reference
    : await resolveReference?.(request) ?? null;
  if (!candidate || !current() || candidate.role !== 'reference' || candidate.id !== binding.assetId || assets.filter(asset => asset.role === 'reference').length !== 1 || !assets.some(asset => isDeepStrictEqual(asset, candidate))) return null;
  const asset = structuredClone(candidate);
  const witness = await createGeneralImageMethodReferenceWitness(binding.name, asset);
  if (!witness || !current()) return null;
  const witnessDigest = await digestGeneralImageMethodReferenceWitness(witness);
  return current() && assets.some(value => isDeepStrictEqual(value, asset)) ? { asset, witness, witnessDigest } : null;
}

/** Hashing may yield; the caller rechecks task and issued-receipt identity before consumption. */
export async function matchesPreparedMethodReference(
  witness: GeneralImageMethodReferenceWitness,
  witnessDigest: string,
  assetId: string,
  assets: readonly GeneralImageAsset[],
): Promise<boolean> {
  const references = assets.filter(asset => asset.role === 'reference');
  const asset = references.length === 1 && references[0]?.id === assetId ? references[0] : null;
  return !!asset && await digestGeneralImageMethodReferenceWitness(witness) === witnessDigest && await verifyGeneralImageMethodReferenceWitness(witness, asset);
}
