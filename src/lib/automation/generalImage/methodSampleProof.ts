import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes, sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET } from './methodJsonBudgets';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { LOCAL_METHOD_CHECK_DESCRIPTIONS } from './methodLocalCatalog';
import { localMethodCatalogForArtifact } from './methodLocalCompatibility';
import { localMethodPlanPayload, type LocalMethodResult, type LocalMethodRunOptions, type LocalMethodSource } from './methodLocalRunner';
import { METHOD_MODEL_COPY, METHOD_CHECK_COPY } from './methodModelCopy';
import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from './methodTypes';

export interface MethodSampleWitness {
  readonly id: string;
  readonly sourceIdentity: string;
  readonly revision: string;
  readonly originalByteDigest: string;
  readonly pixelDigest: string;
  readonly width: number;
  readonly height: number;
  readonly decoder: string;
  readonly orientation: number;
  readonly profile: 'srgb';
  readonly originalProfile: string | null;
}
export interface MethodProofContext {
  readonly version: GeneralImageMethodVersion;
  readonly parameters: Readonly<Record<string, GeneralImageMethodScalar>>;
  readonly samples: readonly MethodSampleWitness[];
}
export interface MethodMeasurementView {
  readonly metric: string;
  readonly status: 'pass' | 'fail' | 'unavailable';
  readonly value: number | null;
  readonly reason: string | null;
}
export interface AcceptedSample {
  readonly sample: MethodSampleWitness;
  readonly candidateDigest: string;
  readonly planDigest: string;
  readonly checks: readonly MethodMeasurementView[];
}
export interface MethodSampleProof {
  readonly schema: 'general-image-method-sample-proof-v1';
  readonly methodId: string;
  readonly version: number;
  readonly methodContentDigest: string;
  readonly parentDigest: string | null;
  readonly parameters: Readonly<Record<string, GeneralImageMethodScalar>>;
  readonly invocationDigest: string;
  readonly catalogDigest: string;
  readonly trials: readonly AcceptedSample[];
}
export interface MethodSampleTrial {
  readonly sample: MethodSampleWitness;
  readonly result: LocalMethodResult;
}
const budget = GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET;
const json = (value: unknown) => canonicalStableJson(value, budget);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256;
const opaqueId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const issuedTrials = new WeakMap<MethodSampleTrial, string>();
const acceptedTrials = new WeakMap<MethodSampleTrial, string>();
const issuedProofs = new WeakMap<object, string>();
function freezeData<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freezeData); Object.freeze(value); }
  return value;
}

export function methodMeasurementView(value: unknown): MethodMeasurementView {
  const v = readExactDataRecord(value, { required: ['metric', 'status', 'value'], optional: ['reason', 'required'] });
  const metric = typeof v?.metric === 'string' ? v.metric : '';
  const measured = Object.hasOwn(LOCAL_METHOD_CHECK_DESCRIPTIONS, metric) && typeof v?.value === 'number' && Number.isFinite(v.value);
  return { metric, status: measured && (v?.status === 'pass' || v?.status === 'fail') ? v.status : 'unavailable',
    value: measured ? v!.value as number : null, reason: !measured ? 'measurement-unavailable' : typeof v?.reason === 'string' ? v.reason : null };
}
export function parseMethodSampleWitness(value: unknown): MethodSampleWitness | null {
  const v = readExactDataRecord(value, { required: ['id', 'sourceIdentity', 'revision', 'originalByteDigest', 'pixelDigest', 'width', 'height', 'decoder', 'orientation', 'profile', 'originalProfile'] });
  return v && opaqueId(v.id) && opaqueId(v.sourceIdentity) && text(v.revision) && hash(v.originalByteDigest) && hash(v.pixelDigest)
    && positive(v.width) && positive(v.height) && v.width * v.height <= 268435456 && text(v.decoder)
    && positive(v.orientation) && v.orientation <= 8 && v.profile === 'srgb' && (v.originalProfile === null || text(v.originalProfile))
    ? { id: v.id, sourceIdentity: v.sourceIdentity, revision: v.revision, originalByteDigest: v.originalByteDigest, pixelDigest: v.pixelDigest,
      width: v.width, height: v.height, decoder: v.decoder, orientation: v.orientation, profile: v.profile, originalProfile: v.originalProfile } : null;
}
export async function methodSampleWitness(id: string, source: LocalMethodSource): Promise<MethodSampleWitness | null> {
  return parseMethodSampleWitness({ id, sourceIdentity: source.identity, revision: source.revision, originalByteDigest: source.originalByteDigest,
    pixelDigest: await sha256Bytes(source.rgba), width: source.width, height: source.height, decoder: source.decoder,
    orientation: source.orientation, profile: source.profile, originalProfile: source.originalProfile ?? null });
}
function resolveParameters(version: GeneralImageMethodVersion, parameters: MethodProofContext['parameters']): Record<string, GeneralImageMethodScalar> | null {
  const v = readExactDataRecord(parameters, { required: [], optional: version.definition.parameters.map(p => p.name) });
  if (!v) return null;
  const resolved: Record<string, GeneralImageMethodScalar> = {};
  for (const p of version.definition.parameters) {
    const value = Object.hasOwn(v, p.name) ? v[p.name] : p.default;
    if (p.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) || value < p.min || value > p.max
      : p.type === 'boolean' ? typeof value !== 'boolean' : typeof value !== 'string' || value.length > p.maxLength) return null;
    resolved[p.name] = value as GeneralImageMethodScalar;
  }
  return resolved;
}
function validSamples(samples: readonly MethodSampleWitness[]): boolean {
  const list = readDenseDataArray(samples, 5);
  return !!list && list.length >= 3 && list.every(s => parseMethodSampleWitness(s)) && new Set(samples.map(s => s.id)).size === samples.length
    && new Set(samples.map(s => s.originalByteDigest)).size === samples.length;
}
function trialSnapshot(trial: MethodSampleTrial): string {
  return json({ sample: trial.sample, status: trial.result.status, receipt: trial.result.receipt });
}
/**
 * A hold found on the finished picture comes before any check is measured. The sample screens take a draft to mean that its
 * checks were measured: the card would list them in place of the reason (ProjectMethodProof.tsx) and the live preview would
 * show the picture as one that passed (ProjectMethodLiveStage.tsx). So a trial leaves that picture out.
 */
function withoutUnmeasuredDraft(result: LocalMethodResult): LocalMethodResult {
  return result.status === 'needs-check' && result.receipt.checks.every(check => check.status === 'unavailable')
    ? { status: result.status, receipt: result.receipt } : result;
}
/** Only this runner handoff can supply trials; plain JSON or a model assertion cannot accept a sample. */
export async function runMethodSampleTrial(version: GeneralImageMethodVersion, sample: MethodSampleWitness, source: LocalMethodSource,
  parameters: MethodProofContext['parameters'] = {}, options?: LocalMethodRunOptions): Promise<MethodSampleTrial | null> {
  const method = parseStoredGeneralImageMethodVersion(version);
  const witness = parseMethodSampleWitness(sample);
  const resolved = method && resolveParameters(method, parameters);
  if (!method || method.definition.schema !== 'general-image-method-v6' || !witness || !resolved
    || await digestGeneralImageMethodDefinition(method.definition) !== method.contentDigest
    || json(await methodSampleWitness(witness.id, source)) !== json(witness)) return null;
  const { runLocalMethod } = await import('./methodLocalRunner');
  const result = withoutUnmeasuredDraft(await runLocalMethod(method.definition, source, resolved, undefined, options));
  const trial = Object.freeze({ sample: freezeData(witness), result });
  issuedTrials.set(trial, trialSnapshot(trial));
  return trial;
}
/**
 * Admits a trial that `runMethodSampleTrial` produced in a worker. The reply is untrusted: every digest acceptance relies on
 * is recomputed here from the returned bytes against the page's own Look, parameters, witness and source, and only a result
 * shape the in-thread runner can produce is admitted. Registration is the last step, so a refused or abandoned reply is
 * never issued and `acceptMethodSampleTrial` keeps refusing it.
 */
export async function admitWorkerMethodSampleTrial(version: GeneralImageMethodVersion, sample: MethodSampleWitness, source: LocalMethodSource,
  parameters: MethodProofContext['parameters'], reply: unknown): Promise<MethodSampleTrial | null> {
  try {
    const method = parseStoredGeneralImageMethodVersion(version);
    const witness = parseMethodSampleWitness(sample);
    const resolved = method && resolveParameters(method, parameters);
    const trial = reply as MethodSampleTrial;
    const result = trial?.result;
    const receipt = result?.receipt;
    if (!method || method.definition.schema !== 'general-image-method-v6' || !witness || !resolved || !receipt
      || json(trial.sample) !== json(witness) || receipt.pixelDigest !== witness.pixelDigest
      || !Array.isArray(receipt.failures) || !Array.isArray(receipt.checks)) return null;
    const { rgba: _rgba, evidence: _evidence, toneEvidence: _tone, markEvidence: _mark, ...sourceFields } = source;
    if (json(receipt.source) !== json(sourceFields)) return null;
    const methodDigest = method.contentDigest;
    const invocationDigest = await sha256Text(json(resolved));
    const catalog = await localMethodCatalogForArtifact(method.definition.artifact);
    const catalogDigest = catalog ? await sha256Text(json(catalog)) : null;
    if (await digestGeneralImageMethodDefinition(method.definition) !== methodDigest) return null;
    if (result.status === 'needs-check') {
      // In-thread refusals always name a failure; digests not reached yet stay null.
      if (!receipt.failures.length || (receipt.methodDigest !== null && receipt.methodDigest !== methodDigest)
        || (receipt.invocationDigest !== null && receipt.invocationDigest !== invocationDigest)
        || (receipt.catalogDigest !== null && receipt.catalogDigest !== catalogDigest)) return null;
    } else if (result.status === 'checks-passed') {
      const candidate = result.candidate;
      if (receipt.failures.length || !catalogDigest || receipt.methodDigest !== methodDigest || receipt.invocationDigest !== invocationDigest
        || receipt.catalogDigest !== catalogDigest || !candidate || !(candidate.mask instanceof Uint8Array)
        || !(candidate.preview?.rgba instanceof Uint8Array) || !(candidate.source?.rgba instanceof Uint8Array)
        || Boolean(candidate.logo) !== Boolean(receipt.logoDigest)) return null;
      if (candidate.logo && await sha256Bytes(candidate.logo.rgba) !== receipt.logoDigest) return null;
      const planJson = samplePlanJson(result, methodDigest);
      if (!planJson || await sha256Bytes(candidate.mask) !== receipt.maskDigest || await sha256Text(planJson) !== receipt.planDigest
        || await sha256Bytes(candidate.preview.rgba) !== receipt.outputPixelDigest
        || await sha256Bytes(candidate.source.rgba) !== witness.pixelDigest) return null;
    } else return null;
    const admitted = Object.freeze({ sample: freezeData(witness), result });
    issuedTrials.set(admitted, trialSnapshot(admitted));
    return admitted;
  } catch { return null; }
}
function samplePlanJson(result: Extract<LocalMethodResult, { status: 'checks-passed' }>, methodDigest: string | null) {
  const { candidate: c, receipt: r } = result;
  if (!r.derived) return null;
  return json(localMethodPlanPayload({ methodDigest, invocationDigest: r.invocationDigest, pixelDigest: r.pixelDigest,
    maskDigest: r.maskDigest, transform: c.transform, background: c.background, shadow: c.shadow, effects: c.effects, derived: r.derived,
    ...(c.logo && r.logoDigest ? { logo: { width: c.logo.width, height: c.logo.height, box: c.logo.box, rgbaDigest: r.logoDigest } } : {}) }));
}

/** Called by the person's acceptance action after inspecting this exact candidate. It publishes nothing. */
export async function acceptMethodSampleTrial(trial: MethodSampleTrial): Promise<boolean> {
  try {
    if (issuedTrials.get(trial) !== trialSnapshot(trial) || trial.result.status !== 'checks-passed') return false;
    const result = trial.result;
    const candidate = result.candidate;
    const maskDigest = await sha256Bytes(candidate.mask);
    if (Boolean(candidate.logo) !== Boolean(result.receipt.logoDigest)) return false;
    if (candidate.logo && await sha256Bytes(candidate.logo.rgba) !== result.receipt.logoDigest) return false;
    const planJson = samplePlanJson(result, result.receipt.methodDigest);
    if (!planJson || maskDigest !== result.receipt.maskDigest || result.receipt.pixelDigest !== trial.sample.pixelDigest
      || await sha256Text(planJson) !== result.receipt.planDigest) return false;
    if (await sha256Bytes(result.candidate.preview.rgba) !== result.receipt.outputPixelDigest
      || await sha256Bytes(result.candidate.source.rgba) !== trial.sample.pixelDigest
      || issuedTrials.get(trial) !== trialSnapshot(trial)) return false;
    acceptedTrials.set(trial, trialSnapshot(trial));
    return true;
  } catch { return false; }
}
export function parseStoredMethodSampleProof(value: unknown): MethodSampleProof | null {
  try {
    json(value);
    const v = readExactDataRecord(value, { required: ['schema', 'methodId', 'version', 'methodContentDigest', 'parentDigest', 'parameters', 'invocationDigest', 'catalogDigest', 'trials'] });
    const trials = v && readDenseDataArray(v.trials, 5);
    if (!v || v.schema !== 'general-image-method-sample-proof-v1' || !text(v.methodId) || !positive(v.version) || !hash(v.methodContentDigest)
      || !(v.parentDigest === null || hash(v.parentDigest)) || !hash(v.invocationDigest) || !hash(v.catalogDigest) || !trials || trials.length < 3) return null;
    const parameterKeys = v.parameters && typeof v.parameters === 'object' ? Object.getOwnPropertyNames(v.parameters) : [];
    const parameters = readExactDataRecord(v.parameters, { required: parameterKeys });
    if (!parameters || parameterKeys.length > 8 || Object.values(parameters).some(p => !['number', 'string', 'boolean'].includes(typeof p))) return null;
    for (const trial of trials) {
      const t = readExactDataRecord(trial, { required: ['sample', 'candidateDigest', 'planDigest', 'checks'] });
      const checks = t && readDenseDataArray(t.checks, 32);
      if (!t || !parseMethodSampleWitness(t.sample) || !hash(t.candidateDigest) || !hash(t.planDigest) || !checks?.length) return null;
      for (const check of checks) {
        const c = readExactDataRecord(check, { required: ['metric', 'status', 'value', 'reason'] });
        if (!c || !Object.hasOwn(LOCAL_METHOD_CHECK_DESCRIPTIONS, String(c.metric)) || json(methodMeasurementView(c)) !== json(c)) return null;
      }
    }
    const result = JSON.parse(json(value)) as MethodSampleProof;
    return validSamples(result.trials.map(t => t.sample)) ? result : null;
  } catch { return null; }
}
/** Stored proofs are evidence, not fresh acceptance authority. Old catalog identities remain readable. */
export async function verifyMethodSampleProof(version: GeneralImageMethodVersion, value: unknown, context?: MethodProofContext): Promise<boolean> {
  try {
    const proof = parseStoredMethodSampleProof(value);
    const method = parseStoredGeneralImageMethodVersion(version);
    if (!proof || !method || method.definition.schema !== 'general-image-method-v6' || proof.methodId !== method.methodId || proof.version !== method.version
      || proof.methodContentDigest !== method.contentDigest || proof.parentDigest !== method.parentDigest
      || await digestGeneralImageMethodDefinition(method.definition) !== method.contentDigest) return false;
    const parameters = resolveParameters(method, proof.parameters);
    if (!parameters || json(parameters) !== json(proof.parameters) || await sha256Text(json(parameters)) !== proof.invocationDigest) return false;
    for (const trial of proof.trials) {
      if (trial.checks.length !== method.definition.artifact.checks.length) return false;
      for (const [index, check] of method.definition.artifact.checks.entries()) {
        const result = trial.checks[index];
        if (!result || result.metric !== check.metric || check.required && result.status !== 'pass') return false;
        const binding = 'maximum' in check ? check.maximum : 'tolerance' in check ? check.tolerance : 0;
        const threshold = typeof binding === 'number' ? binding : parameters[binding.parameter];
        if (result.status !== 'unavailable' && (typeof threshold !== 'number' || result.value === null
          || result.status !== (result.value <= threshold ? 'pass' : 'fail'))) return false;
      }
    }
    if (context) {
      const catalog = await localMethodCatalogForArtifact(method.definition.artifact);
      if (!catalog || json(context.version) !== json(method) || !validSamples(context.samples) || json(resolveParameters(method, context.parameters)) !== json(parameters)
        || json(context.samples) !== json(proof.trials.map(t => t.sample)) || await sha256Text(json(catalog)) !== proof.catalogDigest) return false;
    }
    return true;
  } catch { return false; }
}
export async function createMethodSampleProof(context: MethodProofContext, trials: readonly MethodSampleTrial[]): Promise<MethodSampleProof | null> {
  return (await issueMethodSampleProof(context, trials))?.proof ?? null;
}

/** A name changes the stored digest, but only the name can change when carrying accepted sample results forward. */
export async function nameMethodSampleProof(context: MethodProofContext, trials: readonly MethodSampleTrial[], name: string) {
  if (!name.trim()) return null;
  return issueMethodSampleProof(context, trials, name.trim());
}

async function issueMethodSampleProof(context: MethodProofContext, trials: readonly MethodSampleTrial[], name?: string) {
  try {
    const contextBytes = json(context);
    const snapshot = JSON.parse(contextBytes) as MethodProofContext;
    const version = parseStoredGeneralImageMethodVersion(snapshot.version);
    const parameters = version && resolveParameters(version, snapshot.parameters);
    if (!version || version.definition.schema !== 'general-image-method-v6' || !parameters || !validSamples(context.samples) || trials.length !== context.samples.length) return null;
    const catalog = await localMethodCatalogForArtifact(version.definition.artifact);
    if (!catalog) return null;
    const catalogDigest = await sha256Text(json(catalog));
    const invocationDigest = await sha256Text(json(parameters));
    const named = name !== undefined && name !== version.definition.name ? { ...version,
      definition: { ...version.definition, name } } : version;
    const contentDigest = named === version ? version.contentDigest : await digestGeneralImageMethodDefinition(named.definition);
    const finalContext: MethodProofContext = { ...snapshot, version: { ...named, contentDigest } };
    const accepted: AcceptedSample[] = [];
    for (const [index, trial] of trials.entries()) {
      const r = trial.result.receipt;
      if (acceptedTrials.get(trial) !== trialSnapshot(trial) || trial.result.status !== 'checks-passed' || json(trial.sample) !== json(context.samples[index])
        || r.methodDigest !== version.contentDigest || r.invocationDigest !== invocationDigest || r.catalogDigest !== catalogDigest
        || r.pixelDigest !== trial.sample.pixelDigest || !hash(r.outputPixelDigest) || !hash(r.planDigest)) return null;
      // The accepted receipt authenticates the original plan before it is bound to the new name.
      let planDigest = r.planDigest;
      if (named !== version) {
        const originalPlan = samplePlanJson(trial.result, version.contentDigest);
        const renamedPlan = samplePlanJson(trial.result, contentDigest);
        if (!originalPlan || !renamedPlan) return null;
        const [original, renamed] = await Promise.all([sha256Text(originalPlan), sha256Text(renamedPlan)]);
        if (original !== r.planDigest || acceptedTrials.get(trial) !== trialSnapshot(trial)) return null;
        planDigest = renamed;
      }
      accepted.push({ sample: trial.sample, candidateDigest: r.outputPixelDigest, planDigest, checks: r.checks.map(methodMeasurementView) });
    }
    const proof = parseStoredMethodSampleProof({ schema: 'general-image-method-sample-proof-v1', methodId: version.methodId, version: version.version,
      methodContentDigest: contentDigest, parentDigest: version.parentDigest, parameters, invocationDigest, catalogDigest, trials: accepted });
    if (!proof || !await verifyMethodSampleProof(finalContext.version, proof, finalContext) || json(context) !== contextBytes) return null;
    freezeData(proof); issuedProofs.set(proof, json(proof));
    return { context: finalContext, proof };
  } catch { return null; }
}
export function isIssuedMethodSampleProof(value: unknown): value is MethodSampleProof {
  try { return !!value && typeof value === 'object' && issuedProofs.get(value) === json(value); } catch { return false; }
}

export interface MethodSampleTrialView {
  readonly sampleId: string;
  readonly accepted: boolean;
  readonly canAccept: boolean;
  readonly status: 'checks-passed' | 'needs-check';
  readonly message: string;
  readonly checks: readonly (MethodMeasurementView & Readonly<{ label: string; statusLabel: string }>)[];
}
export function methodSampleTrialView(trial: MethodSampleTrial): MethodSampleTrialView {
  let current = false;
  try { current = issuedTrials.get(trial) === trialSnapshot(trial); } catch { /* Changed receipts cannot retain acceptance. */ }
  const canAccept = current && trial.result.status === 'checks-passed';
  return { sampleId: trial.sample.id, accepted: canAccept && acceptedTrials.get(trial) === issuedTrials.get(trial), canAccept,
    status: canAccept ? 'checks-passed' : 'needs-check', message: canAccept ? METHOD_MODEL_COPY.checksPassed : METHOD_MODEL_COPY.needsCheck,
    checks: trial.result.receipt.checks.map(value => {
      const check = methodMeasurementView(value);
      const label = Object.hasOwn(METHOD_CHECK_COPY, check.metric) ? METHOD_CHECK_COPY[check.metric as keyof typeof METHOD_CHECK_COPY] : METHOD_MODEL_COPY.unavailable;
      return { ...check, label, statusLabel: check.status === 'unavailable' ? METHOD_MODEL_COPY.unavailable
        : check.status === 'pass' ? METHOD_MODEL_COPY.checksPassed : METHOD_MODEL_COPY.needsCheck };
    }) };
}
