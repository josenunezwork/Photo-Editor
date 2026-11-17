export { GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA as generalImageStoredRecipeMethodArtifactSchema } from '@/lib/automation/generalImage/methodRecipeSchema';
import { isRecord } from '@/lib/guards';

/** Provider output stays a closed data grammar; execution admission lives in the shared contract. */
export function generalImageMethodSchemas(composition: Record<string, unknown>, requirementIds: Record<string, unknown>, imageServicesAllowed: boolean, methodRegionPreparationAllowed = false, methodPreparedReferenceAllowed = false, methodSupportSetAllowed = false): readonly Record<string, unknown>[] {
  const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
  const id = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' };
  const digest = { type: 'string', pattern: '^[a-f0-9]{64}$' };
  const scalar = { anyOf: [{ type: 'number' }, { type: 'boolean' }, { type: 'string', maxLength: 500 }] };
  const parameter = { anyOf: [
    object({ name: id, type: { type: 'string', enum: ['number'] }, min: { type: 'number' }, max: { type: 'number' }, default: { type: 'number' } }),
    object({ name: id, type: { type: 'string', enum: ['boolean'] }, default: { type: 'boolean' } }),
    object({ name: id, type: { type: 'string', enum: ['text'] }, maxLength: { type: 'integer', minimum: 1, maximum: 500 }, default: { type: 'string', maxLength: 500 } }),
  ] };
  const methodComposition = { ...composition, anyOf: (composition.anyOf as Array<{ properties: Record<string, unknown> }>).map(plan => ({ ...plan, properties: { ...plan.properties, regionId: { type: 'string', enum: ['method-region'] } } })) };
  const colorBalance = (plan: { properties: Record<string, unknown> }) => {
    const adjustment = plan.properties.adjustment;
    return isRecord(adjustment) && Array.isArray(adjustment.enum) && adjustment.enum.length === 1 && adjustment.enum[0] === 'color-balance';
  };
  const colorBalancePlans = methodComposition.anyOf.filter(colorBalance);
  const otherPlans = methodComposition.anyOf.filter(plan => !colorBalance(plan));
  const artifact = { anyOf: [
    object({ kind: { type: 'string', enum: ['python'] }, program: { type: 'string', minLength: 1, maxLength: 32768 } }),
    object({ kind: { type: 'string', enum: ['composition'] }, plan: { ...methodComposition, anyOf: otherPlans }, bindings: { type: 'array', maxItems: 8, items: object({ field: { type: 'string', enum: ['brightness', 'contrast', 'stdDevX', 'stdDevY', 'overlap', 'text', 'color', 'fontSize', 'x', 'y', 'scale', 'rotation', 'name'] }, parameter: id }) } }),
    ...(colorBalancePlans.length ? [object({ kind: { type: 'string', enum: ['composition'] }, plan: { ...methodComposition, anyOf: colorBalancePlans }, bindings: { type: 'array', maxItems: 1, items: object({ field: { type: 'string', enum: ['name'] }, parameter: id }) } })] : []),
  ] };
  const common = { name: { type: 'string', maxLength: 80 }, purpose: { type: 'string', maxLength: 500 }, appliesWhen: { type: 'string', maxLength: 500 }, excludes: { type: 'string', maxLength: 500 }, guidance: { type: 'string', maxLength: 1200 }, parameters: { type: 'array', maxItems: 8, items: parameter } };
  const referenceSlots = { type: 'array', maxItems: 4, items: object({ name: id, required: { type: 'boolean' } }) };
  const imageArtifact = object({ kind: { type: 'string', enum: ['image-service'] }, target: { type: 'string', enum: ['task-allowed-area', 'region-required'] }, promptParts: { type: 'array', minItems: 1, maxItems: 32, items: { anyOf: [object({ kind: { type: 'string', enum: ['literal'] }, text: { type: 'string', maxLength: 4000 } }), object({ kind: { type: 'string', enum: ['parameter'] }, name: id })] } } });
  const preparation = object({ kind: { type: 'string', enum: ['sam-text'] },
    model: object({ modelId: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,100}$' }, checkpointSha256: digest, executionRevision: { type: 'string', pattern: '^[A-Za-z0-9._-]{1,100}$' } }),
    queryParts: { type: 'array', minItems: 1, maxItems: 32, items: { anyOf: [object({ kind: { type: 'string', enum: ['literal'] }, text: { type: 'string', maxLength: 120 } }), object({ kind: { type: 'string', enum: ['parameter'] }, name: id })] } },
    matches: { type: 'string', enum: ['exactly-one', 'all-complete'] }, target: { type: 'string', enum: ['inside', 'outside'] } });
  const preparedArtifact = { anyOf: [artifact.anyOf[0], ...(imageServicesAllowed ? [{ ...imageArtifact, properties: { ...imageArtifact.properties, target: { type: 'string', enum: ['region-required'] } } }] : [])] };
  const supportSetPreparation = object({ kind: { type: 'string', enum: ['sam-support-set'] }, model: preparation.properties.model,
    groups: { type: 'array', minItems: 1, maxItems: 3, items: object({ name: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$' },
      queryParts: preparation.properties.queryParts, matches: preparation.properties.matches }) }, target: preparation.properties.target });
  const definition = { anyOf: [object({ schema: { type: 'string', enum: ['general-image-method-v1'] }, ...common, referenceSlots, artifact }), ...(imageServicesAllowed ? [object({ schema: { type: 'string', enum: ['general-image-method-v2'] }, ...common, referenceSlots: { ...referenceSlots, maxItems: 0 }, artifact: imageArtifact })] : []), ...(methodRegionPreparationAllowed ? [object({ schema: { type: 'string', enum: ['general-image-method-v3'] }, ...common, referenceSlots: { ...referenceSlots, maxItems: 0 }, artifact: preparedArtifact, regionPreparation: preparation })] : []), ...(methodPreparedReferenceAllowed ? [object({ schema: { type: 'string', enum: ['general-image-method-v4'] }, ...common, referenceSlots: { type: 'array', minItems: 1, maxItems: 1, items: object({ name: id, required: { type: 'boolean', enum: [true] } }) }, artifact: artifact.anyOf[0], regionPreparation: preparation })] : []), ...(methodSupportSetAllowed ? [object({ schema: { type: 'string', enum: ['general-image-method-v5'] }, ...common, referenceSlots: { ...referenceSlots, maxItems: 0 }, artifact: preparedArtifact, regionPreparation: supportSetPreparation })] : [])] };
  const invocation = object({ parameters: { type: 'array', maxItems: 8, items: object({ name: id, value: scalar }) }, referenceBindings: { type: 'array', maxItems: 4, items: object({ name: id, assetId: id }) }, targetRegionId: { type: ['string', 'null'], pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' } });
  return [
    object({ kind: { type: 'string', enum: ['method-create'] }, definition, invocation, parentDigest: { type: ['string', 'null'], pattern: '^[a-f0-9]{64}$' }, requirementIds }),
    object({ kind: { type: 'string', enum: ['method-use'] }, methodId: id, contentDigest: digest, invocation, requirementIds }),
    object({ kind: { type: 'string', enum: ['method-load'] }, methodId: id, contentDigest: digest }),
    object({ kind: { type: 'string', enum: ['method-retire'] }, methodId: id, contentDigest: digest, reason: { type: 'string', minLength: 1, maxLength: 500 } }),
    object({ kind: { type: 'string', enum: ['method-request'] }, purpose: { type: 'string', minLength: 1, maxLength: 500 }, repairMethodId: { type: ['string', 'null'], pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' } }),
  ];
}
