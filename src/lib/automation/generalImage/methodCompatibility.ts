import { matchesGeneralImageMethodRegionPreparationCapability, parseGeneralImageMethodRegionPreparationCapability, matchesGeneralImageMethodPreparedReferenceCapability, parseGeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationProtocol';
import { matchesGeneralImageMethodSupportSetCapability, parseGeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationProtocol';
import type { GeneralImageMethodRetrievalContext } from './methodRetrieval';
import type { GeneralImageMethodVersion } from './methodTypes';

export type GeneralImageMethodCompatibilityState = 'available' | 'unknown' | 'unavailable';
export type GeneralImageMethodCompatibilityReason = 'references-not-required' | 'references-present' | 'references-missing' | 'references-unknown'
  | 'region-not-required' | 'region-present' | 'region-missing' | 'region-unknown'
  | 'preparation-unknown' | 'preparation-invalid' | 'preparation-not-ready' | 'preparation-model-missing' | 'preparation-checkpoint-mismatch' | 'preparation-revision-mismatch' | 'preparation-ready';
export interface GeneralImageMethodCompatibilityCheck {
  readonly state: GeneralImageMethodCompatibilityState;
  readonly reason: GeneralImageMethodCompatibilityReason;
}
const check = (state: GeneralImageMethodCompatibilityState, reason: GeneralImageMethodCompatibilityReason): GeneralImageMethodCompatibilityCheck => ({ state, reason });

/** Structural diagnostics are the automatic retrieval gate; unknown inputs never exclude a method. */
export function inspectGeneralImageMethodCompatibility(method: GeneralImageMethodVersion, context?: GeneralImageMethodRetrievalContext): Readonly<{
  state: GeneralImageMethodCompatibilityState;
  checks: readonly GeneralImageMethodCompatibilityCheck[];
  artifact: GeneralImageMethodVersion['definition']['artifact']['kind'];
}> {
  const definition = method.definition;
  const references = !definition.referenceSlots.some(slot => slot.required) ? check('available', 'references-not-required')
    : context?.referenceCount === 0 ? check('unavailable', 'references-missing')
      : context?.referenceCount !== undefined && Number.isSafeInteger(context.referenceCount) && context.referenceCount > 0 ? check('available', 'references-present')
        : check('unknown', 'references-unknown');
  let target: GeneralImageMethodCompatibilityCheck;
  if (definition.regionPreparation) {
    const preparedReference = definition.schema === 'general-image-method-v4';
    const supportSet = definition.schema === 'general-image-method-v5';
    const advertised = supportSet ? context?.methodSupportSet : preparedReference ? context?.methodPreparedReference : context?.methodRegionPreparation;
    const capability = supportSet ? parseGeneralImageMethodSupportSetCapability(advertised) : preparedReference ? parseGeneralImageMethodPreparedReferenceCapability(advertised) : parseGeneralImageMethodRegionPreparationCapability(advertised);
    const model = definition.regionPreparation.model;
    const entry = capability?.models.find(item => item.modelId === model.modelId);
    target = advertised === undefined ? check(preparedReference || supportSet ? 'unavailable' : 'unknown', 'preparation-unknown')
      : (supportSet ? matchesGeneralImageMethodSupportSetCapability(definition, advertised) : preparedReference ? matchesGeneralImageMethodPreparedReferenceCapability(definition, advertised) : matchesGeneralImageMethodRegionPreparationCapability(definition, advertised)) ? check('available', 'preparation-ready')
        : !capability ? check('unavailable', 'preparation-invalid')
          : !capability.ready ? check('unavailable', 'preparation-not-ready')
            : !entry ? check('unavailable', 'preparation-model-missing')
              : entry.checkpointSha256 !== model.checkpointSha256 ? check('unavailable', 'preparation-checkpoint-mismatch')
                : check('unavailable', 'preparation-revision-mismatch');
  } else {
    const needsRegion = definition.artifact.kind === 'composition' || (definition.artifact.kind === 'image-service' && definition.artifact.target === 'region-required');
    target = !needsRegion ? check('available', 'region-not-required')
      : context?.supportsRegions === false ? check('unavailable', 'region-missing')
        : context?.supportsRegions === true ? check('available', 'region-present') : check('unknown', 'region-unknown');
  }
  const checks = [references, target];
  return { state: checks.some(item => item.state === 'unavailable') ? 'unavailable' : checks.some(item => item.state === 'unknown') ? 'unknown' : 'available', checks, artifact: definition.artifact.kind };
}
