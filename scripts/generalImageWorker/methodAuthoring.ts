import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRecipeArtifact, GeneralImageMethodRecipeCheck, GeneralImageMethodRecipeHelper } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA } from '@/lib/automation/generalImage/methodRecipeSchema';

export const METHOD_AUTHORING_LIMITS = Object.freeze({ calls: 4, capMicros: 2000000, milliseconds: 1200000, images: 12, imageBytes: 2 * 1024 * 1024, pixels: 2000000 });
export type MethodAuthoringRecipient = 'openai' | 'gemini' | 'codex-cli' | 'claude-cli';
export type MethodAuthoringStage = 'preflight' | 'generation' | MethodAuthoringRecipient;
export interface MethodAuthoringImage {
  readonly id: string;
  readonly role: 'sample' | 'reference' | 'crop';
  readonly sampleId?: string;
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
}
/** The host supplies installed identities, supported fixed steps and its execution limits, never the model. */
export interface MethodAuthoringCatalog {
  readonly revision: string;
  readonly helpers: readonly Pick<GeneralImageMethodRecipeHelper, 'op' | 'revision' | 'digest'>[];
  readonly checks: readonly Pick<GeneralImageMethodRecipeCheck, 'metric' | 'revision' | 'digest'>[];
  readonly requiredChecks: readonly GeneralImageMethodRecipeCheck['metric'][];
  readonly recipeSteps: readonly AutomationRecipeStep[];
  readonly limits: GeneralImageMethodRecipeArtifact['limits'];
}
/** This is the exact visible sharing choice, including all reference images and crops. It contains no target census. */
export interface MethodAuthoringAdmission {
  readonly runId: string;
  readonly request: string;
  readonly references: string;
  readonly samples: readonly MethodAuthoringImage[];
  readonly catalog: MethodAuthoringCatalog;
  readonly recipient: MethodAuthoringRecipient;
  readonly capMicros: number;
  readonly expiresAt: number;
}
const canonical = (v: unknown) => canonicalStableJson(v, { maxDepth: 24, maxNodes: 12000, maxStringCodeUnits: 16000000, maxUtf8Bytes: 18000000 });
const digest = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
const copy = <T>(v: T): T => JSON.parse(canonical(v)) as T;
const count = (v: number, max: number) => Number.isSafeInteger(v) && v > 0 && v <= max;
const identity = (v: string) => /^[A-Za-z0-9._-]{1,100}$/.test(v);
const text = (v: string, max: number) => typeof v === 'string' && v.length <= max;

function admit(admission: MethodAuthoringAdmission): void {
  canonical(admission);
  const images = admission.samples;
  const subjects = images.filter(i => i.role === 'sample' || i.role === 'reference');
  if (!identity(admission.runId) || !text(admission.request, 8000) || !admission.request.trim() || !text(admission.references, 4000)
    || !['openai', 'gemini', 'codex-cli', 'claude-cli'].includes(admission.recipient)
    || !count(admission.capMicros, METHOD_AUTHORING_LIMITS.capMicros) || !Number.isSafeInteger(admission.expiresAt)
    || admission.expiresAt <= Date.now() || admission.expiresAt > Date.now() + METHOD_AUTHORING_LIMITS.milliseconds
    || subjects.length < 3 || subjects.length > 5 || images.length > METHOD_AUTHORING_LIMITS.images || new Set(images.map(i => i.id)).size !== images.length) throw new Error('Invalid method authoring sample admission.');
  for (const image of images) {
    if (!identity(image.id) || !count(image.width, 2048) || !count(image.height, 2048) || image.width * image.height > METHOD_AUTHORING_LIMITS.pixels
      || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.dataUrl) || Buffer.byteLength(image.dataUrl) > METHOD_AUTHORING_LIMITS.imageBytes
      || !['sample', 'reference', 'crop'].includes(image.role)
      || (image.role === 'crop' ? !subjects.some(s => s.id === image.sampleId) : image.sampleId !== undefined)) throw new Error('Invalid admitted sample copy.');
  }
  const catalog = admission.catalog;
  if (!identity(catalog.revision) || !catalog.helpers.length || !catalog.checks.length || !catalog.requiredChecks.length
    || catalog.helpers.length > 16 || catalog.checks.length > 32 || catalog.recipeSteps.length > 64
    || [...catalog.helpers, ...catalog.checks].some(entry => !identity(entry.revision) || !/^[a-f0-9]{64}$/.test(entry.digest))
    || catalog.requiredChecks.some(metric => !catalog.checks.some(c => c.metric === metric))) throw new Error('Invalid local capability catalog.');
}

const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const string = (maxLength: number) => ({ type: 'string', maxLength });
const name = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' };
export const METHOD_AUTHORING_SCHEMA = object({
  schema: { type: 'string', enum: ['general-image-method-v6'] }, name: string(80), purpose: string(500), appliesWhen: string(500), excludes: string(500), guidance: string(1200),
  parameters: { type: 'array', maxItems: 8, items: { anyOf: [
    object({ name, type: { const: 'number', type: 'string' }, min: { type: 'number' }, max: { type: 'number' }, default: { type: 'number' } }),
    object({ name, type: { const: 'boolean', type: 'string' }, default: { type: 'boolean' } }),
    object({ name, type: { const: 'text', type: 'string' }, maxLength: { type: 'integer', minimum: 1, maximum: 500 }, default: string(500) }),
  ] } },
  referenceSlots: { type: 'array', maxItems: 0, items: object({ name, required: { type: 'boolean' } }) }, artifact: GENERAL_IMAGE_METHOD_RECIPE_ARTIFACT_SCHEMA,
});
export const METHOD_AUTHORING_INSTRUCTIONS = 'Author a reusable device-local project method from only the admitted samples, request and references. Return one general-image-method-v6 JSON definition matching the schema. Use only the exact host catalog helper/check identities, supported fixed recipe steps and limits. Include all required checks as required:true. Never invent a capability, code, executable expression, proof, receipt, publication or provider action. No image generation. Preserve tone without comparable same-product or neutral reference evidence. Explain applicability and exclusions honestly; unseen targets have not been inspected. The proposal grants no execution, saving or publication authority.';

/** Every adapter rechecks the exact disclosed copies before a count, generation or CLI image argument. */
export function prepareMethodAuthoringContract(admission: MethodAuthoringAdmission, images: readonly MethodAuthoringImage[], _stage: MethodAuthoringStage) {
  admit(admission);
  if (canonical(images) !== canonical(admission.samples)) throw new Error('Only the exact admitted sample copies may leave the device.');
  return {
    instructions: METHOD_AUTHORING_INSTRUCTIONS, schema: JSON.parse(JSON.stringify(METHOD_AUTHORING_SCHEMA)) as Record<string, unknown>,
    metadata: canonical({ operation: 'author-project-method', request: admission.request, references: admission.references, catalog: admission.catalog, imageGeneration: false }),
    images: copy(images),
  };
}

export function projectMethodAuthoringImages(admission: MethodAuthoringAdmission, images: readonly MethodAuthoringImage[], stage: MethodAuthoringRecipient) {
  if (stage !== admission.recipient) throw new Error('Authoring recipient changed.');
  const contract = prepareMethodAuthoringContract(admission, images, stage);
  return { prompt: [contract.instructions, contract.metadata, canonical(contract.images.map(({ dataUrl: _data, ...metadata }) => metadata))].join('\n'), schemaText: canonical(contract.schema), images: contract.images.map((image, index) => ({ name: `sample-${index + 1}.${image.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : image.dataUrl.startsWith('data:image/webp') ? 'webp' : 'png'}`, bytes: Buffer.from(image.dataUrl.split(',')[1]!, 'base64') })) };
}

export function validateAuthoredMethod(raw: unknown, admission: MethodAuthoringAdmission): Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }> {
  const method = parseStoredGeneralImageMethodDefinition(raw);
  if (!method || method.schema !== 'general-image-method-v6') throw new Error('Invalid authored recipe method.');
  const artifact = method.artifact, catalog = admission.catalog;
  if (artifact.capabilityRevision !== catalog.revision
    || artifact.helpers.some(h => !catalog.helpers.some(c => c.op === h.op && c.revision === h.revision && c.digest === h.digest))
    || artifact.checks.some(h => !catalog.checks.some(c => c.metric === h.metric && c.revision === h.revision && c.digest === h.digest))
    || catalog.requiredChecks.some(metric => !artifact.checks.some(c => c.metric === metric && c.required))
    || (Object.keys(catalog.limits) as Array<keyof typeof catalog.limits>).some(key => artifact.limits[key] > catalog.limits[key])
    || artifact.recipe.steps.some(step => !catalog.recipeSteps.some(allowed => canonical(step) === canonical(allowed)))) throw new Error('Authored method exceeds the actual local capability catalog.');
  return method;
}

export interface MethodAuthorCall {
  readonly ordinal: number;
  model: string;
  readonly reservedMicros: number;
  status: 'reserved' | 'actual' | 'uncertain';
  chargedMicros: number;
}
export interface MethodAuthorLedger {
  readonly schema: 'method-author-ledger-v1';
  readonly admissionDigest: string;
  readonly calls: MethodAuthorCall[];
  halted: boolean;
}
export interface MethodAuthorTransport {
  readonly recipient: MethodAuthoringRecipient;
  readonly model: string;
  readonly reserveMicros: number;
  dispatch(admission: MethodAuthoringAdmission, images: readonly MethodAuthoringImage[], signal: AbortSignal): Promise<{ method: unknown; actualMicros: number | null; model?: string }>;
}
/** Persist the reservation before the first outbound byte. Uncertain work cannot be replayed on reload. */
export function createMethodAuthoringRun(input: MethodAuthoringAdmission, options: { persist: (ledger: MethodAuthorLedger) => Promise<void>; ledger?: MethodAuthorLedger }) {
  admit(input);
  const admission = copy(input), admissionDigest = digest(admission);
  const ledger: MethodAuthorLedger = options.ledger ? copy(options.ledger) : { schema: 'method-author-ledger-v1', admissionDigest, calls: [], halted: false };
  if (ledger.schema !== 'method-author-ledger-v1' || ledger.admissionDigest !== admissionDigest || ledger.calls.length > METHOD_AUTHORING_LIMITS.calls
    || ledger.calls.some((c, index) => c.ordinal !== index + 1 || !count(c.reservedMicros, admission.capMicros) || !Number.isSafeInteger(c.chargedMicros) || c.chargedMicros < 0 || !['reserved', 'actual', 'uncertain'].includes(c.status))
    || ledger.calls.reduce((n, c) => n + c.reservedMicros, 0) > admission.capMicros) throw new Error('Invalid author-call ledger.');
  if (ledger.calls.some(c => c.status !== 'actual' || c.chargedMicros > c.reservedMicros)) ledger.halted = true;
  let busy = false;
  return {
    ledger: () => copy(ledger),
    async call(author: MethodAuthorTransport, images: readonly MethodAuthoringImage[], signal: AbortSignal) {
      prepareMethodAuthoringContract(admission, images, 'preflight');
      signal.throwIfAborted();
      if (busy || ledger.halted || ledger.calls.length >= METHOD_AUTHORING_LIMITS.calls) throw new Error('The authoring call cap is reached or the run is stopped.');
      if (author.recipient !== admission.recipient || !count(author.reserveMicros, admission.capMicros)
        || ledger.calls.reduce((n, c) => n + c.reservedMicros, 0) + author.reserveMicros > admission.capMicros
        || ledger.calls.reduce((n, c) => n + c.chargedMicros, 0) + author.reserveMicros > admission.capMicros) throw new Error('The authoring cost cap cannot cover another reservation.');
      busy = true;
      const call: MethodAuthorCall = { ordinal: ledger.calls.length + 1, model: author.model, reservedMicros: author.reserveMicros, chargedMicros: author.reserveMicros, status: 'reserved' };
      ledger.calls.push(call);
      try {
        await options.persist(copy(ledger));
        signal.throwIfAborted();
        const result = await author.dispatch(admission, copy(images), AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, admission.expiresAt - Date.now()))]));
        if (result.model) call.model = result.model;
        const actual = result.actualMicros;
        if (actual !== null && Number.isSafeInteger(actual) && actual >= 0) { call.chargedMicros = actual; call.status = 'actual'; }
        else { call.status = 'uncertain'; ledger.halted = true; }
        if (call.chargedMicros > call.reservedMicros) ledger.halted = true;
        await options.persist(copy(ledger));
        if (ledger.halted) throw new Error('Authoring cost is uncertain or exceeds its reservation.');
        signal.throwIfAborted();
        return validateAuthoredMethod(result.method, admission);
      } catch (error) {
        if (call.status === 'reserved') { call.status = 'uncertain'; ledger.halted = true; }
        try { await options.persist(copy(ledger)); } catch { ledger.halted = true; }
        throw error;
      } finally { busy = false; }
    },
  };
}
