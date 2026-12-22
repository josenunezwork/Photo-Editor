import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { runRoleProgramPhoto, type RunRoleProgramPhotoInput } from './catalogueLayerRunner';
import { isCpuAdjustmentOp } from './cpuAdjustmentOps';
import type { Raster } from './layerProgramTypes';
import { digestRoleProgram, parseRoleProgram, partToSymbolicRole, RECORDED_HOLD_ONE_TEMPLATE_ID } from './roleProgram';
import type { CataloguePhotoMeasurement, RoleMatteExpr, RoleProgram } from './roleProgramTypes';

const PROOF_SCHEMA = 'project-role-method-proof-v1';
export const ROLE_METHOD_SCHEMA = 'project-role-method-v1';
export const MAX_ROLE_METHOD_PHOTOS = 300;
const MAX_SAMPLES = 3;
const METHOD_BUDGET = { maxDepth: 24, maxNodes: 4_200, maxStringCodeUnits: 120_000, maxUtf8Bytes: 250_000 };
const digestPattern = /^[a-f0-9]{64}$/;
const metricFloors = {
  fill: 0.025, centerX: 0.025, centerY: 0.025,
  backgroundResidualRms: 2, exposureLog2: 0.35, cornerMarkResidual: 0.015,
} as const;
type Metric = keyof typeof metricFloors;
type Metrics = Readonly<Partial<Record<Metric, number>>>;
type SampleEvidence = Readonly<{ photoId: string; sourceDigest: string; outputDigest: string; metrics: Metrics }>;

export interface ProjectRoleMethodProof {
  readonly schema: typeof PROOF_SCHEMA;
  readonly programDigest: string;
  readonly samples: readonly SampleEvidence[];
  readonly digest: string;
}

export interface ProjectRoleMethod {
  readonly schema: typeof ROLE_METHOD_SCHEMA;
  readonly methodId: string;
  readonly version: number;
  readonly parentDigest: string | null;
  readonly contentDigest: string;
  readonly program: RoleProgram;
  readonly proof: ProjectRoleMethodProof;
}

export interface ProjectRoleConfidence {
  readonly tier: 'auto-pass' | 'review-warn' | 'escalate';
  readonly score: number;
  readonly reasons: readonly string[];
  readonly metrics: Metrics;
}

type PhotoInput = Omit<RunRoleProgramPhotoInput, 'template' | 'target' | 'parameters' | 'cache' | 'sourceSha256'> & {
  readonly peopleChecked?: 'clear' | 'detected';
};
export type ProjectRolePhoto =
  | Readonly<{ photoId: string; confidence: ProjectRoleConfidence; raster: Raster; sourceDigest: string; outputDigest: string }>
  | Readonly<{ photoId: string; confidence: ProjectRoleConfidence; raster: null }>;

const issuedPhotos = new WeakMap<ProjectRolePhoto, Readonly<{ evidence: SampleEvidence; programDigest: string }>>();
const issuedMethods = new WeakSet<ProjectRoleMethod>();
const keys = Object.keys(metricFloors) as Metric[];
const isDigest = (value: unknown): value is string => typeof value === 'string' && digestPattern.test(value);

function refersTo(matte: RoleMatteExpr, role: string): boolean {
  if ('role' in matte) return matte.role === role;
  if ('part' in matte) return matte.part === role || (role === 'subject' && partToSymbolicRole(matte.part) === role);
  if ('union' in matte) return matte.union.some(item => refersTo(item, role));
  if ('intersect' in matte) return matte.intersect.some(item => refersTo(item, role));
  if ('minus' in matte) return matte.minus.some(item => refersTo(item, role));
  if ('ring' in matte) return refersTo(matte.ring, role);
  if ('holesOf' in matte) return refersTo(matte.holesOf, role);
  if ('box' in matte) return matte.of !== undefined && refersTo(matte.of, role);
  return refersTo(matte.not, role);
}

function relevantMetrics(program: RoleProgram): readonly Metric[] {
  const layers = [...program.pre, ...program.post];
  const frame = program.reframe?.kind === 'frame' && program.reframe.subject !== undefined ? program.reframe : undefined;
  const measured: Metric[] = [];
  if (frame) measured.push('fill', 'centerX', 'centerY');
  if (frame && Array.isArray(frame.padding) || layers.some(layer => layer.kind === 'patch' && 'fill' in layer.source
    && refersTo(layer.where, 'backdrop'))) measured.push('backgroundResidualRms');
  if (layers.some(layer => layer.kind === 'adjust' && (layer.node.type === 'exposure' || layer.toneSync))) measured.push('exposureLog2');
  if (program.policies.logos === 'remove' || program.policies.logos === 'replace') measured.push('cornerMarkResidual');
  return measured;
}

function collectMetrics(program: RoleProgram, measurement: CataloguePhotoMeasurement): Metrics {
  const values = { ...measurement, centerX: measurement.center?.[0], centerY: measurement.center?.[1] };
  const metrics: Partial<Record<Metric, number>> = {};
  for (const key of relevantMetrics(program)) {
    const value = values[key];
    if (typeof value === 'number' && Number.isFinite(value)) metrics[key] = value;
  }
  return Object.freeze(metrics);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * `ignore` names metrics the run sets on purpose: with a set summary, Match brightness pulls exposure to the run's
 * median, so the samples' exposure range (rendered without one) says nothing about whether the photo is right.
 */
export function scoreProjectRolePhoto(metrics: Metrics, proof: ProjectRoleMethodProof,
  ignore: readonly Metric[] = []): ProjectRoleConfidence {
  const reasons: string[] = [];
  let distance = 0;
  for (const key of keys) {
    if (ignore.includes(key)) continue;
    const approved = proof.samples.flatMap(sample => sample.metrics[key] ?? []);
    if (approved.length === 0) continue;
    const value = metrics[key];
    if (value === undefined) {
      reasons.push(`measurement-missing:${key}`);
      distance = Math.max(distance, 2);
      continue;
    }
    const center = median(approved);
    const mad = median(approved.map(point => Math.abs(point - center)));
    const margin = Math.max(metricFloors[key], 2.5 * mad);
    const low = Math.min(...approved);
    const high = Math.max(...approved);
    const delta = key === 'backgroundResidualRms' || key === 'cornerMarkResidual'
      ? Math.max(0, value - high)
      : Math.max(low - value, value - high, 0);
    const deviation = delta / margin;
    distance = Math.max(distance, deviation);
    if (deviation > 1) reasons.push(`outside-approved-range:${key}`);
  }
  return Object.freeze({ tier: reasons.length ? 'review-warn' : 'auto-pass',
    score: Number((1 / (1 + distance)).toFixed(3)), reasons: Object.freeze(reasons), metrics });
}

type ProgramLayer = RoleProgram['pre'][number] | RoleProgram['post'][number];

/** Plain means the full move lands: an exposure node, no fade, no disabled slot, no protect, no black level, the whole subject only. */
function plain(layer: ProgramLayer | undefined): boolean {
  if (!layer || layer.kind !== 'adjust' || layer.node.type !== 'exposure' || layer.protect) return false;
  if ((layer.node.opacity !== undefined && layer.node.opacity !== 1) || layer.node.enabled === false) return false;
  const params = layer.node.params as Readonly<Record<string, unknown>>;
  const where = layer.where as Readonly<Record<string, unknown>> | undefined;
  // `selection: 'one'` (recorder's one-product wording) and `'all'` still name the whole subject.
  return !params.blackLevel && !!where && where.role === 'subject'
    && Object.keys(where).every(key => key === 'role' || (key === 'selection' && (where.selection === 'one' || where.selection === 'all')));
}

/**
 * The set-median check is supported only when every exposure it must predict is exact: one set-median layer that is a
 * plain exposure node, and every other layer a plain exposure lift (no other adjust type, no patch). Anything else holds
 * every row: estimating an expected exposure for unusual programs has failed open more than once.
 */
function setMedianCheckSupported(program: RoleProgram): boolean {
  const layers: readonly ProgramLayer[] = [...program.pre, ...program.post];
  const syncs = layers.filter(layer => layer.kind === 'adjust' && layer.toneSync);
  if (syncs.length !== 1 || syncs[0]!.kind !== 'adjust' || syncs[0]!.toneSync?.mode !== 'set-median' || !plain(syncs[0])) return false;
  return layers.every(layer => layer === syncs[0] || plain(layer));
}

/**
 * When a layer matches brightness to the run's median, the samples' exposure range (rendered without one) no longer
 * applies. For a supported program (see `setMedianCheckSupported`) the deviation is judged at that layer: the subject
 * exposure it leaves (source plus its capped move) against the run median, and the measured output against the median
 * plus the plain lifts. Any other program with a set-median layer holds every row. Without such a layer, or without a
 * median, the recorded range check stands.
 */
function scoreAgainstRun(program: RoleProgram, metrics: Metrics, proof: ProjectRoleMethodProof,
  runMedian: number | undefined, atLayer: readonly number[] | undefined): ProjectRoleConfidence {
  const matchesSet = runMedian !== undefined && Number.isFinite(runMedian) && [...program.pre, ...program.post]
    .some(layer => layer.kind === 'adjust' && layer.toneSync?.mode === 'set-median');
  if (!matchesSet) return scoreProjectRolePhoto(metrics, proof);
  const base = scoreProjectRolePhoto(metrics, proof, ['exposureLog2']);
  if (!setMedianCheckSupported(program)) {
    return Object.freeze({ tier: 'review-warn', score: Number(Math.min(base.score, 1 / 3).toFixed(3)),
      reasons: Object.freeze([...base.reasons, 'tone-check-unsupported']), metrics });
  }
  const measured = atLayer?.length ? atLayer : undefined;
  const predicted = measured
    ? Math.max(...measured.map(value => Math.abs(value - runMedian))) / metricFloors.exposureLog2 : 2;
  const deviation = Math.max(predicted, measuredDeviation(program, metrics.exposureLog2, runMedian));
  const reason = measured ? 'outside-set-median:exposureLog2' : 'measurement-missing:exposureLog2';
  if (deviation <= 1) return base;
  const distance = Math.max(1 / base.score - 1, deviation);
  return Object.freeze({ tier: 'review-warn', score: Number((1 / (1 + distance)).toFixed(3)),
    reasons: Object.freeze([...base.reasons, reason]), metrics });
}

/**
 * The predicted check above trusts the compiled move; this one checks the render of a supported program. The measured
 * output exposure must sit within the floor of the run median plus the fixed exposure of the plain lifts before or
 * after the set-median layer (the move is computed from the source, so a lift before it stays in the output too).
 * Missing output measurement holds.
 */
function measuredDeviation(program: RoleProgram, output: number | undefined, runMedian: number): number {
  if (output === undefined || !Number.isFinite(output)) return 2;
  const offset = [...program.pre, ...program.post]
    .reduce((sum, layer) => sum + (layer.kind !== 'adjust' || layer.toneSync ? 0
      : Number((layer.node.params as Readonly<Record<string, unknown>>).exposure) || 0), 0);
  return Math.abs(output - (runMedian + offset)) / metricFloors.exposureLog2;
}

export function holdProjectRolePhoto(photoId: string, reasons: readonly string[], metrics: Metrics = {}): ProjectRolePhoto {
  return Object.freeze({ photoId, raster: null, confidence: Object.freeze({
    tier: 'escalate' as const, score: 0, reasons: Object.freeze([...reasons]), metrics,
  }) });
}

export function projectRoleProgram(value: unknown): RoleProgram | null {
  const program = parseRoleProgram(value, { bindRememberedGeometry: true });
  if (!program || (!program.pre.length && !program.post.length && !program.reframe)) return null;
  // A framed method is checked per stage (`pre` on the source grid, `post` on the output grid); without a frame,
  // `post` layers would share the source grid with `pre` and have no stage boundary to check against.
  if (program.post.length && !program.reframe) return null;
  // A set-median tone sync is carried, not refused: each tone layer keeps its recorded adjustment and matches the set's
  // median exposure when the run supplies one (a single photo has no set, so it runs as recorded, as on Try on).
  return program;
}

/** A sample is approved at native size and binds the exact program, input and output that the person sees. */
export async function prepareProjectRoleSample(program: RoleProgram, input: PhotoInput): Promise<ProjectRolePhoto> {
  const valid = projectRoleProgram(program);
  if (!valid) return holdProjectRolePhoto(input.photoId, ['operation-not-supported']);
  const programDigest = await digestRoleProgram(valid);
  return renderProjectRolePhoto(valid, programDigest, input);
}

export async function runProjectRoleMethodPhoto(method: ProjectRoleMethod, input: PhotoInput): Promise<ProjectRolePhoto> {
  if (!issuedMethods.has(method)) return holdProjectRolePhoto(input.photoId, ['method-not-approved']);
  return renderProjectRolePhoto(method.program, method.proof.programDigest, input, method.proof);
}

async function renderProjectRolePhoto(program: RoleProgram, programDigest: string, input: PhotoInput, proof?: ProjectRoleMethodProof): Promise<ProjectRolePhoto> {
  // A program saved before the CPU path refused these ran without the step and said it was done.
  if ([...program.pre, ...program.post].some(layer => layer.kind === 'adjust' && !isCpuAdjustmentOp(layer.node.type))) {
    return holdProjectRolePhoto(input.photoId, ['operation-not-supported']);
  }
  if (input.peopleChecked === 'detected') return holdProjectRolePhoto(input.photoId, ['person-detected']);
  if (input.peopleChecked !== 'clear' && !input.personMask) return holdProjectRolePhoto(input.photoId, ['people-unchecked']);
  const result = await runRoleProgramPhoto({ ...input, template: program, strictProjectMethod: true });
  const m = result.measurement;
  const metrics = collectMetrics(program, m);
  const reasons: string[] = [];
  if (m.personDetected) reasons.push('person-detected');
  if (m.outsideMatteMaxDelta > 0) reasons.push('outside-matte-delta');
  if (result.degradations.length) reasons.push('operation-not-supported');
  const hasDoubt = (layerId: string) => result.verdict.doubts.some(doubt => doubt.layerId === layerId);
  let moreThanOneProduct = hasDoubt('more-than-one-product');
  // One count frame (rec-onejudge): a recorded "Only photos with one product" also counts on the judge frame Try on
  // and the per-photo runner count on, so a thin part lost there holds on all three. Rendering is unchanged.
  if (!moreThanOneProduct && program.templateId === RECORDED_HOLD_ONE_TEMPLATE_ID) {
    const { recordedJudgedProductsV1 } = await import('@/lib/automation/recorded/recordedRoleAtlas');
    moreThanOneProduct = (await recordedJudgedProductsV1(input.source)).count > 1;
  }
  if (moreThanOneProduct) reasons.push('more-than-one-product');
  if (hasDoubt('place-outside')) reasons.push('place-outside');
  if (hasDoubt('place-too-small')) reasons.push('place-too-small');
  if (hasDoubt('compile')) reasons.push('required-role-missing');
  const frame = result.program.reframe;
  const needsSubject = (frame?.kind === 'frame' && frame.subject) || [...program.pre, ...program.post].some(layer =>
    refersTo(layer.where, 'subject') || (layer.protect && refersTo(layer.protect, 'subject')));
  if (needsSubject && !m.subjectReliable && !moreThanOneProduct) reasons.push('subject-unreliable');
  if (hasDoubt('enlargement-limit')) reasons.push('enlargement-exceeded');
  if (!reasons.length && (m.outputWidth !== (frame?.width || m.width) || m.outputHeight !== (frame?.height || m.height))) {
    reasons.push('output-size-mismatch');
  }
  if (reasons.length === 0 && result.sourceSha256 === result.outputSha256
    && m.width === m.outputWidth && m.height === m.outputHeight) reasons.push('no-measured-change');
  if (reasons.length) return holdProjectRolePhoto(input.photoId, reasons, metrics);

  const confidence = proof ? scoreAgainstRun(program, metrics, proof, input.setSummary?.exposureLog2?.median,
    result.toneSyncExposureLog2)
    : Object.freeze({ tier: 'auto-pass' as const, score: 1, reasons: [], metrics });
  if (confidence.tier !== 'auto-pass') return Object.freeze({ photoId: input.photoId, confidence, raster: null });
  const bindRaster = (width: number, height: number, digest: string) =>
    sha256Text(`${width}x${height}:${digest}`, { domain: 'project-role-raster-v1' });
  const [sourceDigest, outputDigest] = await Promise.all([
    bindRaster(m.width, m.height, result.sourceSha256),
    bindRaster(m.outputWidth, m.outputHeight, result.outputSha256),
  ]);
  const photo = Object.freeze({ photoId: input.photoId, confidence, raster: result.raster, sourceDigest, outputDigest });
  if (!proof) issuedPhotos.set(photo, { programDigest, evidence: Object.freeze({ photoId: photo.photoId,
    sourceDigest: photo.sourceDigest, outputDigest: photo.outputDigest, metrics }) });
  return photo;
}

function freezeRecord<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeRecord(child);
    Object.freeze(value);
  }
  return value;
}

function hashRecord(record: object, domain: string): Promise<string> {
  return sha256Text(canonicalStableJson(record, METHOD_BUDGET), { domain });
}

async function issueMethod(body: Omit<ProjectRoleMethod, 'contentDigest'>): Promise<ProjectRoleMethod> {
  const method = freezeRecord({ ...body, contentDigest: await hashRecord(body, ROLE_METHOD_SCHEMA) });
  issuedMethods.add(method);
  return method;
}

export function isApprovedProjectRoleMethod(method: ProjectRoleMethod): boolean {
  return issuedMethods.has(method);
}

export async function synthesizeProjectRoleMethod(program: RoleProgram, approvals: readonly ProjectRolePhoto[],
  previous?: ProjectRoleMethod): Promise<ProjectRoleMethod | null> {
  const valid = projectRoleProgram(program);
  if (!valid || approvals.length < 1 || approvals.length > MAX_SAMPLES || (previous && !issuedMethods.has(previous))) return null;
  const programDigest = await digestRoleProgram(valid);
  const samples: SampleEvidence[] = [];
  for (const photo of approvals) {
    const binding = issuedPhotos.get(photo);
    if (!binding || binding.programDigest !== programDigest) return null;
    samples.push(binding.evidence);
  }
  if (new Set(samples.map(row => row.photoId)).size !== samples.length
    || new Set(samples.map(row => row.sourceDigest)).size !== samples.length) return null;
  const proofBody = { schema: PROOF_SCHEMA, programDigest, samples: Object.freeze(samples) } as const;
  const proof = Object.freeze({ ...proofBody, digest: await hashRecord(proofBody, PROOF_SCHEMA) });
  return issueMethod({ schema: ROLE_METHOD_SCHEMA, methodId: previous?.methodId ?? crypto.randomUUID(),
    version: previous ? previous.version + 1 : 1, parentDigest: previous?.contentDigest ?? null, program: valid, proof });
}

function parseSample(value: unknown): SampleEvidence | null {
  const sample = readExactDataRecord(value, { required: ['photoId', 'sourceDigest', 'outputDigest', 'metrics'] });
  if (!sample || typeof sample.photoId !== 'string' || !sample.photoId || sample.photoId.length > 512
    || !isDigest(sample.sourceDigest) || !isDigest(sample.outputDigest)) return null;
  const metrics = readExactDataRecord(sample.metrics, { required: [], optional: keys });
  if (!metrics || Object.values(metrics).some(value => typeof value !== 'number' || !Number.isFinite(value))) return null;
  return Object.freeze({ photoId: sample.photoId, sourceDigest: sample.sourceDigest, outputDigest: sample.outputDigest,
    metrics: Object.freeze(metrics as Metrics) });
}

/** Stored bytes must match both the approved evidence and the exact version before they may drive a new run. */
export async function readProjectRoleMethod(value: unknown): Promise<ProjectRoleMethod | null> {
  const raw = readExactDataRecord(value, { required: ['schema', 'methodId', 'version', 'parentDigest', 'contentDigest', 'program', 'proof'] });
  if (!raw || raw.schema !== ROLE_METHOD_SCHEMA || typeof raw.methodId !== 'string' || !/^[a-f0-9-]{36}$/.test(raw.methodId)
    || typeof raw.version !== 'number' || !Number.isSafeInteger(raw.version) || raw.version < 1
    || !(raw.version === 1 ? raw.parentDigest === null : isDigest(raw.parentDigest))
    || !isDigest(raw.contentDigest)) return null;
  const program = projectRoleProgram(raw.program);
  const proof = readExactDataRecord(raw.proof, { required: ['schema', 'programDigest', 'samples', 'digest'] });
  if (!program || !proof || proof.schema !== PROOF_SCHEMA || !isDigest(proof.digest)
    || await digestRoleProgram(program) !== proof.programDigest) return null;
  const samples = readDenseDataArray(proof.samples, MAX_SAMPLES)?.map(parseSample);
  if (!samples?.length || samples.some(sample => sample === null)) return null;
  const approved = samples as SampleEvidence[];
  if (new Set(approved.map(sample => sample.photoId)).size !== approved.length
    || new Set(approved.map(sample => sample.sourceDigest)).size !== approved.length) return null;
  const proofBody = { schema: PROOF_SCHEMA, programDigest: proof.programDigest as string, samples: Object.freeze(approved) } as const;
  if (await hashRecord(proofBody, PROOF_SCHEMA) !== proof.digest) return null;
  const method = await issueMethod({ schema: ROLE_METHOD_SCHEMA, methodId: raw.methodId, version: raw.version,
    parentDigest: raw.parentDigest as string | null, program, proof: Object.freeze({ ...proofBody, digest: proof.digest }) });
  return method.contentDigest === raw.contentDigest ? method : null;
}
