import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  digestAgentProcedureV3,
  parseAgentProcedureV3,
  type AgentProcedureV3,
  type AgentProcedureV3CallNode,
  type AgentProcedureV3Node,
} from '@/lib/automation/procedure/agentProcedureV3';
import { AGENT_LAYER_BLEND_MODE_IDS } from '@/lib/automation/agent/agentDocumentGraph';
import { AGENT_CAPABILITY_CATALOG_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';

export const PROCEDURE_SKILL_VERSION_SCHEMA = 1 as const;
export const MAX_PROCEDURE_SKILL_VERSION = 1_000_000;
export const OUTCOME_EXEMPLAR_SCHEMA = 1 as const;
export const AUTOMATION_MEMORY_META_SCHEMA = 1 as const;
export const OUTCOME_EXEMPLAR_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000;

export const PROCEDURE_SKILL_PARAMETER_FIELDS = ['visible', 'opacityBps', 'blendMode'] as const;
export type ProcedureSkillParameterField = (typeof PROCEDURE_SKILL_PARAMETER_FIELDS)[number];
export type ProcedureSkillParameterValueType = 'boolean' | 'basis-points' | 'blend-mode';

export interface ProcedureSkillParameterSlotV1 {
  readonly key: string;
  readonly label: string;
  /** Abstract Procedure node ID, never a bound editor layer/role ID. */
  readonly nodeId: string;
  readonly field: ProcedureSkillParameterField;
  readonly valueType: ProcedureSkillParameterValueType;
}

export interface ProcedureSkillVersionV1 {
  readonly schemaVersion: typeof PROCEDURE_SKILL_VERSION_SCHEMA;
  readonly kind: 'procedure-skill-version-v1';
  readonly skillId: string;
  readonly version: number;
  readonly createdAt: number;
  readonly artifactDigest: Sha256Hex;
  readonly sourceDigest: Sha256Hex;
  /** Canonical, parser-admitted source. It contains no runtime bindings. */
  readonly procedure: AgentProcedureV3;
  readonly parameters: readonly ProcedureSkillParameterSlotV1[];
}

export interface ProcedureSkillVersionDraftV1 {
  readonly skillId: string;
  readonly version: number;
  readonly createdAt?: number;
  readonly procedure: unknown;
  readonly parameters: unknown;
}

/** Source-only draft whose version is allocated atomically by the database. */
export interface ProcedureSkillNextVersionDraftV1 {
  readonly skillId: string;
  readonly createdAt?: number;
  readonly procedure: unknown;
  readonly parameters: unknown;
}

export const OUTCOME_TASK_PACKS = [
  'background-treatment',
  'general-layer-polish',
  'layer-harmonization',
  'portrait-polish',
  'product-cleanup',
  'social-export',
] as const;
export type OutcomeTaskPack = (typeof OUTCOME_TASK_PACKS)[number];
export const OUTCOME_ASSET_CLASSES = ['graphic', 'landscape', 'mixed', 'portrait', 'product', 'unknown'] as const;
export type OutcomeAssetClass = (typeof OUTCOME_ASSET_CLASSES)[number];
export const OUTCOME_EFFECTS = [
  'background-blur',
  'color',
  'composite',
  'contrast',
  'export',
  'exposure',
  'layer-properties',
  'subject-emphasis',
] as const;
export type OutcomeEffect = (typeof OUTCOME_EFFECTS)[number];
export type OutcomeComplexity = 'simple' | 'moderate' | 'complex';

export interface OutcomeTaskProfileV1 {
  readonly taskPack: OutcomeTaskPack;
  readonly assetClass: OutcomeAssetClass;
  readonly effects: readonly OutcomeEffect[];
  readonly complexity: OutcomeComplexity;
}

export interface OutcomeParameterValueV1 {
  readonly key: string;
  readonly value: boolean | number | string;
}

export const INTERACTIVE_OUTCOME_CAPABILITY_IDS = Object.freeze(
  AGENT_CAPABILITY_CATALOG_V1
    .filter((capability) => capability.availability === 'agent-run')
    .map((capability) => capability.id),
);

export const OUTCOME_ACTION_PROJECTIONS = [
  'canvas-resize',
  'effect-adjustment',
  'inspect',
  'layer-properties',
  'layer-stack',
  'layer-style',
  'layer-transform',
  'photo-action',
  'portable-look',
  'procedure-skill',
  'raster-flip',
  'selection',
  'text-create',
] as const;
export type OutcomeActionProjectionIdV1 = (typeof OUTCOME_ACTION_PROJECTIONS)[number];

export interface OutcomeActionProjectionV1 {
  readonly action: OutcomeActionProjectionIdV1;
  readonly parameters: readonly OutcomeParameterValueV1[];
}

export type OutcomeExemplarLineageV1 =
  | Readonly<{
      readonly kind: 'procedure-skill-v1';
      readonly skillId: string;
      readonly skillVersion: number;
      readonly skillArtifactDigest: Sha256Hex;
    }>
  | Readonly<{
      readonly kind: 'interactive-agent-run-v1';
      /** Closed catalog classification only; never a run/action/source ID. */
      readonly capabilityId: string;
    }>;

export type OutcomeMutationBand = '1' | '2-4' | '5-8' | '9-16';
export interface OutcomeAcceptedResultV1 {
  readonly status: 'accepted';
  readonly mutationBand: OutcomeMutationBand;
  readonly assertionsPassed: number;
  readonly milestoneReviews: number;
  readonly recoveryCount: number;
}

/**
 * A fixed-shape, privacy-safe local few-shot exemplar. It deliberately has no
 * free-text goal, prompt, names, runtime/editor identities, pixels, or receipt.
 */
export interface OutcomeExemplarV1 {
  readonly schemaVersion: typeof OUTCOME_EXEMPLAR_SCHEMA;
  readonly kind: 'outcome-exemplar-v1';
  readonly exemplarDigest: Sha256Hex;
  readonly lineage: OutcomeExemplarLineageV1;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly taskProfile: OutcomeTaskProfileV1;
  readonly actionProjection: OutcomeActionProjectionV1;
  readonly result: OutcomeAcceptedResultV1;
}

export interface OutcomeExemplarDraftV1 {
  readonly skillId: string;
  readonly skillVersion: number;
  readonly skillArtifactDigest: Sha256Hex;
  readonly taskProfile: unknown;
  readonly parameters: unknown;
  readonly result: unknown;
}

export interface InteractiveRunOutcomeEligibilityV1 {
  readonly capabilityId: unknown;
  readonly action: unknown;
  readonly taskProfile: unknown;
  readonly parameters: unknown;
  readonly result: unknown;
  readonly completion: unknown;
  readonly mutationSettlement: unknown;
  readonly humanReview: unknown;
}

export interface InteractiveRunOutcomeDraftV1 {
  readonly lineage: Readonly<{ readonly kind: 'interactive-agent-run-v1'; readonly capabilityId: string }>;
  readonly taskProfile: OutcomeTaskProfileV1;
  readonly actionProjection: OutcomeActionProjectionV1;
  readonly result: OutcomeAcceptedResultV1;
}

export interface AutomationMemoryMetaV1 {
  readonly key: 'schema' | 'maintenance';
  readonly schemaVersion: typeof AUTOMATION_MEMORY_META_SCHEMA;
  readonly updatedAt: number;
  readonly deletedExpiredExemplars: number;
  readonly deletedCorruptExemplars: number;
}

const HEX = /^[a-f0-9]{64}$/;
const SAFE_KEY = /^[a-z][a-z0-9-]{1,63}$/;
const SAFE_TEXT = /^[A-Za-z0-9][A-Za-z0-9 ()/:+,_-]{0,63}$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;
const FORBIDDEN_ID_PREFIX = /^(?:account|action|binding|call|document|handle|layer|project|provider|role|run|user)(?:[-_:]|$)/iu;
const FULL_SKILL_CANONICAL_BUDGET = Object.freeze({
  maxDepth: 24,
  maxNodes: 12_288,
  maxStringCodeUnits: 262_144,
  maxUtf8Bytes: 320 * 1_024,
});

/**
 * Shared local-skill identifier parser. The UI and persistence boundary use
 * this exact rule so reserved identity-like prefixes never fail only after a
 * person presses Save.
 */
export function parseProcedureSkillIdV1(value: unknown): string | null {
  return typeof value === 'string' && SAFE_KEY.test(value) && !FORBIDDEN_ID_PREFIX.test(value) ? value : null;
}

function safeKey(value: unknown): string | null {
  return parseProcedureSkillIdV1(value);
}

function safeText(value: unknown): string | null {
  return typeof value === 'string'
    && value === value.normalize('NFKC')
    && SAFE_TEXT.test(value)
    && !CONTROL.test(value)
    ? value
    : null;
}

function digest(value: unknown): Sha256Hex | null {
  return typeof value === 'string' && HEX.test(value) ? value : null;
}

function timestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function positiveVersion(value: unknown): number | null {
  return typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= 1
    && value <= MAX_PROCEDURE_SKILL_VERSION
    ? value
    : null;
}

function frozen<T>(values: readonly T[]): readonly T[] {
  return Object.freeze([...values]);
}

function includes<T extends string>(values: readonly T[], candidate: unknown): candidate is T {
  return typeof candidate === 'string' && (values as readonly string[]).includes(candidate);
}

/** The one interactive outcome-action projection each capability maps to. */
export const INTERACTIVE_ACTION_BY_CAPABILITY: Readonly<Record<string, Exclude<OutcomeActionProjectionIdV1, 'procedure-skill'>>> = Object.freeze({
  'inspect-document': 'inspect',
  'non-destructive-effects': 'effect-adjustment',
  'portable-looks': 'portable-look',
  'photo-actions': 'photo-action',
  'layer-properties': 'layer-properties',
  'layer-stack': 'layer-stack',
  'layer-style-presets': 'layer-style',
  'selection-algebra': 'selection',
  'layer-transform': 'layer-transform',
  'raster-layer-flip': 'raster-flip',
  'canvas-size': 'canvas-resize',
  'text-creation': 'text-create',
});

/** The only parameter keys eligible for provider-facing exemplar projection. */
export const PROVIDER_OUTCOME_PARAMETER_KEYS = Object.freeze([
  'blend-mode',
  'opacity-bps',
  'operation-class',
  'strength-bps',
  'visible',
] as const);

function interactiveParametersMatchAction(
  action: Exclude<OutcomeActionProjectionIdV1, 'procedure-skill'>,
  parameters: readonly OutcomeParameterValueV1[],
): boolean {
  const allowed = action === 'layer-properties'
    ? ['blend-mode', 'opacity-bps', 'visible']
    : action === 'effect-adjustment' || action === 'portable-look' || action === 'photo-action' || action === 'layer-style'
      ? ['strength-bps']
      : action === 'layer-stack' || action === 'selection' || action === 'layer-transform' || action === 'raster-flip'
        ? ['operation-class']
        : [];
  if (parameters.length > allowed.length) return false;
  for (const parameter of parameters) {
    if (!allowed.includes(parameter.key)) return false;
    if ((parameter.key === 'opacity-bps' || parameter.key === 'strength-bps')
      && !(typeof parameter.value === 'number' && parameter.value >= 0 && parameter.value <= 10_000)) return false;
    if (parameter.key === 'visible' && typeof parameter.value !== 'boolean') return false;
    if (parameter.key === 'blend-mode'
      && !(typeof parameter.value === 'string' && (AGENT_LAYER_BLEND_MODE_IDS as readonly string[]).includes(parameter.value))) return false;
    if (parameter.key === 'operation-class') {
      const expected = action === 'layer-stack' ? 'organize'
        : action === 'selection' ? 'selection'
          : action === 'raster-flip' ? 'flip'
            : 'transform';
      if (parameter.value !== expected) return false;
    }
  }
  return true;
}

export function parseOutcomeActionProjectionV1(value: unknown): OutcomeActionProjectionV1 | null {
  const source = readExactDataRecord(value, { required: ['action', 'parameters'] });
  if (!source || !includes(OUTCOME_ACTION_PROJECTIONS, source.action)) return null;
  const parameters = parseOutcomeParameterValuesV1(source.parameters);
  return parameters ? Object.freeze({ action: source.action, parameters }) : null;
}

export function parseOutcomeExemplarLineageV1(value: unknown): OutcomeExemplarLineageV1 | null {
  const base = readExactDataRecord(value, {
    required: ['kind'],
    optional: ['skillId', 'skillVersion', 'skillArtifactDigest', 'capabilityId'],
  });
  if (!base) return null;
  if (base.kind === 'procedure-skill-v1') {
    const source = readExactDataRecord(value, { required: ['kind', 'skillId', 'skillVersion', 'skillArtifactDigest'] });
    const skillId = source && safeKey(source.skillId);
    const skillVersion = source && positiveVersion(source.skillVersion);
    const skillArtifactDigest = source && digest(source.skillArtifactDigest);
    return source && skillId && skillVersion !== null && skillArtifactDigest
      ? Object.freeze({ kind: 'procedure-skill-v1', skillId, skillVersion, skillArtifactDigest })
      : null;
  }
  if (base.kind === 'interactive-agent-run-v1') {
    const source = readExactDataRecord(value, { required: ['kind', 'capabilityId'] });
    return source && typeof source.capabilityId === 'string' && INTERACTIVE_OUTCOME_CAPABILITY_IDS.includes(source.capabilityId)
      ? Object.freeze({ kind: 'interactive-agent-run-v1', capabilityId: source.capabilityId })
      : null;
  }
  return null;
}

function parameterFieldType(field: ProcedureSkillParameterField): ProcedureSkillParameterValueType {
  if (field === 'visible') return 'boolean';
  if (field === 'opacityBps') return 'basis-points';
  return 'blend-mode';
}

function collectCalls(nodes: readonly AgentProcedureV3Node[], calls: Map<string, AgentProcedureV3CallNode>): void {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    if (node.kind === 'call') calls.set(node.id, node);
    else if (node.kind === 'if') {
      collectCalls(node.then, calls);
      collectCalls(node.else, calls);
    } else if (node.kind === 'foreach') collectCalls(node.body, calls);
  }
}

export function parseProcedureSkillParameterSlotsV1(
  value: unknown,
  procedure: AgentProcedureV3,
): readonly ProcedureSkillParameterSlotV1[] | null {
  const raw = readDenseDataArray(value, 16);
  if (!raw) return null;
  const calls = new Map<string, AgentProcedureV3CallNode>();
  collectCalls(procedure.body, calls);
  const keys = new Set<string>();
  const targets = new Set<string>();
  const slots: ProcedureSkillParameterSlotV1[] = [];
  for (const item of raw) {
    const source = readExactDataRecord(item, { required: ['key', 'label', 'nodeId', 'field', 'valueType'] });
    if (!source) return null;
    const key = safeKey(source.key);
    const label = safeText(source.label);
    const nodeId = safeKey(source.nodeId);
    if (!key || !label || !nodeId || keys.has(key)) return null;
    if (!includes(PROCEDURE_SKILL_PARAMETER_FIELDS, source.field)) return null;
    const valueType = parameterFieldType(source.field);
    if (source.valueType !== valueType) return null;
    const call = calls.get(nodeId);
    if (!call || !Object.prototype.hasOwnProperty.call(call.args, source.field)) return null;
    const target = `${nodeId}\u0000${source.field}`;
    if (targets.has(target)) return null;
    keys.add(key);
    targets.add(target);
    slots.push(Object.freeze({ key, label, nodeId, field: source.field, valueType }));
  }
  return frozen(slots);
}

/** Re-admits and canonicalizes source before it crosses the persistence boundary. */
export function canonicalizeProcedureSkillSourceV1(value: unknown): AgentProcedureV3 | null {
  const admitted = parseAgentProcedureV3(value);
  if (!admitted) return null;
  try {
    return parseAgentProcedureV3(JSON.parse(canonicalStableJson(admitted, FULL_SKILL_CANONICAL_BUDGET)) as unknown);
  } catch {
    return null;
  }
}

export async function createProcedureSkillVersionV1(
  draft: ProcedureSkillVersionDraftV1,
  now = Date.now(),
): Promise<ProcedureSkillVersionV1 | null> {
  const skillId = safeKey(draft.skillId);
  const version = positiveVersion(draft.version);
  const createdAt = timestamp(draft.createdAt ?? now);
  const procedure = canonicalizeProcedureSkillSourceV1(draft.procedure);
  if (!skillId || version === null || createdAt === null || !procedure) return null;
  const parameters = parseProcedureSkillParameterSlotsV1(draft.parameters, procedure);
  if (!parameters) return null;
  try {
    const sourceDigest = await digestAgentProcedureV3(procedure);
    const artifactDigest = await digestCanonicalJson(
      { schemaVersion: PROCEDURE_SKILL_VERSION_SCHEMA, sourceDigest, parameters },
      AUTOMATION_CORE_BUDGETS.parser,
      { domain: 'gimpshop-procedure-skill-artifact-v1' },
    );
    return Object.freeze({
      schemaVersion: PROCEDURE_SKILL_VERSION_SCHEMA,
      kind: 'procedure-skill-version-v1',
      skillId,
      version,
      createdAt,
      artifactDigest,
      sourceDigest,
      procedure,
      parameters,
    });
  } catch {
    return null;
  }
}

export function parseProcedureSkillVersionV1(value: unknown): ProcedureSkillVersionV1 | null {
  const source = readExactDataRecord(value, {
    required: ['schemaVersion', 'kind', 'skillId', 'version', 'createdAt', 'artifactDigest', 'sourceDigest', 'procedure', 'parameters'],
  });
  if (!source || source.schemaVersion !== PROCEDURE_SKILL_VERSION_SCHEMA || source.kind !== 'procedure-skill-version-v1') return null;
  const skillId = safeKey(source.skillId);
  const version = positiveVersion(source.version);
  const createdAt = timestamp(source.createdAt);
  const artifactDigest = digest(source.artifactDigest);
  const sourceDigest = digest(source.sourceDigest);
  const procedure = canonicalizeProcedureSkillSourceV1(source.procedure);
  if (!skillId || version === null || createdAt === null || !artifactDigest || !sourceDigest || !procedure) return null;
  const parameters = parseProcedureSkillParameterSlotsV1(source.parameters, procedure);
  return parameters ? Object.freeze({
    schemaVersion: PROCEDURE_SKILL_VERSION_SCHEMA,
    kind: 'procedure-skill-version-v1',
    skillId,
    version,
    createdAt,
    artifactDigest,
    sourceDigest,
    procedure,
    parameters,
  }) : null;
}

export async function verifyProcedureSkillVersionV1(value: unknown): Promise<ProcedureSkillVersionV1 | null> {
  const parsed = parseProcedureSkillVersionV1(value);
  if (!parsed) return null;
  const rebuilt = await createProcedureSkillVersionV1(parsed, parsed.createdAt);
  return rebuilt
    && rebuilt.sourceDigest === parsed.sourceDigest
    && rebuilt.artifactDigest === parsed.artifactDigest
    ? parsed
    : null;
}

export function parseOutcomeTaskProfileV1(value: unknown): OutcomeTaskProfileV1 | null {
  const source = readExactDataRecord(value, { required: ['taskPack', 'assetClass', 'effects', 'complexity'] });
  const rawEffects = source && readDenseDataArray(source.effects, 8);
  if (!source
    || !includes(OUTCOME_TASK_PACKS, source.taskPack)
    || !includes(OUTCOME_ASSET_CLASSES, source.assetClass)
    || !rawEffects?.length
    || (source.complexity !== 'simple' && source.complexity !== 'moderate' && source.complexity !== 'complex')) return null;
  const effects: OutcomeEffect[] = [];
  for (const effect of rawEffects) {
    if (!includes(OUTCOME_EFFECTS, effect) || effects.includes(effect)) return null;
    effects.push(effect);
  }
  effects.sort();
  return Object.freeze({ taskPack: source.taskPack, assetClass: source.assetClass, effects: frozen(effects), complexity: source.complexity });
}

export function parseOutcomeParameterValuesV1(value: unknown): readonly OutcomeParameterValueV1[] | null {
  const raw = readDenseDataArray(value, 16);
  if (!raw) return null;
  const keys = new Set<string>();
  const values: OutcomeParameterValueV1[] = [];
  for (const item of raw) {
    const source = readExactDataRecord(item, { required: ['key', 'value'] });
    const key = source && safeKey(source.key);
    const scalar = source?.value;
    if (!key || keys.has(key) || (typeof scalar !== 'boolean' && typeof scalar !== 'string'
      && !(typeof scalar === 'number' && Number.isSafeInteger(scalar)))) return null;
    if (typeof scalar === 'string' && (!safeKey(scalar) || scalar.length > 64)) return null;
    keys.add(key);
    values.push(Object.freeze({ key, value: scalar }));
  }
  values.sort((left, right) => left.key.localeCompare(right.key));
  return frozen(values);
}

export function parseOutcomeAcceptedResultV1(value: unknown): OutcomeAcceptedResultV1 | null {
  const source = readExactDataRecord(value, {
    required: ['status', 'mutationBand', 'assertionsPassed', 'milestoneReviews', 'recoveryCount'],
  });
  if (!source || source.status !== 'accepted'
    || (source.mutationBand !== '1' && source.mutationBand !== '2-4' && source.mutationBand !== '5-8' && source.mutationBand !== '9-16')
    || !Number.isSafeInteger(source.assertionsPassed) || (source.assertionsPassed as number) < 0 || (source.assertionsPassed as number) > 16
    || !Number.isSafeInteger(source.milestoneReviews) || (source.milestoneReviews as number) < 0 || (source.milestoneReviews as number) > 4
    || !Number.isSafeInteger(source.recoveryCount) || (source.recoveryCount as number) < 0 || (source.recoveryCount as number) > 8) return null;
  return Object.freeze({
    status: 'accepted',
    mutationBand: source.mutationBand,
    assertionsPassed: source.assertionsPassed as number,
    milestoneReviews: source.milestoneReviews as number,
    recoveryCount: source.recoveryCount as number,
  });
}

async function createOutcomeExemplarFromPartsV1(
  lineage: OutcomeExemplarLineageV1,
  taskProfile: OutcomeTaskProfileV1,
  actionProjection: OutcomeActionProjectionV1,
  result: OutcomeAcceptedResultV1,
  now: number,
): Promise<OutcomeExemplarV1 | null> {
  const createdAt = timestamp(now);
  if (createdAt === null) return null;
  const expiresAt = createdAt + OUTCOME_EXEMPLAR_RETENTION_MS;
  if (!Number.isSafeInteger(expiresAt)) return null;
  const payload = Object.freeze({
    schemaVersion: OUTCOME_EXEMPLAR_SCHEMA,
    kind: 'outcome-exemplar-v1' as const,
    lineage,
    createdAt,
    expiresAt,
    taskProfile,
    actionProjection,
    result,
  });
  try {
    const exemplarDigest = await digestCanonicalJson(
      payload,
      AUTOMATION_CORE_BUDGETS.parser,
      { domain: 'gimpshop-outcome-exemplar-v1' },
    );
    return Object.freeze({ ...payload, exemplarDigest });
  } catch {
    return null;
  }
}

export async function createOutcomeExemplarV1(
  draft: OutcomeExemplarDraftV1,
  now = Date.now(),
): Promise<OutcomeExemplarV1 | null> {
  const skillId = safeKey(draft.skillId);
  const skillVersion = positiveVersion(draft.skillVersion);
  const skillArtifactDigest = digest(draft.skillArtifactDigest);
  const taskProfile = parseOutcomeTaskProfileV1(draft.taskProfile);
  const parameters = parseOutcomeParameterValuesV1(draft.parameters);
  const result = parseOutcomeAcceptedResultV1(draft.result);
  if (!skillId || skillVersion === null || !skillArtifactDigest || !taskProfile || !parameters || !result) return null;
  return createOutcomeExemplarFromPartsV1(
    Object.freeze({ kind: 'procedure-skill-v1', skillId, skillVersion, skillArtifactDigest }),
    taskProfile,
    Object.freeze({ action: 'procedure-skill', parameters }),
    result,
    now,
  );
}

export function buildInteractiveRunOutcomeDraftV1(value: unknown): InteractiveRunOutcomeDraftV1 | null {
  const source = readExactDataRecord(value, {
    required: ['capabilityId', 'action', 'taskProfile', 'parameters', 'result', 'completion', 'mutationSettlement', 'humanReview'],
  });
  if (!source
    || source.completion !== 'complete'
    || (source.mutationSettlement !== 'proven' && source.mutationSettlement !== 'not-applicable')
    || source.humanReview !== 'accepted'
    || typeof source.capabilityId !== 'string'
    || !INTERACTIVE_OUTCOME_CAPABILITY_IDS.includes(source.capabilityId)
    || !includes(OUTCOME_ACTION_PROJECTIONS, source.action)
    || source.action === 'procedure-skill'
    || INTERACTIVE_ACTION_BY_CAPABILITY[source.capabilityId] !== source.action) return null;
  const taskProfile = parseOutcomeTaskProfileV1(source.taskProfile);
  const parameters = parseOutcomeParameterValuesV1(source.parameters);
  const result = parseOutcomeAcceptedResultV1(source.result);
  if (!taskProfile || !parameters || !result || !interactiveParametersMatchAction(source.action, parameters)) return null;
  return Object.freeze({
    lineage: Object.freeze({ kind: 'interactive-agent-run-v1', capabilityId: source.capabilityId }),
    taskProfile,
    actionProjection: Object.freeze({ action: source.action, parameters }),
    result,
  });
}

export async function createInteractiveRunOutcomeExemplarV1(
  eligibility: InteractiveRunOutcomeEligibilityV1,
  now = Date.now(),
): Promise<OutcomeExemplarV1 | null> {
  const draft = buildInteractiveRunOutcomeDraftV1(eligibility);
  return draft
    ? createOutcomeExemplarFromPartsV1(draft.lineage, draft.taskProfile, draft.actionProjection, draft.result, now)
    : null;
}

export function parseOutcomeExemplarV1(value: unknown): OutcomeExemplarV1 | null {
  const source = readExactDataRecord(value, {
    required: ['schemaVersion', 'kind', 'exemplarDigest', 'lineage', 'createdAt', 'expiresAt', 'taskProfile', 'actionProjection', 'result'],
  });
  if (!source || source.schemaVersion !== OUTCOME_EXEMPLAR_SCHEMA || source.kind !== 'outcome-exemplar-v1') return null;
  const exemplarDigest = digest(source.exemplarDigest);
  const lineage = parseOutcomeExemplarLineageV1(source.lineage);
  const createdAt = timestamp(source.createdAt);
  const expiresAt = timestamp(source.expiresAt);
  const taskProfile = parseOutcomeTaskProfileV1(source.taskProfile);
  const actionProjection = parseOutcomeActionProjectionV1(source.actionProjection);
  const result = parseOutcomeAcceptedResultV1(source.result);
  if (!exemplarDigest || !lineage || createdAt === null || expiresAt === null
    || expiresAt !== createdAt + OUTCOME_EXEMPLAR_RETENTION_MS || !taskProfile || !actionProjection || !result) return null;
  if (lineage.kind === 'procedure-skill-v1' && actionProjection.action !== 'procedure-skill') return null;
  if (lineage.kind === 'interactive-agent-run-v1'
    && (actionProjection.action === 'procedure-skill'
      || INTERACTIVE_ACTION_BY_CAPABILITY[lineage.capabilityId] !== actionProjection.action
      || !interactiveParametersMatchAction(actionProjection.action, actionProjection.parameters))) return null;
  return Object.freeze({
    schemaVersion: OUTCOME_EXEMPLAR_SCHEMA,
    kind: 'outcome-exemplar-v1',
    exemplarDigest,
    lineage,
    createdAt,
    expiresAt,
    taskProfile,
    actionProjection,
    result,
  });
}

export async function verifyOutcomeExemplarV1(value: unknown): Promise<OutcomeExemplarV1 | null> {
  const parsed = parseOutcomeExemplarV1(value);
  if (!parsed) return null;
  const rebuilt = await createOutcomeExemplarFromPartsV1(
    parsed.lineage,
    parsed.taskProfile,
    parsed.actionProjection,
    parsed.result,
    parsed.createdAt,
  );
  return rebuilt?.exemplarDigest === parsed.exemplarDigest ? parsed : null;
}

export function parseAutomationMemoryMetaV1(value: unknown): AutomationMemoryMetaV1 | null {
  const source = readExactDataRecord(value, {
    required: ['key', 'schemaVersion', 'updatedAt', 'deletedExpiredExemplars', 'deletedCorruptExemplars'],
  });
  if (!source || (source.key !== 'schema' && source.key !== 'maintenance')
    || source.schemaVersion !== AUTOMATION_MEMORY_META_SCHEMA) return null;
  const updatedAt = timestamp(source.updatedAt);
  if (updatedAt === null
    || !Number.isSafeInteger(source.deletedExpiredExemplars) || (source.deletedExpiredExemplars as number) < 0
    || !Number.isSafeInteger(source.deletedCorruptExemplars) || (source.deletedCorruptExemplars as number) < 0) return null;
  return Object.freeze({
    key: source.key,
    schemaVersion: AUTOMATION_MEMORY_META_SCHEMA,
    updatedAt,
    deletedExpiredExemplars: source.deletedExpiredExemplars as number,
    deletedCorruptExemplars: source.deletedCorruptExemplars as number,
  });
}

export function canonicalProcedureSkillVersionBytesV1(value: ProcedureSkillVersionV1): number {
  return new TextEncoder().encode(canonicalStableJson(value, FULL_SKILL_CANONICAL_BUDGET)).byteLength;
}

export function procedureSkillParameterValuesMatchV1(
  skill: ProcedureSkillVersionV1,
  values: readonly OutcomeParameterValueV1[],
): boolean {
  if (skill.parameters.length !== values.length) return false;
  const byKey = new Map(values.map((value) => [value.key, value.value] as const));
  if (byKey.size !== values.length) return false;
  for (const slot of skill.parameters) {
    if (!byKey.has(slot.key)) return false;
    const value = byKey.get(slot.key);
    if (slot.valueType === 'boolean' && typeof value !== 'boolean') return false;
    if (slot.valueType === 'basis-points'
      && !(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000)) return false;
    if (slot.valueType === 'blend-mode'
      && !(typeof value === 'string' && (AGENT_LAYER_BLEND_MODE_IDS as readonly string[]).includes(value))) return false;
  }
  return true;
}
