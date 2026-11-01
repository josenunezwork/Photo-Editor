/** Provider output stays a closed data grammar; execution admission lives in the shared contract. */
export function generalImageMethodSchemas(composition: Record<string, unknown>, requirementIds: Record<string, unknown>): readonly Record<string, unknown>[] {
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
  const artifact = { anyOf: [
    object({ kind: { type: 'string', enum: ['python'] }, program: { type: 'string', minLength: 1, maxLength: 32768 } }),
    object({ kind: { type: 'string', enum: ['composition'] }, plan: methodComposition, bindings: { type: 'array', maxItems: 8, items: object({ field: { type: 'string', enum: ['brightness', 'contrast', 'stdDevX', 'stdDevY', 'overlap', 'text', 'color', 'fontSize', 'x', 'y', 'scale', 'rotation', 'name'] }, parameter: id }) } }),
  ] };
  const definition = object({ schema: { type: 'string', enum: ['general-image-method-v1'] }, name: { type: 'string', maxLength: 80 }, purpose: { type: 'string', maxLength: 500 }, appliesWhen: { type: 'string', maxLength: 500 }, excludes: { type: 'string', maxLength: 500 }, guidance: { type: 'string', maxLength: 1200 }, parameters: { type: 'array', maxItems: 8, items: parameter }, referenceSlots: { type: 'array', maxItems: 4, items: object({ name: id, required: { type: 'boolean' } }) }, artifact });
  const invocation = object({ parameters: { type: 'array', maxItems: 8, items: object({ name: id, value: scalar }) }, referenceBindings: { type: 'array', maxItems: 4, items: object({ name: id, assetId: id }) }, targetRegionId: { type: ['string', 'null'], pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' } });
  return [
    object({ kind: { type: 'string', enum: ['method-create'] }, definition, invocation, parentDigest: { type: ['string', 'null'], pattern: '^[a-f0-9]{64}$' }, requirementIds }),
    object({ kind: { type: 'string', enum: ['method-use'] }, methodId: id, contentDigest: digest, invocation, requirementIds }),
    object({ kind: { type: 'string', enum: ['method-load'] }, methodId: id, contentDigest: digest }),
    object({ kind: { type: 'string', enum: ['method-retire'] }, methodId: id, contentDigest: digest, reason: { type: 'string', minLength: 1, maxLength: 500 } }),
    object({ kind: { type: 'string', enum: ['method-request'] }, purpose: { type: 'string', minLength: 1, maxLength: 500 }, repairMethodId: { type: ['string', 'null'], pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' } }),
  ];
}
