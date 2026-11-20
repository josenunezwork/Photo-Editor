import { parseGeneralImageMethodRecipeArtifact } from './methodRecipeProtocol';
import { parseGeneralImageMethodSupportSetPreparation, matchesGeneralImageMethodSupportSetCapability, renderGeneralImageMethodSupportSetGroups, matchesGeneralImageMethodSupportSetSummary } from './methodSupportSetPreparationProtocol';
import { digestGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import { parseGeneralImageMethodRegionPreparation, parseGeneralImageMethodRegionPreparationReceipt, summarizeGeneralImageMethodRegionPreparation, matchesGeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationProtocol';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET } from './methodJsonBudgets';
import { sha256Text } from '@/lib/automation/core/digest';
import { parseGeneralImageCompositionPlan } from './compositionProtocol';
import { GENERAL_IMAGE_METHOD_LIMITS as LIMIT, GENERAL_IMAGE_METHOD_SCHEMA as SCHEMA, GENERAL_IMAGE_METHOD_SCHEMA_V2 as SCHEMA_V2, GENERAL_IMAGE_METHOD_SCHEMA_V3 as SCHEMA_V3, GENERAL_IMAGE_METHOD_SCHEMA_V4 as SCHEMA_V4, GENERAL_IMAGE_METHOD_SCHEMA_V5 as SCHEMA_V5, GENERAL_IMAGE_METHOD_SCHEMA_V6 as SCHEMA_V6, type GeneralImageMethodCompositionField, type GeneralImageMethodDefinition, type GeneralImageMethodExecution, type GeneralImageMethodInvocation, type GeneralImageMethodMetadata, type GeneralImageMethodParameter, type GeneralImageMethodReferenceSlot, type GeneralImageMethodScalar, type GeneralImageMethodVersion } from './methodTypes';
import type { GeneralImageAssetInfo } from './types';

const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const text = (value: unknown, max: number, empty = false): value is string => typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0);
const integer = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9;
const scalar = (value: unknown): value is GeneralImageMethodScalar => finite(value) || typeof value === 'boolean' || text(value, 500, true);
const unique = (names: readonly string[]): boolean => new Set(names).size === names.length;

function parseParameter(value: unknown): GeneralImageMethodParameter | null {
  const head = readExactDataRecord(value, { required: ['name', 'type', 'default'], optional: ['min', 'max', 'maxLength'] });
  if (!head || !id(head.name)) return null;
  if (head.type === 'number') {
    const v = readExactDataRecord(value, { required: ['name', 'type', 'min', 'max', 'default'] });
    return v && finite(v.min) && finite(v.max) && v.min <= v.max && finite(v.default) && v.default >= v.min && v.default <= v.max ? { name: head.name, type: 'number', min: v.min, max: v.max, default: v.default } : null;
  }
  if (head.type === 'boolean') return readExactDataRecord(value, { required: ['name', 'type', 'default'] }) && typeof head.default === 'boolean' ? { name: head.name, type: 'boolean', default: head.default } : null;
  if (head.type === 'text') {
    const v = readExactDataRecord(value, { required: ['name', 'type', 'maxLength', 'default'] });
    return v && integer(v.maxLength, 1, 500) && text(v.default, v.maxLength, true) ? { name: head.name, type: 'text', maxLength: v.maxLength, default: v.default } : null;
  }
  return null;
}
function parseParameters(value: unknown): readonly GeneralImageMethodParameter[] | null {
  const values = readDenseDataArray(value, LIMIT.parameters); if (!values) return null;
  const parsed = values.map(parseParameter);
  return parsed.every(item => item !== null) && unique(parsed.map(item => item!.name)) ? parsed as GeneralImageMethodParameter[] : null;
}
function parseSlots(value: unknown): readonly GeneralImageMethodReferenceSlot[] | null {
  const values = readDenseDataArray(value, LIMIT.referenceSlots); if (!values) return null;
  const parsed = values.map(value => { const v = readExactDataRecord(value, { required: ['name', 'required'] }); return v && id(v.name) && typeof v.required === 'boolean' ? { name: v.name, required: v.required } : null; });
  return parsed.every(item => item !== null) && unique(parsed.map(item => item!.name)) ? parsed as GeneralImageMethodReferenceSlot[] : null;
}
const adjustmentFields = {
  'brightness-contrast': ['brightness', 'contrast', 'name'],
  'gaussian-blur': ['stdDevX', 'stdDevY', 'name'],
  'hue-saturation': ['overlap', 'name'],
  'color-balance': ['name'],
} satisfies Record<Extract<NonNullable<ReturnType<typeof parseGeneralImageCompositionPlan>>, { kind: 'masked-adjustment' }>['adjustment'], readonly GeneralImageMethodCompositionField[]>;
const compositionFields = (plan: NonNullable<ReturnType<typeof parseGeneralImageCompositionPlan>>): readonly GeneralImageMethodCompositionField[] => {
  if (plan.kind === 'masked-adjustment') return adjustmentFields[plan.adjustment];
  if (plan.kind === 'source-cutout') return ['name'];
  if (plan.kind === 'text-behind-subject') return ['text', 'color', 'fontSize', 'x', 'y', 'name'];
  return ['x', 'y', 'scale', 'rotation', 'name'];
};
export function parseStoredGeneralImageMethodDefinition(value: unknown): GeneralImageMethodDefinition | null {
  const v = readExactDataRecord(value, { required: ['schema', 'name', 'purpose', 'appliesWhen', 'excludes', 'guidance', 'parameters', 'referenceSlots', 'artifact'], optional: ['regionPreparation'] });
  try { canonicalStableJson(value, v?.schema === SCHEMA_V6 ? recipeBudget : budget); } catch { return null; }
  const parameters = v ? parseParameters(v.parameters) : null; const referenceSlots = v ? parseSlots(v.referenceSlots) : null;
  if (!v || (v.schema !== SCHEMA && v.schema !== SCHEMA_V2 && v.schema !== SCHEMA_V3 && v.schema !== SCHEMA_V4 && v.schema !== SCHEMA_V5 && v.schema !== SCHEMA_V6) || !text(v.name, 80) || !text(v.purpose, 500) || !text(v.appliesWhen, 500) || !text(v.excludes, 500, true) || !text(v.guidance, LIMIT.guidance, true) || !parameters || !referenceSlots) return null;
  const python = readExactDataRecord(v.artifact, { required: ['kind', 'program'] });
  let artifact: GeneralImageMethodDefinition['artifact'];
  if (v.schema === SCHEMA_V6) {
    const local = parseGeneralImageMethodRecipeArtifact(v.artifact, parameters);
    if (!local || referenceSlots.length !== 0 || v.regionPreparation !== undefined) return null;
    artifact = local;
  } else if (v.schema === SCHEMA_V2 || ((v.schema === SCHEMA_V3 || v.schema === SCHEMA_V5) && python?.kind !== 'python')) {
    const image = readExactDataRecord(v.artifact, { required: ['kind', 'target', 'promptParts'] });
    const parts = image ? readDenseDataArray(image.promptParts, 32) : null;
    if (!image || image.kind !== 'image-service' || (image.target !== 'task-allowed-area' && image.target !== 'region-required') || ((v.schema === SCHEMA_V3 || v.schema === SCHEMA_V5) && image.target !== 'region-required') || !parts || parts.length < 1 || referenceSlots.length !== 0) return null;
    const promptParts = parts.map(part => {
      const literal = readExactDataRecord(part, { required: ['kind', 'text'] });
      if (literal?.kind === 'literal' && text(literal.text, 4000, true)) return { kind: 'literal' as const, text: literal.text };
      const parameter = readExactDataRecord(part, { required: ['kind', 'name'] });
      return parameter?.kind === 'parameter' && id(parameter.name) && parameters.some(item => item.name === parameter.name) ? { kind: 'parameter' as const, name: parameter.name } : null;
    });
    if (promptParts.some(part => !part) || promptParts.reduce((sum, part) => sum + (part?.kind === 'literal' ? part.text.length : 0), 0) > 4000) return null;
    artifact = { kind: 'image-service', target: image.target, promptParts: promptParts as NonNullable<typeof promptParts[number]>[] };
  } else if (python?.kind === 'python' && text(python.program, LIMIT.program)) artifact = { kind: 'python', program: python.program };
  else {
    const native = readExactDataRecord(v.artifact, { required: ['kind', 'plan', 'bindings'] });
    const plan = native ? parseGeneralImageCompositionPlan(native.plan) : null; const entries = native ? readDenseDataArray(native.bindings, LIMIT.parameters) : null;
    if (!native || native.kind !== 'composition' || !plan || plan.regionId !== 'method-region' || !entries) return null;
    const allowed = compositionFields(plan);
    const bindings = entries.map(entry => {
      const binding = readExactDataRecord(entry, { required: ['field', 'parameter'] });
      if (!binding || typeof binding.field !== 'string' || !allowed.includes(binding.field as GeneralImageMethodCompositionField) || !id(binding.parameter)) return null;
      const parameter = parameters.find(p => p.name === binding.parameter);
      const expectedType = ['name', 'text', 'color'].includes(binding.field) ? 'text' : 'number';
      return parameter?.type === expectedType ? { field: binding.field as GeneralImageMethodCompositionField, parameter: binding.parameter } : null;
    });
    if (bindings.some(binding => !binding) || !unique(bindings.map(binding => binding!.field))) return null;
    artifact = { kind: 'composition', plan, bindings: bindings as NonNullable<typeof bindings[number]>[] };
  }
  const regionPreparation = v.schema === SCHEMA_V5 ? parseGeneralImageMethodSupportSetPreparation(v.regionPreparation, parameters) : (v.schema === SCHEMA_V3 || v.schema === SCHEMA_V4) ? parseGeneralImageMethodRegionPreparation(v.regionPreparation, parameters) : null;
  if (v.schema === SCHEMA_V4 && (artifact.kind !== 'python' || referenceSlots.length !== 1 || referenceSlots[0]?.required !== true)) return null;
  if (v.schema === SCHEMA_V4 ? !regionPreparation : (v.schema === SCHEMA_V3 || v.schema === SCHEMA_V5) ? !regionPreparation || referenceSlots.length !== 0 || artifact.kind === 'composition' : v.regionPreparation !== undefined) return null;
  return { schema: v.schema, name: v.name, purpose: v.purpose, appliesWhen: v.appliesWhen, excludes: v.excludes, guidance: v.guidance, parameters, referenceSlots, artifact, ...(regionPreparation ? { regionPreparation } : {}) } as GeneralImageMethodDefinition;
}

/** Structural storage parsing never grants live admission for an unsupported schema. */
export function parseGeneralImageMethodDefinition(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodDefinition | null {
  const definition = parseStoredGeneralImageMethodDefinition(value);
  return definition && definition.schema !== SCHEMA_V6 && (definition.schema !== SCHEMA_V4 || matchesGeneralImageMethodPreparedReferenceCapability(definition, preparedReferenceCapability)) && (definition.schema !== SCHEMA_V5 || matchesGeneralImageMethodSupportSetCapability(definition, supportSetCapability)) ? definition : null;
}
export function parseGeneralImageMethodInvocation(value: unknown): GeneralImageMethodInvocation | null {
  try { canonicalStableJson(value, budget); } catch { return null; }
  const v = readExactDataRecord(value, { required: ['parameters', 'referenceBindings'], optional: ['targetRegionId'] });
  const parameters = v ? readDenseDataArray(v.parameters, LIMIT.parameters) : null; const references = v ? readDenseDataArray(v.referenceBindings, LIMIT.referenceSlots) : null;
  if (!v || !parameters || !references || !(v.targetRegionId === undefined || v.targetRegionId === null || id(v.targetRegionId))) return null;
  const p = parameters.map(item => { const x = readExactDataRecord(item, { required: ['name', 'value'] }); return x && id(x.name) && scalar(x.value) ? { name: x.name, value: x.value } : null; });
  const r = references.map(item => { const x = readExactDataRecord(item, { required: ['name', 'assetId'] }); return x && id(x.name) && id(x.assetId) ? { name: x.name, assetId: x.assetId } : null; });
  if (p.some(item => !item) || r.some(item => !item) || !unique(p.map(item => item!.name)) || !unique(r.map(item => item!.name))) return null;
  return { parameters: p as NonNullable<typeof p[number]>[], referenceBindings: r as NonNullable<typeof r[number]>[], ...(typeof v.targetRegionId === 'string' ? { targetRegionId: v.targetRegionId } : {}) };
}
function validateInvocationParameters(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation, assets: readonly GeneralImageAssetInfo[]): boolean {
  if (!parseStoredGeneralImageMethodDefinition(definition) || !parseGeneralImageMethodInvocation(invocation) || invocation.parameters.length !== definition.parameters.length) return false;
  for (const parameter of definition.parameters) {
    const entry = invocation.parameters.find(item => item.name === parameter.name); if (!entry) return false;
    const value = entry.value;
    if (parameter.type === 'number' && (!finite(value) || value < parameter.min || value > parameter.max)) return false;
    if (parameter.type === 'boolean' && typeof value !== 'boolean') return false;
    if (parameter.type === 'text' && !text(value, parameter.maxLength, true)) return false;
  }
  if (invocation.referenceBindings.some(binding => !definition.referenceSlots.some(slot => slot.name === binding.name) || !assets.some(asset => asset.id === binding.assetId && asset.role === 'reference'))) return false;
  if (definition.referenceSlots.some(slot => slot.required && !invocation.referenceBindings.some(binding => binding.name === slot.name))) return false;
  return true;
}
export function validateGeneralImageMethodInvocation(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation, assets: readonly GeneralImageAssetInfo[]): boolean {
  if (!validateInvocationParameters(definition, invocation, assets)) return false;
  if ((definition.schema === SCHEMA_V3 || definition.schema === SCHEMA_V4 || definition.schema === SCHEMA_V5) && !invocation.targetRegionId) return false;
  if (definition.artifact.kind === 'composition') return !!invocation.targetRegionId;
  if (definition.artifact.kind === 'image-service') return invocation.referenceBindings.length === 0 && (definition.artifact.target !== 'region-required' || !!invocation.targetRegionId);
  return true;
}
/** Preparation admits a base invocation only; execution still requires a fresh resolved target. */
export function validateGeneralImageMethodPreparationInvocation(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation, assets: readonly GeneralImageAssetInfo[] = []): boolean {
  return (definition.schema === SCHEMA_V3 || definition.schema === SCHEMA_V4 || definition.schema === SCHEMA_V5) && invocation.targetRegionId === undefined && (definition.schema === SCHEMA_V4 ? invocation.referenceBindings.length === 1 : invocation.referenceBindings.length === 0)
    && validateInvocationParameters(definition, invocation, assets) && (definition.schema === SCHEMA_V5 ? renderGeneralImageMethodSupportSetGroups(definition, invocation) !== null : renderGeneralImageMethodRegionQuery(definition, invocation, assets) !== null);
}
export function renderGeneralImageMethodRegionQuery(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation, assets: readonly GeneralImageAssetInfo[] = []): string | null {
  if ((definition.schema !== SCHEMA_V3 && definition.schema !== SCHEMA_V4) || !validateInvocationParameters(definition, invocation, assets)) return null;
  let query = '';
  for (const part of definition.regionPreparation.queryParts) {
    const value = part.kind === 'literal' ? part.text : invocation.parameters.find(item => item.name === part.name)?.value;
    if (value === undefined) return null;
    query += String(value);
    if (query.length > 120) return null;
  }
  return query.trim().length > 0 ? query : null;
}
export function renderGeneralImageMethodPrompt(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation): string | null {
  if (definition.artifact.kind !== 'image-service' || !validateGeneralImageMethodInvocation(definition, invocation, [])) return null;
  let prompt = '';
  for (const part of definition.artifact.promptParts) {
    const value = part.kind === 'literal' ? part.text : invocation.parameters.find(item => item.name === part.name)?.value;
    if (value === undefined) return null;
    prompt += String(value);
    if (prompt.length > 4000) return null;
  }
  return prompt.trim().length ? prompt : null;
}
export function instantiateGeneralImageMethodComposition(definition: GeneralImageMethodDefinition, invocation: GeneralImageMethodInvocation): ReturnType<typeof parseGeneralImageCompositionPlan> {
  if (!parseGeneralImageMethodDefinition(definition) || !parseGeneralImageMethodInvocation(invocation) || definition.artifact.kind !== 'composition' || !invocation.targetRegionId || invocation.parameters.length !== definition.parameters.length) return null;
  for (const parameter of definition.parameters) {
    const value = invocation.parameters.find(item => item.name === parameter.name)?.value;
    if (parameter.type === 'number' && (!finite(value) || value < parameter.min || value > parameter.max)) return null;
    if (parameter.type === 'boolean' && typeof value !== 'boolean') return null;
    if (parameter.type === 'text' && !text(value, parameter.maxLength, true)) return null;
  }
  const original = definition.artifact.plan;
  const plan: Record<string, unknown> = { ...original, regionId: invocation.targetRegionId };
  const values = original.kind === 'masked-adjustment' ? { ...original.values } as Record<string, unknown> : null;
  for (const binding of definition.artifact.bindings) {
    const entry = invocation.parameters.find(parameter => parameter.name === binding.parameter); if (!entry) return null;
    if (values && binding.field !== 'name') values[binding.field] = entry.value;
    else plan[binding.field] = entry.value;
  }
  if (values) plan.values = values;
  return parseGeneralImageCompositionPlan(plan);
}
const budget = { maxDepth: 12, maxNodes: 1000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 };
const recipeBudget = GENERAL_IMAGE_METHOD_DEFINITION_JSON_BUDGET;
export function digestGeneralImageMethodDefinition(definition: GeneralImageMethodDefinition): Promise<string> {
  // Canonicalize `enabled: true` on v6 capability bindings to omitted so active steps always share the legacy digest.
  const canonical = definition.schema === SCHEMA_V6 && definition.artifact.capabilities?.some(cap => cap.enabled === true)
    ? {
        ...definition,
        artifact: {
          ...definition.artifact,
          capabilities: definition.artifact.capabilities.map(cap => {
            if (cap.enabled !== true) return cap;
            const { enabled: _enabled, ...withoutEnabled } = cap;
            return withoutEnabled;
          }),
        },
      }
    : definition;
  return sha256Text(canonicalStableJson(canonical, definition.schema === SCHEMA_V6 ? recipeBudget : budget), { domain: definition.schema });
}
export function digestGeneralImageMethodInvocation(invocation: GeneralImageMethodInvocation): Promise<string> { return sha256Text(canonicalStableJson(invocation, budget), { domain: 'general-image-method-invocation-v1' }); }
export function parseGeneralImageMethodExecution(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodExecution | null {
  const v = readExactDataRecord(value, { required: ['definition', 'contentDigest', 'invocation', 'invocationDigest'], optional: ['serviceContextDigest', 'preparation'] });
  const definition = v ? parseGeneralImageMethodDefinition(v.definition, preparedReferenceCapability, supportSetCapability) : null; const invocation = v ? parseGeneralImageMethodInvocation(v.invocation) : null;
  const preparation = v?.preparation === undefined ? null : parseGeneralImageMethodRegionPreparationReceipt(v.preparation, preparedReferenceCapability, supportSetCapability);
  if (definition?.schema === SCHEMA_V4 && (preparation?.proofRevision !== 'sam-source-reference-v1' || preparation.referenceWitness.slotName !== definition.referenceSlots[0]?.name || invocation?.referenceBindings.length !== 1 || invocation.referenceBindings[0]?.name !== preparation.referenceWitness.slotName)) return null;
  if (definition?.schema === SCHEMA_V5 && (!preparation || preparation.proofRevision !== 'sam-support-set-v1' || !invocation || !matchesGeneralImageMethodSupportSetSummary(definition, summarizeGeneralImageMethodRegionPreparation(preparation, undefined, supportSetCapability), { parameters: invocation.parameters, referenceBindings: invocation.referenceBindings }))) return null;
  if (definition?.schema === SCHEMA_V3 && (preparation?.proofRevision === 'sam-source-reference-v1' || preparation?.proofRevision === 'sam-support-set-v1')) return null;
  if (definition?.schema === SCHEMA_V3 || definition?.schema === SCHEMA_V4 || definition?.schema === SCHEMA_V5 ? !preparation || preparation.methodContentDigest !== v?.contentDigest || preparation.resolvedInvocationDigest !== v?.invocationDigest || preparation.targetRegionId !== invocation?.targetRegionId || canonicalStableJson(preparation.model, budget) !== canonicalStableJson(definition.regionPreparation.model, budget) : v?.preparation !== undefined) return null;
  return v && definition && invocation && digest(v.contentDigest) && digest(v.invocationDigest) && (definition.artifact.kind === 'image-service' ? digest(v.serviceContextDigest) : v.serviceContextDigest === undefined) ? { definition, contentDigest: v.contentDigest, invocation, invocationDigest: v.invocationDigest, ...(typeof v.serviceContextDigest === 'string' ? { serviceContextDigest: v.serviceContextDigest } : {}), ...(preparation ? { preparation } : {}) } : null;
}
export async function verifyGeneralImageMethodExecution(value: GeneralImageMethodExecution, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<boolean> {
  const parsed = parseGeneralImageMethodExecution(value, preparedReferenceCapability, supportSetCapability);
  if (!parsed || await digestGeneralImageMethodDefinition(parsed.definition) !== parsed.contentDigest || await digestGeneralImageMethodInvocation(parsed.invocation) !== parsed.invocationDigest) return false;
  if (parsed.preparation?.proofRevision === 'sam-source-reference-v1' && await digestGeneralImageMethodReferenceWitness(parsed.preparation.referenceWitness) !== parsed.preparation.referenceWitnessDigest) return false;
  if (parsed.preparation) {
    const base = { parameters: parsed.invocation.parameters, referenceBindings: parsed.invocation.referenceBindings };
    return validateGeneralImageMethodPreparationInvocation(parsed.definition, base, parsed.definition.schema === SCHEMA_V4 ? base.referenceBindings.map(binding => ({ id: binding.assetId, name: 'Reference', role: 'reference' as const, width: parsed.preparation?.referenceWitness?.width ?? 1, height: parsed.preparation?.referenceWitness?.height ?? 1 })) : []) && await digestGeneralImageMethodInvocation(base) === parsed.preparation.originalInvocationDigest;
  }
  return true;
}
export function parseStoredGeneralImageMethodVersion(value: unknown): GeneralImageMethodVersion | null {
  const v = readExactDataRecord(value, { required: ['methodId', 'version', 'contentDigest', 'parentDigest', 'definition', 'provenance'] });
  const definition = v ? parseStoredGeneralImageMethodDefinition(v.definition) : null; const provenance = v ? readExactDataRecord(v.provenance, { required: ['model', 'route'] }) : null;
  return v && id(v.methodId) && integer(v.version, 1, 1000000) && digest(v.contentDigest) && (v.parentDigest === null || digest(v.parentDigest)) && definition && provenance && typeof provenance.model === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(provenance.model) && (provenance.route === 'routine' || provenance.route === 'repair') ? { methodId: v.methodId, version: v.version, contentDigest: v.contentDigest, parentDigest: v.parentDigest, definition, provenance: { model: provenance.model, route: provenance.route } } : null;
}
export function parseGeneralImageMethodVersion(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): GeneralImageMethodVersion | null {
  const version = parseStoredGeneralImageMethodVersion(value);
  return version && version.definition.schema !== SCHEMA_V6 && (version.definition.schema !== SCHEMA_V4 || matchesGeneralImageMethodPreparedReferenceCapability(version.definition, preparedReferenceCapability)) && (version.definition.schema !== SCHEMA_V5 || matchesGeneralImageMethodSupportSetCapability(version.definition, supportSetCapability)) ? version : null;
}
export function generalImageMethodMetadata(version: GeneralImageMethodVersion): GeneralImageMethodMetadata {
  const d = version.definition;
  return { methodId: version.methodId, version: version.version, contentDigest: version.contentDigest, name: d.name, purpose: d.purpose, appliesWhen: d.appliesWhen, excludes: d.excludes, parameters: d.parameters, referenceSlots: d.referenceSlots, artifactKind: d.artifact.kind, ...(d.schema === SCHEMA_V6 ? { schema: SCHEMA_V6 } : d.schema === SCHEMA_V4 ? { schema: SCHEMA_V4 } : d.schema === SCHEMA_V5 ? { schema: SCHEMA_V5 } : {}), ...(d.regionPreparation ? { regionPreparation: d.regionPreparation } : {}) };
}
export function parseGeneralImageMethodMetadata(value: unknown): GeneralImageMethodMetadata | null {
  const v = readExactDataRecord(value, { required: ['methodId', 'version', 'contentDigest', 'name', 'purpose', 'appliesWhen', 'excludes', 'parameters', 'referenceSlots', 'artifactKind'], optional: ['regionPreparation', 'schema'] });
  const parameters = v ? parseParameters(v.parameters) : null; const referenceSlots = v ? parseSlots(v.referenceSlots) : null;
  if (v?.schema !== undefined && (v.schema === SCHEMA_V6 ? v.artifactKind !== 'recipe' || referenceSlots?.length !== 0 || v.regionPreparation !== undefined : v.schema === SCHEMA_V4 ? v.artifactKind !== 'python' || referenceSlots?.length !== 1 || !referenceSlots[0]?.required || v.regionPreparation === undefined : v.schema !== SCHEMA_V5 || referenceSlots?.length !== 0 || v.artifactKind === 'composition' || v.regionPreparation === undefined)) return null;
  const regionPreparation = v?.regionPreparation === undefined ? null : parameters ? (v.schema === SCHEMA_V5 ? parseGeneralImageMethodSupportSetPreparation(v.regionPreparation, parameters) : parseGeneralImageMethodRegionPreparation(v.regionPreparation, parameters)) : null;
  if (v?.regionPreparation !== undefined && (!regionPreparation || (v.schema === SCHEMA_V4 ? referenceSlots?.length !== 1 : referenceSlots?.length !== 0) || v.artifactKind === 'composition')) return null;
  return v && id(v.methodId) && integer(v.version, 1, 1000000) && digest(v.contentDigest) && text(v.name, 80) && text(v.purpose, 500) && text(v.appliesWhen, 500) && text(v.excludes, 500, true) && parameters && referenceSlots && (v.artifactKind === 'python' || v.artifactKind === 'composition' || v.artifactKind === 'image-service' || v.artifactKind === 'recipe' && v.schema === SCHEMA_V6) ? { methodId: v.methodId, version: v.version, contentDigest: v.contentDigest, name: v.name, purpose: v.purpose, appliesWhen: v.appliesWhen, excludes: v.excludes, parameters, referenceSlots, artifactKind: v.artifactKind, ...(v.schema === SCHEMA_V6 ? { schema: SCHEMA_V6 } : v.schema === SCHEMA_V4 ? { schema: SCHEMA_V4 } : v.schema === SCHEMA_V5 ? { schema: SCHEMA_V5 } : {}), ...(regionPreparation ? { regionPreparation } : {}) } : null;
}

export async function verifyGeneralImageMethodVersion(value: unknown, preparedReferenceCapability?: unknown, supportSetCapability?: unknown): Promise<GeneralImageMethodVersion | null> {
  const method = parseGeneralImageMethodVersion(value, preparedReferenceCapability, supportSetCapability);
  return method && await digestGeneralImageMethodDefinition(method.definition) === method.contentDigest ? method : null;
}
