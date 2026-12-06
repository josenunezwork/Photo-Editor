import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_METHOD_RECIPE_LIMITS } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { GeneralImageMethodRecipeTone, GeneralImageMethodRecipeArtifact, GeneralImageMethodRecipeCheck, GeneralImageMethodRecipeHelper } from '@/lib/automation/generalImage/methodRecipeTypes';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA, METHOD_SUBJECT_PROMPT_SCHEMA } from '@/lib/automation/generalImage/methodRecipeSchema';
import { readGeminiJpegGeometry } from './geminiJpegDecode';
import { PROJECT_METHOD_AUTHORING } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { localMethodCatalog, LOCAL_METHOD_HELPER_DESCRIPTIONS } from '@/lib/automation/generalImage/methodLocalCatalog';
import { codexImageName } from './codexCliProcess';

export const METHOD_AUTHORING_LIMITS = Object.freeze({ calls: PROJECT_METHOD_AUTHORING.calls, capMicros: PROJECT_METHOD_AUTHORING.capMicros, milliseconds: PROJECT_METHOD_AUTHORING.milliseconds, images: 12, imageBytes: PROJECT_METHOD_AUTHORING.previewBytes, pixels: 2000000 });
export type MethodAuthoringRecipient = 'openai' | 'gemini' | 'codex-cli' | 'claude-cli' | 'agy-cli';
export type MethodAuthoringStage = 'preflight' | 'generation' | MethodAuthoringRecipient;
export interface MethodAuthoringImage {
  readonly id: string;
  readonly role: 'sample' | 'reference' | 'crop';
  readonly sampleId?: string;
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
  readonly evidence?: Readonly<Record<string, number>>;
}
/** The host supplies installed identities, supported fixed steps and its execution limits, never the model. */
export interface MethodAuthoringCatalog {
  readonly revision: string;
  readonly helpers: readonly Pick<GeneralImageMethodRecipeHelper, 'op' | 'revision' | 'digest'>[];
  readonly checks: readonly Pick<GeneralImageMethodRecipeCheck, 'metric' | 'revision' | 'digest'>[];
  readonly requiredChecks: readonly GeneralImageMethodRecipeCheck['metric'][];
  readonly recipeSteps: readonly AutomationRecipeStep[];
  readonly limits: GeneralImageMethodRecipeArtifact['limits'];
  readonly proofMode?: 'browser';
  readonly referenceProfile?: Readonly<{ digest: string; tone: Extract<GeneralImageMethodRecipeTone, { evidence: 'same-product' | 'neutral-reference' }> }>;
}
/** The author sees the same revisioned editing helpers the browser and catalogue executor admit. */
export async function installedMethodAuthoringCatalog(referenceProfile?: MethodAuthoringCatalog['referenceProfile']): Promise<MethodAuthoringCatalog> {
  return { ...await localMethodCatalog(), ...(referenceProfile ? { referenceProfile } : {}) };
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
  if (!readExactDataRecord(admission, { required: ['runId', 'request', 'references', 'samples', 'catalog', 'recipient', 'capMicros', 'expiresAt'] })) throw new Error('Invalid method authoring admission fields.');
  const images = admission.samples;
  const subjects = images.filter(i => i.role === 'sample' || i.role === 'reference');
  if (!identity(admission.runId) || !text(admission.request, 8000) || !admission.request.trim() || !text(admission.references, 4000)
    || !['openai', 'gemini', 'codex-cli', 'claude-cli', 'agy-cli'].includes(admission.recipient)
    || !count(admission.capMicros, METHOD_AUTHORING_LIMITS.capMicros) || !Number.isSafeInteger(admission.expiresAt)
    || admission.expiresAt <= Date.now() || admission.expiresAt > Date.now() + METHOD_AUTHORING_LIMITS.milliseconds
    || images.filter(i => i.role === 'sample').length < 3 || subjects.length > 5 || images.length > METHOD_AUTHORING_LIMITS.images || new Set(images.map(i => i.id)).size !== images.length) throw new Error('Invalid method authoring sample admission.');
  for (const image of images) {
    if (!readExactDataRecord(image, { required: ['id', 'role', 'width', 'height', 'dataUrl'], optional: ['sampleId', 'evidence'] }) || !identity(image.id) || !count(image.width, 2048) || !count(image.height, 2048) || image.width * image.height > METHOD_AUTHORING_LIMITS.pixels
      || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.dataUrl) || Buffer.byteLength(image.dataUrl) > METHOD_AUTHORING_LIMITS.imageBytes
      || !['sample', 'reference', 'crop'].includes(image.role)
      || (image.role === 'crop' ? !subjects.some(s => s.id === image.sampleId) : image.sampleId !== undefined)) throw new Error('Invalid admitted sample copy.');
    const base64 = image.dataUrl.split(',')[1]!, bytes = Buffer.from(base64, 'base64');
    const geometry = image.dataUrl.startsWith('data:image/jpeg') ? readGeminiJpegGeometry(bytes)
      : bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR'
        ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null;
    if (bytes.toString('base64') !== base64 || geometry?.width !== image.width || geometry.height !== image.height
      || image.evidence && (Object.keys(image.evidence).length > 16 || Object.entries(image.evidence).some(([key, value]) => !identity(key) || !Number.isFinite(value) || Math.abs(value) > 1e12))) throw new Error('Admitted sample geometry or evidence is invalid.');
  }
  const catalog = admission.catalog;
  const profile = catalog.referenceProfile;
  if (profile && (!readExactDataRecord(profile, { required: ['digest', 'tone'] }) || !/^[a-f0-9]{64}$/.test(profile.digest)
    || !readExactDataRecord(profile.tone, { required: ['mode', 'evidence', 'linearRgb', 'luminance'] }) || profile.tone.mode !== 'reference' || !['same-product', 'neutral-reference'].includes(profile.tone.evidence)
    || !Array.isArray(profile.tone.linearRgb) || profile.tone.linearRgb.length !== 3 || [...profile.tone.linearRgb, profile.tone.luminance].some(v => !Number.isFinite(v) || v < 0 || v > 1))) throw new Error('Invalid frozen reference profile.');
  if (!readExactDataRecord(catalog, { required: ['revision', 'helpers', 'checks', 'requiredChecks', 'recipeSteps', 'limits'], optional: ['referenceProfile', 'proofMode'] })
    || catalog.proofMode !== undefined && catalog.proofMode !== 'browser'
    || !readExactDataRecord(catalog.limits, { required: ['steps', 'pixels', 'bytes', 'memoryBytes', 'checks', 'milliseconds'] })
    || (Object.keys(catalog.limits) as Array<keyof typeof catalog.limits>).some(key => !count(catalog.limits[key], GENERAL_IMAGE_METHOD_RECIPE_LIMITS[key]))
    || catalog.helpers.some(h => !readExactDataRecord(h, { required: ['op', 'revision', 'digest'] }))
    || catalog.checks.some(c => !readExactDataRecord(c, { required: ['metric', 'revision', 'digest'] }))
    || !identity(catalog.revision) || !catalog.helpers.length || !catalog.checks.length || !catalog.requiredChecks.length
    || catalog.recipeSteps.length < 1 || catalog.helpers.length > 16 || catalog.checks.length > 32 || catalog.recipeSteps.length > 64
    || [...catalog.helpers, ...catalog.checks].some(entry => !identity(entry.revision) || !/^[a-f0-9]{64}$/.test(entry.digest))
    || catalog.requiredChecks.some(metric => !catalog.checks.some(c => c.metric === metric))) throw new Error('Invalid local capability catalog.');
}

const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const name = { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9_-]{0,79}$' };
export const METHOD_AUTHORING_SCHEMA = object({
  schema: { type: 'string', enum: ['general-image-method-v6'] }, name: string(80), purpose: string(500), appliesWhen: string(500), excludes: string(500), guidance: string(1200),
  parameters: { type: 'array', maxItems: 8, items: { anyOf: [
    object({ name, type: { const: 'number', type: 'string' }, min: { type: 'number' }, max: { type: 'number' }, default: { type: 'number' } }),
    object({ name, type: { const: 'boolean', type: 'string' }, default: { type: 'boolean' } }),
    object({ name, type: { const: 'text', type: 'string' }, maxLength: { type: 'integer', minimum: 1, maximum: 500 }, default: string(500) }),
  ] } },
  referenceSlots: { type: 'array', maxItems: 0, items: object({ name, required: { type: 'boolean' } }) }, artifact: METHOD_AUTHORING_RECIPE_ARTIFACT_SCHEMA,
});
const BROWSER_CHECK_MAXIMUMS: Readonly<Partial<Record<GeneralImageMethodRecipeCheck['metric'], number>>> = {
  'subject-position': 0.025, 'subject-fill': 0.04, 'background-evenness': 4, 'background-residual': 4, 'source-preservation': 0,
};

function authoringSchema(catalog: MethodAuthoringCatalog): Record<string, unknown> {
  const schema = JSON.parse(JSON.stringify(METHOD_AUTHORING_SCHEMA)) as { properties: Record<string, unknown> };
  const exact = (value: unknown): Record<string, unknown> => {
    if (Array.isArray(value)) return { type: 'array', minItems: value.length, maxItems: value.length, items: value.length ? { anyOf: value.map(exact) } : { type: 'string' } };
    if (value !== null && typeof value === 'object') return object(Object.fromEntries(Object.entries(value).map(([key, v]) => [key, exact(v)])));
    return { type: value === null ? 'null' : typeof value, enum: [value] };
  };
  const artifact = schema.properties.artifact as { properties: Record<string, unknown>; required: string[] };
  artifact.properties.capabilityRevision = exact(catalog.revision);
  // Strict structured output needs every property required, so "no prompt" is spelled null and dropped on parse.
  artifact.properties.subjectPrompt = catalog.proofMode === 'browser'
    ? { type: 'null' }
    : { anyOf: [{ ...METHOD_SUBJECT_PROMPT_SCHEMA }, { type: 'null' }] };
  if (catalog.proofMode === 'browser') artifact.properties.limits = exact(catalog.limits);
  if (!artifact.required.includes('subjectPrompt')) artifact.required.push('subjectPrompt');
  for (const [field, identityKey, installed] of [
    ['helpers', 'op', catalog.helpers], ['checks', 'metric', catalog.checks],
  ] as const) {
    const list = artifact.properties[field] as { items: { anyOf: Array<{ properties: Record<string, unknown> }> } };
    list.items.anyOf = list.items.anyOf.flatMap(variant => {
      const id = (variant.properties[identityKey] as { enum?: string[] } | undefined)?.enum?.[0];
      const identity = installed.find(entry => ('op' in entry ? entry.op : entry.metric) === id);
      if (!identity) return [];
      const properties: Record<string, unknown> = { ...variant.properties, revision: exact(identity.revision), digest: exact(identity.digest) };
      if ('metric' in identity) {
        if (catalog.requiredChecks.includes(identity.metric)) properties.required = exact(true);
        if (identity.metric === 'source-preservation') properties.maximum = exact(0);
        else if (catalog.proofMode === 'browser') {
          const maximum = BROWSER_CHECK_MAXIMUMS[identity.metric];
          if (maximum !== undefined) properties['tolerance' in properties ? 'tolerance' : 'maximum'] = { type: 'number', minimum: 0, maximum };
        }
      }
      return [{ ...variant, properties }];
    });
  }
  // The stored recipe grammar has optional fields; this authoring grammar advertises only host-supported exact steps.
  artifact.properties.recipe = object({ id: string(80), name: string(80), description: string(500), loop: { type: 'string', enum: ['social-variants', 'product-cleanup', 'thumbnail-cover', 'watermark-branding', 'proofing-handoff'] }, tags: { type: 'array', maxItems: 32, items: string(80) }, steps: { type: 'array', minItems: 1, maxItems: catalog.limits.steps, items: catalog.recipeSteps.length ? { anyOf: catalog.recipeSteps.map(exact) } : { type: 'string', enum: ['unavailable'] }, ...(catalog.recipeSteps.length ? {} : { maxItems: 0 }) } });
  return schema as unknown as Record<string, unknown>;
}
const AUTHORING_HELPER_DESCRIPTIONS = {
  ...LOCAL_METHOD_HELPER_DESCRIPTIONS,
  shadow: 'Retain grounded contact shadow or remove it.',
  'reference-tone': 'Frozen comparable-product or neutral-reference target with source-bound evidence and bounded effect nodes.',
};
const BASE_AUTHORING_INSTRUCTIONS = 'Author a reusable device-local project method from only the admitted samples, request and references. Return one general-image-method-v6 JSON definition matching the schema. Use only the exact host catalog helper/check identities, supported fixed recipe steps and limits. Include all required checks as required:true. Never invent a capability, code, executable expression, proof, receipt, publication or provider action. No image generation. Preserve tone without comparable same-product or neutral reference evidence. Explain applicability and exclusions honestly; unseen targets have not been inspected. Use subject-evidence, frame-subject (margin 0.1 means 80% limiting-axis fill), background-fill and shadow for white studio editing. The targetProfile sets exact output dimensions and background; reference-tone additionally requires the supplied frozen comparable reference profile and fresh evidence on each source. For white studio editing require subject-position, subject-fill, background-evenness and background-residual checks; reference-tone also requires tone-clipping. Required evidence failures return needs-check locally. The embedded recipe needs a host-supported fixed step; fit-to-window only changes the view, while the helpers perform the edits. Do not substitute measurement-only review for requested edits the catalog supports. The proposal grants no execution, saving or publication authority.';

export const METHOD_AUTHORING_INSTRUCTIONS = `${BASE_AUTHORING_INSTRUCTIONS} Set artifact.subjectPrompt to one short noun phrase naming the product every sample shows (for example bottle, sneaker, handbag) so the local segmenter can find it on a busy background; use null when the samples show different kinds of product. Never name a person or an animal.`;

/** Every adapter rechecks the exact disclosed copies before a count, generation or CLI image argument. */
export function prepareMethodAuthoringContract(admission: MethodAuthoringAdmission, images: readonly MethodAuthoringImage[], stage: MethodAuthoringStage) {
  admit(admission);
  if (!['preflight', 'generation'].includes(stage) && stage !== admission.recipient) throw new Error('Authoring recipient changed.');
  if (canonical(images) !== canonical(admission.samples)) throw new Error('Only the exact admitted sample copies may leave the device.');
  return {
    instructions: admission.catalog.proofMode === 'browser'
      ? `${BASE_AUTHORING_INSTRUCTIONS} Browser sample proof uses source alpha or local classical subject separation. Set subjectPrompt to null. Use the exact installed resource limits because proof reads the full-resolution originals.`
      : METHOD_AUTHORING_INSTRUCTIONS,
    schema: authoringSchema(admission.catalog),
    metadata: canonical({ operation: 'author-project-method', request: admission.request, references: admission.references, catalog: admission.catalog,
      helperUsage: Object.fromEntries(admission.catalog.helpers.map(h => [h.op, admission.catalog.proofMode === 'browser' && h.op === 'subject-evidence'
        ? 'Source alpha or bounded on-device studio and busy-scene separation. An uncertain or clipped subject needs a check.' : AUTHORING_HELPER_DESCRIPTIONS[h.op]])), imageGeneration: false }),
    images: copy(images),
  };
}

export function projectMethodAuthoringImages(admission: MethodAuthoringAdmission, images: readonly MethodAuthoringImage[], stage: MethodAuthoringRecipient) {
  if (stage !== admission.recipient) throw new Error('Authoring recipient changed.');
  const contract = prepareMethodAuthoringContract(admission, images, stage);
  return {
    prompt: [contract.instructions, contract.metadata, canonical(contract.images.map(({ dataUrl: _data, ...metadata }) => metadata))].join('\n'),
    schemaText: canonical(contract.schema),
    images: contract.images.map((image, index) => ({
      name: codexImageName(index + 1, image.dataUrl.startsWith('data:image/jpeg') ? 'jpg' : 'png'),
      bytes: Buffer.from(image.dataUrl.split(',')[1]!, 'base64'),
    })),
  };
}

export class MethodAuthoringProposalRejected extends Error {}
export class MethodAuthoringCapExceeded extends Error {}
export class MethodAuthoringBeforePaidDispatch extends Error {
  constructor(message: string, readonly capExceeded = false) { super(message); }
}

export function validateAuthoredMethod(raw: unknown, admission: MethodAuthoringAdmission): Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }> {
  const method = parseStoredGeneralImageMethodDefinition(raw);
  if (!method || method.schema !== 'general-image-method-v6') throw new MethodAuthoringProposalRejected('Invalid authored recipe method.');
  const artifact = method.artifact, catalog = admission.catalog;
  if (catalog.proofMode === 'browser' && (artifact.subjectPrompt || canonical(artifact.limits) !== canonical(catalog.limits) || artifact.checks.some(check => {
    const maximum = BROWSER_CHECK_MAXIMUMS[check.metric];
    if (maximum === undefined) return false;
    const threshold = 'maximum' in check ? check.maximum : 'tolerance' in check ? check.tolerance : null;
    return typeof threshold !== 'number' || threshold > maximum;
  }))) throw new MethodAuthoringProposalRejected('Authored method exceeds the browser proof limits.');
  const requiredChecks = new Set(catalog.requiredChecks);
  if (artifact.helpers.some(h => h.op === 'frame-subject')) { requiredChecks.add('subject-position'); requiredChecks.add('subject-fill'); }
  if (artifact.helpers.some(h => h.op === 'background-fill')) { requiredChecks.add('background-evenness'); requiredChecks.add('background-residual'); }
  if (artifact.helpers.some(h => h.op === 'reference-tone')) requiredChecks.add('tone-clipping');
  const missing = [...requiredChecks].filter(metric => !artifact.checks.some(c => c.metric === metric && c.required));
  if (missing.length) throw new MethodAuthoringProposalRejected(`Authored method omitted required checks (${missing.join(', ')}).`);
  if (artifact.checks.some(check => check.metric === 'source-preservation' && check.maximum !== 0)) {
    throw new MethodAuthoringProposalRejected('Authored method must use an exact source-preservation check.');
  }
  if (artifact.targetProfile.shadow === 'add'
    || (artifact.targetProfile.tone.mode === 'reference' ? !catalog.referenceProfile || artifact.referenceProfileDigest !== catalog.referenceProfile.digest || canonical(artifact.targetProfile.tone) !== canonical(catalog.referenceProfile.tone) : artifact.referenceProfileDigest !== null)
    || artifact.capabilityRevision !== catalog.revision
    || artifact.helpers.some(h => (h.op === 'frame-subject' && h.edgeClipped !== undefined)
      || !catalog.helpers.some(c => c.op === h.op && c.revision === h.revision && c.digest === h.digest))
    || artifact.checks.some(h => !catalog.checks.some(c => c.metric === h.metric && c.revision === h.revision && c.digest === h.digest))
    || (Object.keys(catalog.limits) as Array<keyof typeof catalog.limits>).some(key => artifact.limits[key] > catalog.limits[key])
    || artifact.recipe.steps.some(step => !catalog.recipeSteps.some(allowed => canonical(step) === canonical(allowed)))) throw new MethodAuthoringProposalRejected('Authored method exceeds the actual local capability catalog.');
  return method;
}

export interface MethodAuthorCall {
  readonly ordinal: number;
  model: string;
  readonly reservedMicros: number;
  status: 'reserved' | 'actual' | 'uncertain';
  chargedMicros: number;
  /** Named for every author other than OpenAI, whose records keep the shape they always had. */
  recipient?: MethodAuthoringRecipient;
  contractDigest?: string;
  usage?: MethodAuthorUsage;
}
export interface MethodAuthorUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens?: number;
  readonly cacheWriteTokens?: number;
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
  dispatch(admission: MethodAuthoringAdmission, images: readonly MethodAuthoringImage[], signal: AbortSignal, onPaidDispatch?: () => Promise<void>): Promise<{ method: unknown; actualMicros: number | null; exceededTokenLimits?: boolean; model?: string; usage?: MethodAuthorUsage }>;
}
/** Persist the reservation before the first outbound byte. Uncertain work cannot be replayed on reload. */
export function createMethodAuthoringRun(input: MethodAuthoringAdmission, options: { persist: (ledger: MethodAuthorLedger) => Promise<void>; ledger?: MethodAuthorLedger; observeProposal?: (proposal: unknown, ordinal: number) => Promise<void> }) {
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
    async call(author: MethodAuthorTransport, images: readonly MethodAuthoringImage[], signal: AbortSignal, onPaidDispatch?: () => Promise<void>) {
      const contract = prepareMethodAuthoringContract(admission, images, 'preflight');
      signal.throwIfAborted();
      if (busy || ledger.halted || ledger.calls.length >= METHOD_AUTHORING_LIMITS.calls) throw new Error('The authoring call cap is reached or the run is stopped.');
      if (author.recipient !== admission.recipient || !count(author.reserveMicros, admission.capMicros)
        || ledger.calls.reduce((n, c) => n + c.reservedMicros, 0) + author.reserveMicros > admission.capMicros
        || ledger.calls.reduce((n, c) => n + c.chargedMicros, 0) + author.reserveMicros > admission.capMicros) throw new MethodAuthoringCapExceeded('The authoring cost cap cannot cover another reservation.');
      busy = true;
      const call: MethodAuthorCall = { ordinal: ledger.calls.length + 1, model: author.model, reservedMicros: author.reserveMicros, chargedMicros: author.reserveMicros, status: 'reserved',
        ...(author.recipient === 'openai' ? {} : { recipient: author.recipient }), contractDigest: digest(contract) };
      ledger.calls.push(call);
      try {
        try {
          await options.persist(copy(ledger));
          signal.throwIfAborted();
        } catch {
          throw new MethodAuthoringBeforePaidDispatch('The authoring reservation could not be confirmed.');
        }
        const result = await author.dispatch(admission, copy(images), AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, admission.expiresAt - Date.now()))]), onPaidDispatch);
        if (result.model) call.model = result.model;
        if (result.usage) call.usage = copy(result.usage);
        const actual = result.actualMicros;
        if (actual !== null && Number.isSafeInteger(actual) && actual >= 0) { call.chargedMicros = actual; call.status = 'actual'; }
        else { call.status = 'uncertain'; ledger.halted = true; }
        if (call.chargedMicros > call.reservedMicros || result.exceededTokenLimits) ledger.halted = true;
        await options.persist(copy(ledger));
        if (call.chargedMicros > call.reservedMicros || result.exceededTokenLimits) throw new MethodAuthoringCapExceeded('Authoring cost or usage exceeds its limit.');
        if (ledger.halted) throw new Error('Authoring cost is uncertain.');
        signal.throwIfAborted();
        await options.observeProposal?.(result.method, call.ordinal);
        return validateAuthoredMethod(result.method, admission);
      } catch (error) {
        if (call.status === 'reserved') {
          if (error instanceof MethodAuthoringBeforePaidDispatch) { call.status = 'actual'; call.chargedMicros = 0; }
          else call.status = 'uncertain';
          ledger.halted = true;
        }
        try { await options.persist(copy(ledger)); } catch { ledger.halted = true; }
        throw error;
      } finally { busy = false; }
    },
  };
}
