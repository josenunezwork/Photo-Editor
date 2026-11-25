import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import type {
  AdjustmentNodeValue,
  Layer,
  LayerIntent,
  LayerProgram,
  MatteExpr,
  NamedPartQuery,
  PartAtlas,
  PartId,
  ReframeSpec,
  Rgb,
  Source,
} from './layerProgramTypes';
import {
  GENERAL_IMAGE_METHOD_SCHEMA,
  GENERAL_IMAGE_METHOD_SCHEMA_V2,
  GENERAL_IMAGE_METHOD_SCHEMA_V3,
  GENERAL_IMAGE_METHOD_SCHEMA_V4,
  GENERAL_IMAGE_METHOD_SCHEMA_V5,
  GENERAL_IMAGE_METHOD_SCHEMA_V6,
  type GeneralImageMethodDefinition,
  type GeneralImageMethodParameter,
} from './methodTypes';
import {
  isMethodCapabilityBindingEnabled,
  KEEP_SIZE_MIN_FILL,
  resolveReplacementMarkInsets,
  type GeneralImageMethodNumberBinding,
} from './methodRecipeTypes';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import {
  ROLE_NAMES,
  ROLE_PROGRAM_LIMITS,
  ROLE_PROGRAM_SCHEMA,
  type CatalogueSetSummary,
  type RoleLayer,
  type RoleMatteExpr,
  type RoleName,
  type RoleProgram,
  type RoleProgramCompileResult,
  type RoleProgramDegradation,
  type RoleProgramParameters,
  type RoleProgramPolicies,
  type RoleProgramReplacementAsset,
  type RoleProgramRuntimeTier,
  type RoleReframeSpec,
  type RoleToneSyncBinding,
} from './roleProgramTypes';

const ROLE_NAME_SET = new Set<string>(ROLE_NAMES);
const LEGACY_READ_ONLY_METHOD_SCHEMAS = new Set<string>([
  GENERAL_IMAGE_METHOD_SCHEMA,
  GENERAL_IMAGE_METHOD_SCHEMA_V2,
  GENERAL_IMAGE_METHOD_SCHEMA_V3,
  GENERAL_IMAGE_METHOD_SCHEMA_V4,
  GENERAL_IMAGE_METHOD_SCHEMA_V5,
]);

const ROLE_JSON_BUDGET = {
  maxDepth: 20,
  maxNodes: 4_000,
  maxStringCodeUnits: 120_000,
  maxUtf8Bytes: ROLE_PROGRAM_LIMITS.maxJsonBytes,
} as const;

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(value);

const validText = (value: unknown, max: number, allowEmpty = false): value is string =>
  typeof value === 'string' && value.length <= max && (allowEmpty || value.trim().length > 0);

const validInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

const validFinite = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const validRgb = (value: unknown): value is Rgb =>
  Array.isArray(value)
  && value.length === 3
  && value.every(channel => validInt(channel, 0, 255));

/** Returns true for legacy v1..v5 method schemas that remain strictly read-only. */
export function isLegacyReadOnlyMethodSchema(schema: unknown): boolean {
  return typeof schema === 'string' && LEGACY_READ_ONLY_METHOD_SCHEMAS.has(schema);
}

/**
 * Verifies a stored method payload obeys the read-only contract for v1..v5 schemas:
 * saved v1..v5 definitions parse without error for archival inspection and are never executed
 * or mutated through the v6 / role-program local catalogue path.
 */
export function assertReadOnlyMethodV1ToV5(raw: unknown): GeneralImageMethodDefinition {
  const parsed = parseStoredGeneralImageMethodDefinition(raw);
  if (!parsed || !isLegacyReadOnlyMethodSchema(parsed.schema)) {
    throw new Error('Expected a valid read-only general-image-method v1-v5 definition.');
  }
  return Object.freeze(parsed);
}

function parseParameter(value: unknown): GeneralImageMethodParameter | null {
  const head = readExactDataRecord(value, { required: ['name', 'type', 'default'], optional: ['min', 'max', 'maxLength'] });
  if (!head || !validId(head.name)) return null;
  if (head.type === 'number') {
    const v = readExactDataRecord(value, { required: ['name', 'type', 'min', 'max', 'default'] });
    return v && validFinite(v.min, -1e9, 1e9) && validFinite(v.max, -1e9, 1e9)
      && v.min <= v.max && validFinite(v.default, v.min, v.max)
      ? { name: head.name, type: 'number', min: v.min, max: v.max, default: v.default }
      : null;
  }
  if (head.type === 'boolean') {
    return readExactDataRecord(value, { required: ['name', 'type', 'default'] }) && typeof head.default === 'boolean'
      ? { name: head.name, type: 'boolean', default: head.default }
      : null;
  }
  if (head.type === 'text') {
    const v = readExactDataRecord(value, { required: ['name', 'type', 'maxLength', 'default'] });
    return v && validInt(v.maxLength, 1, 500) && validText(v.default, v.maxLength, true)
      ? { name: head.name, type: 'text', maxLength: v.maxLength, default: v.default }
      : null;
  }
  return null;
}

function parseRoleMatteExpr(value: unknown, depth = 0): RoleMatteExpr | null {
  if (depth > ROLE_PROGRAM_LIMITS.maxMatteDepth || !value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.includes('role')) {
    if (obj.role === 'capability-mask') {
      const cap = readExactDataRecord(value, { required: ['role', 'capabilityId'] });
      return cap && validId(cap.capabilityId) ? { role: 'capability-mask', capabilityId: cap.capabilityId } : null;
    }
    const ref = readExactDataRecord(value, { required: ['role'] });
    if (!ref || typeof ref.role !== 'string' || !ROLE_NAME_SET.has(ref.role) || ref.role === 'capability-mask') return null;
    return { role: ref.role as Exclude<RoleName, 'capability-mask'> };
  }
  if (keys.includes('part')) {
    const ref = readExactDataRecord(value, { required: ['part'] });
    return ref && validId(ref.part) ? { part: ref.part } : null;
  }
  if (keys.includes('union')) {
    const node = readExactDataRecord(value, { required: ['union'] });
    const list = node ? readDenseDataArray(node.union, ROLE_PROGRAM_LIMITS.maxMatteTerms) : null;
    if (!list || list.length === 0) return null;
    const parsed = list.map(item => parseRoleMatteExpr(item, depth + 1));
    return parsed.every(Boolean) ? { union: parsed as RoleMatteExpr[] } : null;
  }
  if (keys.includes('intersect')) {
    const node = readExactDataRecord(value, { required: ['intersect'] });
    const list = node ? readDenseDataArray(node.intersect, ROLE_PROGRAM_LIMITS.maxMatteTerms) : null;
    if (!list || list.length === 0) return null;
    const parsed = list.map(item => parseRoleMatteExpr(item, depth + 1));
    return parsed.every(Boolean) ? { intersect: parsed as RoleMatteExpr[] } : null;
  }
  if (keys.includes('minus')) {
    const node = readExactDataRecord(value, { required: ['minus'] });
    const pair = node ? readDenseDataArray(node.minus, 2) : null;
    if (!pair || pair.length !== 2) return null;
    const left = parseRoleMatteExpr(pair[0], depth + 1);
    const right = parseRoleMatteExpr(pair[1], depth + 1);
    return left && right ? { minus: [left, right] } : null;
  }
  if (keys.includes('ring')) {
    const node = readExactDataRecord(value, { required: ['ring', 'px'] });
    if (!node || !validInt(node.px, 1, 256)) return null;
    const inner = parseRoleMatteExpr(node.ring, depth + 1);
    return inner ? { ring: inner, px: node.px } : null;
  }
  if (keys.includes('holesOf')) {
    const node = readExactDataRecord(value, { required: ['holesOf'] });
    const inner = node ? parseRoleMatteExpr(node.holesOf, depth + 1) : null;
    return inner ? { holesOf: inner } : null;
  }
  if (keys.includes('not')) {
    const node = readExactDataRecord(value, { required: ['not'] });
    const inner = node ? parseRoleMatteExpr(node.not, depth + 1) : null;
    return inner ? { not: inner } : null;
  }
  return null;
}

/**
 * Local role-bound programs never admit paid/generative sources (fail-closed).
 * Generative escalation goes through the explicit, cap-bounded escalation plan instead.
 */
function parseLocalSource(value: unknown): Source | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if ('generative' in obj) return null;
  if ('fill' in obj) {
    const rec = readExactDataRecord(value, { required: ['fill'] });
    if (!rec) return null;
    if (rec.fill === 'transparent' || rec.fill === 'match-ring') return { fill: rec.fill };
    if (validRgb(rec.fill)) return { fill: [rec.fill[0], rec.fill[1], rec.fill[2]] };
    return null;
  }
  if ('inpaint' in obj) {
    const rec = readExactDataRecord(value, { required: ['inpaint'] });
    return rec && (rec.inpaint === 'donor' || rec.inpaint === 'lama') ? { inpaint: rec.inpaint } : null;
  }
  if ('asset' in obj) {
    const rec = readExactDataRecord(value, { required: ['asset', 'fit'] });
    return rec && validId(rec.asset) && (rec.fit === 'contain' || rec.fit === 'corner-inset')
      ? { asset: rec.asset, fit: rec.fit }
      : null;
  }
  if ('op' in obj) {
    const rec = readExactDataRecord(value, { required: ['op', 'params'] });
    if (!rec || typeof rec.op !== 'string' || !validId(rec.op)) return null;
    return { op: rec.op as Extract<Source, { op: string }>['op'], params: rec.params };
  }
  return null;
}

function parseAdjustmentNode(value: unknown): AdjustmentNodeValue | null {
  const rec = readExactDataRecord(value, { required: ['type', 'params'], optional: ['opacity'] });
  if (!rec || typeof rec.type !== 'string' || !validId(rec.type)) return null;
  if (!rec.params || typeof rec.params !== 'object' || Array.isArray(rec.params)) return null;
  if (rec.opacity !== undefined && !validFinite(rec.opacity, 0, 1)) return null;
  return {
    type: rec.type as AdjustmentNodeValue['type'],
    params: rec.params as AdjustmentNodeValue['params'],
    ...(rec.opacity !== undefined ? { opacity: rec.opacity } : {}),
  };
}

function parseToneSync(value: unknown): RoleToneSyncBinding | null {
  const rec = readExactDataRecord(value, {
    required: ['mode', 'maxExposureEv', 'matchWhiteBalance'],
    optional: ['referenceLuminance', 'referenceLinearRgb'],
  });
  if (!rec || (rec.mode !== 'set-median' && rec.mode !== 'reference')) return null;
  if (!validFinite(rec.maxExposureEv, 0, ROLE_PROGRAM_LIMITS.maxToneEv) || typeof rec.matchWhiteBalance !== 'boolean') {
    return null;
  }
  if (rec.referenceLuminance !== undefined && !validFinite(rec.referenceLuminance, 0, 1)) return null;
  if (rec.referenceLinearRgb !== undefined && rec.referenceLinearRgb !== null) {
    if (!Array.isArray(rec.referenceLinearRgb) || rec.referenceLinearRgb.length !== 3
      || !rec.referenceLinearRgb.every(v => validFinite(v, 0, 1))) {
      return null;
    }
  }
  return {
    mode: rec.mode,
    maxExposureEv: rec.maxExposureEv,
    matchWhiteBalance: rec.matchWhiteBalance,
    ...(rec.referenceLuminance !== undefined ? { referenceLuminance: rec.referenceLuminance } : {}),
    ...(rec.referenceLinearRgb !== undefined
      ? { referenceLinearRgb: rec.referenceLinearRgb as readonly [number, number, number] | null }
      : {}),
  };
}

function parseRoleLayer(value: unknown): RoleLayer | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === 'adjust') {
    const rec = readExactDataRecord(value, {
      required: ['id', 'kind', 'intent', 'where', 'node'],
      optional: ['protect', 'toneSync', 'optional'],
    });
    if (!rec || !validId(rec.id) || !validText(rec.intent, 240)) return null;
    const where = parseRoleMatteExpr(rec.where);
    const protect = rec.protect === undefined ? undefined : parseRoleMatteExpr(rec.protect);
    const node = parseAdjustmentNode(rec.node);
    const toneSync = rec.toneSync === undefined ? undefined : parseToneSync(rec.toneSync);
    if (!where || (rec.protect !== undefined && !protect) || !node || (rec.toneSync !== undefined && !toneSync)) return null;
    if (rec.optional !== undefined && typeof rec.optional !== 'boolean') return null;
    return {
      id: rec.id,
      kind: 'adjust',
      intent: rec.intent,
      where,
      ...(protect ? { protect } : {}),
      node,
      ...(toneSync ? { toneSync } : {}),
      ...(rec.optional ? { optional: true } : {}),
    };
  }
  if (kind === 'patch') {
    const rec = readExactDataRecord(value, {
      required: ['id', 'kind', 'intent', 'where', 'source', 'detail'],
      optional: ['protect', 'over', 'browserFallback', 'optional'],
    });
    if (!rec || !validId(rec.id) || !validText(rec.intent, 240)) return null;
    if (rec.detail !== 'none' && rec.detail !== 'preserve-hf' && rec.detail !== 'match-grain') return null;
    const where = parseRoleMatteExpr(rec.where);
    const protect = rec.protect === undefined ? undefined : parseRoleMatteExpr(rec.protect);
    const source = parseLocalSource(rec.source);
    const browserFallback = rec.browserFallback === undefined ? undefined : parseLocalSource(rec.browserFallback);
    if (!where || (rec.protect !== undefined && !protect) || !source || (rec.browserFallback !== undefined && !browserFallback)) {
      return null;
    }
    if (rec.over !== undefined && !validId(rec.over)) return null;
    if (rec.optional !== undefined && typeof rec.optional !== 'boolean') return null;
    return {
      id: rec.id,
      kind: 'patch',
      intent: rec.intent,
      where,
      ...(protect ? { protect } : {}),
      ...(rec.over !== undefined ? { over: rec.over } : {}),
      source,
      detail: rec.detail,
      ...(browserFallback ? { browserFallback } : {}),
      ...(rec.optional ? { optional: true } : {}),
    };
  }
  return null;
}

function parseRoleReframe(value: unknown): RoleReframeSpec | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === 'frame') {
    const rec = readExactDataRecord(value, {
      required: ['kind', 'width', 'height', 'square', 'margin', 'marginPixels', 'padding'],
      optional: ['subject', 'maxEnlargement', 'whenTooSmall', 'keepSizeMinFill'],
    });
    if (!rec || !validInt(rec.width, 16, ROLE_PROGRAM_LIMITS.maxDimension)
      || !validInt(rec.height, 16, ROLE_PROGRAM_LIMITS.maxDimension)
      || typeof rec.square !== 'boolean') return null;
    if (rec.margin !== null && !validFinite(rec.margin, ROLE_PROGRAM_LIMITS.minMargin, ROLE_PROGRAM_LIMITS.maxMargin)) return null;
    if (rec.marginPixels !== null && !validInt(rec.marginPixels, 0, ROLE_PROGRAM_LIMITS.maxDimension)) return null;
    const paddingValid = rec.padding === 'transparent' || rec.padding === 'auto' || validRgb(rec.padding);
    if (!paddingValid) return null;
    const subject = rec.subject === undefined ? undefined : parseRoleMatteExpr(rec.subject);
    if (rec.subject !== undefined && !subject) return null;
    if (rec.maxEnlargement !== undefined && !validFinite(rec.maxEnlargement, ROLE_PROGRAM_LIMITS.minEnlargement, ROLE_PROGRAM_LIMITS.maxEnlargement)) return null;
    if (rec.whenTooSmall !== undefined && rec.whenTooSmall !== 'needs-check' && rec.whenTooSmall !== 'keep-size') return null;
    if (rec.keepSizeMinFill !== undefined && !validFinite(rec.keepSizeMinFill, 0.1, 1)) return null;
    return {
      kind: 'frame',
      width: rec.width,
      height: rec.height,
      square: rec.square,
      margin: rec.margin,
      marginPixels: rec.marginPixels,
      ...(subject ? { subject } : {}),
      padding: Array.isArray(rec.padding) ? [rec.padding[0], rec.padding[1], rec.padding[2]] as Rgb : rec.padding as 'transparent' | 'auto',
      ...(rec.maxEnlargement !== undefined ? { maxEnlargement: rec.maxEnlargement } : {}),
      ...(rec.whenTooSmall !== undefined ? { whenTooSmall: rec.whenTooSmall } : {}),
      ...(rec.keepSizeMinFill !== undefined ? { keepSizeMinFill: rec.keepSizeMinFill } : {}),
    };
  }
  if (kind === 'straighten') {
    const rec = readExactDataRecord(value, { required: ['kind', 'width', 'height', 'rotationDegrees'] });
    if (!rec || !validInt(rec.width, 16, ROLE_PROGRAM_LIMITS.maxDimension)
      || !validInt(rec.height, 16, ROLE_PROGRAM_LIMITS.maxDimension)) return null;
    if (rec.rotationDegrees !== null && !validFinite(rec.rotationDegrees, -15, 15)) return null;
    return { kind: 'straighten', width: rec.width, height: rec.height, rotationDegrees: rec.rotationDegrees };
  }
  if (kind === 'upscale') {
    const rec = readExactDataRecord(value, { required: ['kind', 'scale', 'width', 'height'] });
    if (!rec || !validFinite(rec.scale, 1, 4)
      || !validInt(rec.width, 16, ROLE_PROGRAM_LIMITS.maxDimension)
      || !validInt(rec.height, 16, ROLE_PROGRAM_LIMITS.maxDimension)) return null;
    return { kind: 'upscale', scale: rec.scale, width: rec.width, height: rec.height };
  }
  return null;
}

function parsePolicies(value: unknown): RoleProgramPolicies | null {
  const rec = readExactDataRecord(value, {
    required: ['personProtection', 'browserFallback'],
    optional: ['shadow', 'logos', 'toneSync', 'maxEnlargement', 'whenTooSmall', 'keepSizeMinFill'],
  });
  if (!rec || rec.personProtection !== 'fail-closed' || rec.browserFallback !== 'degrade') return null;
  if (rec.shadow !== undefined && rec.shadow !== 'keep' && rec.shadow !== 'remove' && rec.shadow !== 'add') return null;
  if (rec.logos !== undefined && rec.logos !== 'keep' && rec.logos !== 'remove' && rec.logos !== 'replace') return null;
  if (rec.toneSync !== undefined && rec.toneSync !== 'preserve' && rec.toneSync !== 'set-median' && rec.toneSync !== 'reference') return null;
  if (rec.maxEnlargement !== undefined && !validFinite(rec.maxEnlargement, ROLE_PROGRAM_LIMITS.minEnlargement, ROLE_PROGRAM_LIMITS.maxEnlargement)) return null;
  if (rec.whenTooSmall !== undefined && rec.whenTooSmall !== 'needs-check' && rec.whenTooSmall !== 'keep-size') return null;
  if (rec.keepSizeMinFill !== undefined && !validFinite(rec.keepSizeMinFill, 0.1, 1)) return null;
  return {
    personProtection: 'fail-closed',
    browserFallback: 'degrade',
    ...(rec.shadow !== undefined ? { shadow: rec.shadow } : {}),
    ...(rec.logos !== undefined ? { logos: rec.logos } : {}),
    ...(rec.toneSync !== undefined ? { toneSync: rec.toneSync } : {}),
    ...(rec.maxEnlargement !== undefined ? { maxEnlargement: rec.maxEnlargement } : {}),
    ...(rec.whenTooSmall !== undefined ? { whenTooSmall: rec.whenTooSmall } : {}),
    ...(rec.keepSizeMinFill !== undefined ? { keepSizeMinFill: rec.keepSizeMinFill } : {}),
  };
}

function parseReplacementAsset(value: unknown): RoleProgramReplacementAsset | null {
  const rec = readExactDataRecord(value, {
    required: ['assetId', 'sha256', 'width', 'height', 'corner', 'size', 'insetX', 'insetY'],
    optional: ['pngBase64'],
  });
  if (!rec || !validId(rec.assetId) || typeof rec.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(rec.sha256)) return null;
  if (!validInt(rec.width, 1, 1024) || !validInt(rec.height, 1, 1024)) return null;
  if (rec.corner !== 'top-left' && rec.corner !== 'top-right' && rec.corner !== 'bottom-left' && rec.corner !== 'bottom-right') return null;
  if (!validFinite(rec.size, 0.05, 0.35) || !validFinite(rec.insetX, 0, 0.15) || !validFinite(rec.insetY, 0, 0.15)) return null;
  if (rec.pngBase64 !== undefined && (typeof rec.pngBase64 !== 'string' || rec.pngBase64.length > 43_692)) return null;
  return {
    assetId: rec.assetId,
    sha256: rec.sha256,
    width: rec.width,
    height: rec.height,
    corner: rec.corner,
    size: rec.size,
    insetX: rec.insetX,
    insetY: rec.insetY,
    ...(rec.pngBase64 !== undefined ? { pngBase64: rec.pngBase64 } : {}),
  };
}

/** Structural fail-closed parser for a serialized `RoleProgram`. */
export function parseRoleProgram(value: unknown): RoleProgram | null {
  try {
    canonicalStableJson(value, ROLE_JSON_BUDGET);
  } catch {
    return null;
  }
  const rec = readExactDataRecord(value, {
    required: ['schema', 'templateId', 'name', 'description', 'execution', 'parameters', 'pre', 'reframe', 'post', 'policies'],
    optional: ['replacementAsset', 'sourceMethodDigest'],
  });
  if (!rec || rec.schema !== ROLE_PROGRAM_SCHEMA || rec.execution !== 'device-local') return null;
  if (!validId(rec.templateId) || !validText(rec.name, ROLE_PROGRAM_LIMITS.maxNameLength)
    || !validText(rec.description, ROLE_PROGRAM_LIMITS.maxDescriptionLength, true)) {
    return null;
  }
  const paramsRaw = readDenseDataArray(rec.parameters, ROLE_PROGRAM_LIMITS.maxParameters);
  const preRaw = readDenseDataArray(rec.pre, ROLE_PROGRAM_LIMITS.maxPreLayers);
  const postRaw = readDenseDataArray(rec.post, ROLE_PROGRAM_LIMITS.maxPostLayers);
  if (!paramsRaw || !preRaw || !postRaw) return null;
  const parameters = paramsRaw.map(parseParameter);
  const pre = preRaw.map(parseRoleLayer);
  const post = postRaw.map(parseRoleLayer);
  if (parameters.some(p => !p) || pre.some(l => !l) || post.some(l => !l)) return null;
  const paramNames = (parameters as GeneralImageMethodParameter[]).map(p => p.name);
  const layerIds = [...(pre as RoleLayer[]), ...(post as RoleLayer[])].map(l => l.id);
  if (new Set(paramNames).size !== paramNames.length || new Set(layerIds).size !== layerIds.length) return null;
  const reframe = rec.reframe === null ? null : parseRoleReframe(rec.reframe);
  if (rec.reframe !== null && !reframe) return null;
  const policies = parsePolicies(rec.policies);
  if (!policies) return null;
  const replacementAsset = rec.replacementAsset === undefined ? undefined : parseReplacementAsset(rec.replacementAsset);
  if (rec.replacementAsset !== undefined && !replacementAsset) return null;
  if (rec.sourceMethodDigest !== undefined && (typeof rec.sourceMethodDigest !== 'string' || !/^[a-f0-9]{64}$/.test(rec.sourceMethodDigest))) {
    return null;
  }
  return {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: rec.templateId,
    name: rec.name,
    description: rec.description,
    execution: 'device-local',
    parameters: parameters as GeneralImageMethodParameter[],
    pre: pre as RoleLayer[],
    reframe,
    post: post as RoleLayer[],
    policies,
    ...(replacementAsset ? { replacementAsset } : {}),
    ...(rec.sourceMethodDigest !== undefined ? { sourceMethodDigest: rec.sourceMethodDigest } : {}),
  };
}

export function digestRoleProgram(program: RoleProgram): Promise<string> {
  return sha256Text(canonicalStableJson(program, ROLE_JSON_BUDGET), { domain: ROLE_PROGRAM_SCHEMA });
}

function resolveNumberBinding(
  binding: GeneralImageMethodNumberBinding,
  parameters: readonly GeneralImageMethodParameter[],
  overrides: RoleProgramParameters,
): number {
  if (typeof binding === 'number') return binding;
  const spec = parameters.find(param => param.name === binding.parameter);
  if (!spec || spec.type !== 'number') throw new Error(`Missing numeric parameter "${binding.parameter}".`);
  const override = overrides[spec.name];
  if (override !== undefined) {
    if (typeof override !== 'number' || !Number.isFinite(override) || override < spec.min || override > spec.max) {
      throw new Error(`Parameter "${spec.name}" is out of range.`);
    }
    return override;
  }
  return spec.default;
}

/**
 * Compiles a saved `general-image-method-v6` (.look.json) into a role-bound `RoleProgram`.
 * Refuses v1..v5 legacy schemas (those stay read-only via `assertReadOnlyMethodV1ToV5`).
 */
export function compileMethodV6ToRoleProgram(
  rawMethod: unknown,
  options?: {
    readonly parameters?: RoleProgramParameters;
    readonly sourceMethodDigest?: string;
    readonly toneSync?: 'preserve' | 'set-median' | 'reference';
  },
): RoleProgram {
  const parsed = parseStoredGeneralImageMethodDefinition(rawMethod);
  if (!parsed) throw new Error('Invalid method definition.');
  if (isLegacyReadOnlyMethodSchema(parsed.schema)) {
    throw new Error(`Legacy schema (${parsed.schema}) is read-only and cannot compile to a RoleProgram.`);
  }
  if (parsed.schema !== GENERAL_IMAGE_METHOD_SCHEMA_V6) {
    throw new Error('Only general-image-method-v6 definitions compile to a RoleProgram.');
  }

  const overrides = options?.parameters ?? {};
  const artifact = parsed.artifact;
  let bgTuple: Rgb;
  try {
    const [r, g, b] = parseHexBackgroundColor(artifact.targetProfile.background);
    bgTuple = [r, g, b];
  } catch {
    throw new Error('Method background colour must be a #RRGGBB hex value.');
  }
  const cloneRgb = (): Rgb => [bgTuple[0], bgTuple[1], bgTuple[2]];
  const logosPolicy = artifact.logos?.policy ?? 'keep';
  const shadowPolicy = artifact.targetProfile.shadow;
  const pre: RoleLayer[] = [];
  const post: RoleLayer[] = [];

  // Active capability-js-v1 exclusion and subject masks stay bound as explicit capability roles.
  const activeCapabilities = (artifact.capabilities ?? []).filter(isMethodCapabilityBindingEnabled);
  const subjectCap = activeCapabilities.find(cap => cap.outputKind === 'subject-mask');
  const exclusionCaps = activeCapabilities.filter(cap => cap.outputKind === 'exclusion-mask');

  const makeSubjectWhere = (): RoleMatteExpr => {
    const baseSubject: RoleMatteExpr = subjectCap
      ? { role: 'capability-mask', capabilityId: subjectCap.capabilityId }
      : { role: 'subject' };
    return exclusionCaps.length > 0
      ? {
          minus: [
            baseSubject,
            exclusionCaps.length === 1
              ? { role: 'capability-mask', capabilityId: exclusionCaps[0]!.capabilityId }
              : { union: exclusionCaps.map(cap => ({ role: 'capability-mask' as const, capabilityId: cap.capabilityId })) },
          ],
        }
      : baseSubject;
  };

  if (logosPolicy === 'remove' || logosPolicy === 'replace') {
    const markWhere: RoleMatteExpr = {
      union: [{ role: 'corner-marks' }, { role: 'learned-brand-marks' }],
    };
    pre.push({
      id: 'remove-corner-marks',
      kind: 'patch',
      intent: 'Remove old corner brand marks while keeping the product untouched.',
      where: markWhere,
      protect: { union: [makeSubjectWhere(), { role: 'person' }] },
      source: { fill: 'match-ring' },
      browserFallback: { fill: 'match-ring' },
      detail: 'none',
      optional: true,
    });
  }

  const hasBackgroundFill = artifact.helpers.some(helper => helper.op === 'background-fill' || helper.op === 'cutout-subject');
  if (hasBackgroundFill) {
    const backdropWhere: RoleMatteExpr = shadowPolicy === 'keep'
      ? { minus: [{ role: 'backdrop' }, { role: 'cast-shadow' }] }
      : { role: 'backdrop' };
    pre.push({
      id: 'normalize-backdrop',
      kind: 'patch',
      intent: `Replace the backdrop with clean ${artifact.targetProfile.background.toLowerCase()} while preserving the product.`,
      where: backdropWhere,
      protect: { union: [makeSubjectWhere(), { role: 'person' }] },
      source: { fill: cloneRgb() },
      browserFallback: { fill: cloneRgb() },
      detail: 'none',
    });
  }

  const toneMode = options?.toneSync ?? (artifact.targetProfile.tone.mode === 'reference' ? 'reference' : 'preserve');
  if (toneMode === 'set-median' || artifact.targetProfile.tone.mode === 'reference') {
    const refTone = artifact.targetProfile.tone;
    const maxEv = refTone.mode === 'reference'
      ? Math.min(ROLE_PROGRAM_LIMITS.maxToneEv, 1.0)
      : 0.5;
    pre.push({
      id: 'match-catalogue-tone',
      kind: 'adjust',
      intent: 'Match product exposure and neutral balance to the catalogue target without clipping highlights.',
      where: makeSubjectWhere(),
      protect: { union: [{ role: 'backdrop' }, { role: 'person' }] },
      node: { type: 'exposure', params: { exposure: 0 } },
      toneSync: {
        mode: toneMode === 'reference' && refTone.mode === 'reference' ? 'reference' : 'set-median',
        maxExposureEv: maxEv,
        matchWhiteBalance: true,
        ...(refTone.mode === 'reference' ? {
          referenceLuminance: refTone.luminance,
          referenceLinearRgb: refTone.linearRgb ? [...refTone.linearRgb] as readonly [number, number, number] : null,
        } : {}),
      },
      optional: true,
    });
  }

  const frameHelper = artifact.helpers.find((helper): helper is Extract<typeof helper, { op: 'frame-subject' }> =>
    helper.op === 'frame-subject');
  const margin = frameHelper ? resolveNumberBinding(frameHelper.margin, parsed.parameters, overrides) : null;
  const width = artifact.targetProfile.width;
  const height = artifact.targetProfile.height;
  const reframe: RoleReframeSpec | null = frameHelper
    ? {
        kind: 'frame',
        width,
        height,
        square: width === height,
        margin,
        marginPixels: null,
        subject: makeSubjectWhere(),
        padding: cloneRgb(),
        maxEnlargement: artifact.maxEnlargement ?? 1.25,
        whenTooSmall: artifact.whenTooSmall ?? 'needs-check',
        keepSizeMinFill: artifact.keepSizeMinFill ?? KEEP_SIZE_MIN_FILL,
      }
    : null;

  let replacementAsset: RoleProgramReplacementAsset | undefined;
  if (artifact.logos?.policy === 'replace') {
    const mark = artifact.logos.mark;
    const { insetX, insetY } = resolveReplacementMarkInsets(mark);
    const assetId = `brand-mark-${mark.sha256.slice(0, 12)}`;
    replacementAsset = {
      assetId,
      sha256: mark.sha256,
      width: mark.width,
      height: mark.height,
      corner: mark.corner,
      size: mark.size,
      insetX,
      insetY,
      pngBase64: mark.pngBase64,
    };
    post.push({
      id: 'place-replacement-mark',
      kind: 'patch',
      intent: `Place the shop brand mark in the ${mark.corner} corner.`,
      where: { role: 'full-frame' },
      protect: { union: [makeSubjectWhere(), { role: 'person' }] },
      source: { asset: assetId, fit: 'corner-inset' },
      browserFallback: { asset: assetId, fit: 'corner-inset' },
      detail: 'none',
    });
  }

  return {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: `method-${parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'look'}`,
    name: parsed.name,
    description: parsed.purpose,
    execution: 'device-local',
    parameters: parsed.parameters,
    pre,
    reframe,
    post,
    policies: {
      personProtection: 'fail-closed',
      browserFallback: 'degrade',
      shadow: shadowPolicy,
      logos: logosPolicy,
      toneSync: toneMode,
      ...(artifact.maxEnlargement !== undefined ? { maxEnlargement: artifact.maxEnlargement } : {}),
      ...(artifact.whenTooSmall !== undefined ? { whenTooSmall: artifact.whenTooSmall } : {}),
      ...(artifact.keepSizeMinFill !== undefined ? { keepSizeMinFill: artifact.keepSizeMinFill } : {}),
    },
    ...(replacementAsset ? { replacementAsset } : {}),
    ...(options?.sourceMethodDigest ? { sourceMethodDigest: options.sourceMethodDigest } : {}),
  };
}

/** Builds a clean role-bound catalogue framing program directly from catalogue layout requirements. */
export function buildCatalogueFramingRoleProgram(options: {
  readonly templateId?: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly background?: Rgb;
  readonly removeCornerMarks?: boolean;
  readonly shadow?: 'keep' | 'remove';
  readonly toneSync?: 'preserve' | 'set-median';
  readonly maxEnlargement?: number;
}): RoleProgram {
  const bg: Rgb = options.background ?? [255, 255, 255];
  const cloneBg = (): Rgb => [bg[0], bg[1], bg[2]];
  const shadow = options.shadow ?? 'remove';
  const removeCornerMarks = options.removeCornerMarks ?? true;
  const pre: RoleLayer[] = [];
  if (removeCornerMarks) {
    pre.push({
      id: 'remove-corner-marks',
      kind: 'patch',
      intent: 'Remove any old corner brand badge while keeping the product intact.',
      where: { union: [{ role: 'corner-marks' }, { role: 'learned-brand-marks' }] },
      protect: { union: [{ role: 'subject' }, { role: 'person' }] },
      source: { fill: 'match-ring' },
      browserFallback: { fill: 'match-ring' },
      detail: 'none',
      optional: true,
    });
  }
  pre.push({
    id: 'normalize-backdrop',
    kind: 'patch',
    intent: 'Normalize the backdrop to pure clean catalogue background while protecting the product.',
    where: shadow === 'keep' ? { minus: [{ role: 'backdrop' }, { role: 'cast-shadow' }] } : { role: 'backdrop' },
    protect: { union: [{ role: 'subject' }, { role: 'person' }] },
    source: { fill: cloneBg() },
    browserFallback: { fill: cloneBg() },
    detail: 'none',
  });
  if (options.toneSync === 'set-median') {
    pre.push({
      id: 'match-set-tone',
      kind: 'adjust',
      intent: 'Match product exposure to the catalogue set median within bounded EV limits.',
      where: { role: 'subject' },
      protect: { union: [{ role: 'backdrop' }, { role: 'person' }] },
      node: { type: 'exposure', params: { exposure: 0 } },
      toneSync: { mode: 'set-median', maxExposureEv: 0.5, matchWhiteBalance: true },
      optional: true,
    });
  }
  return {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: options.templateId ?? 'catalogue-framing-v1',
    name: options.name,
    description: 'Role-bound catalogue framing and cleanup program compiled per photo at zero model tokens.',
    execution: 'device-local',
    parameters: [],
    pre,
    reframe: {
      kind: 'frame',
      width: options.width,
      height: options.height,
      square: options.width === options.height,
      margin: options.margin,
      marginPixels: null,
      subject: { role: 'subject' },
      padding: cloneBg(),
      maxEnlargement: options.maxEnlargement ?? 4.0,
      whenTooSmall: 'needs-check',
      keepSizeMinFill: KEEP_SIZE_MIN_FILL,
    },
    post: [],
    policies: {
      personProtection: 'fail-closed',
      browserFallback: 'degrade',
      shadow,
      logos: removeCornerMarks ? 'remove' : 'keep',
      toneSync: options.toneSync ?? 'preserve',
      maxEnlargement: options.maxEnlargement ?? 4.0,
    },
  };
}

/** Standard part IDs in a PartAtlas that correspond to each symbolic role. */
const ROLE_TO_PART_CANDIDATES: Readonly<Record<Exclude<RoleName, 'capability-mask'>, readonly PartId[]>> = Object.freeze({
  subject: ['subject', 'product', 'foreground'],
  backdrop: ['backdrop', 'background', 'sweep'],
  'cast-shadow': ['cast-shadow', 'contact-shadow', 'shadow'],
  'interior-holes': ['interior-holes', 'holes'],
  'corner-marks': ['corner-marks', 'corner-mark', 'corner-badge', 'logo'],
  'margin-text': ['margin-text', 'caption', 'text'],
  person: ['person', 'people'],
  'learned-brand-marks': ['learned-brand-marks', 'learned-marks'],
  'full-frame': ['full-frame'],
});

function sourceKindTag(source: Source): string {
  if ('fill' in source) return `fill:${Array.isArray(source.fill) ? 'rgb' : source.fill}`;
  if ('inpaint' in source) return `inpaint:${source.inpaint}`;
  if ('op' in source) return `op:${source.op}`;
  if ('asset' in source) return `asset:${source.fit}`;
  return 'generative';
}

function sourcePrefersPairedWorker(source: Source): boolean {
  if ('inpaint' in source && source.inpaint === 'lama') return true;
  if ('op' in source && (source.op === 'remove-mark' || source.op === 'recolor-surface')) return true;
  return false;
}

function defaultBrowserFallbackFor(source: Source): Source {
  if ('inpaint' in source && source.inpaint === 'lama') return { inpaint: 'donor' };
  if ('op' in source && source.op === 'remove-mark') return { fill: 'match-ring' };
  return { fill: 'match-ring' };
}

function withFailClosedPersonProtection(protect: MatteExpr | undefined): MatteExpr {
  const personRef: MatteExpr = { part: 'person' };
  if (!protect) return personRef;
  return { union: [protect, personRef] };
}

export interface RoleProgramCompileContext {
  readonly sourceSha256: string;
  readonly atlas: PartAtlas;
  readonly tier: RoleProgramRuntimeTier;
  readonly steerEpoch?: number;
  readonly setSummary?: CatalogueSetSummary;
  readonly photoExposureLog2?: number | null;
  readonly parameters?: RoleProgramParameters;
}

/**
 * Compiles a reusable `RoleProgram` into a concrete per-photo `LayerProgram` at 0 LLM tokens.
 * Resolves symbolic roles against `atlas`, enforces fail-closed person protection on every layer,
 * and degrades worker-preferred sources in `browser-only` mode rather than refusing.
 */
export function compileRoleProgramToLayerProgram(
  template: RoleProgram,
  context: RoleProgramCompileContext,
): RoleProgramCompileResult {
  const availableParts = new Set(context.atlas.listParts());
  const boundRoles: Record<string, PartId> = {};
  const queries: NamedPartQuery[] = [];
  const addedQueryIds = new Set<string>();
  const missingRequiredRoles = new Set<RoleName>();
  const skippedOptionalLayerIds: string[] = [];
  const degradations: RoleProgramDegradation[] = [];

  const ensureQuery = (query: NamedPartQuery) => {
    if (addedQueryIds.has(query.id)) return;
    addedQueryIds.add(query.id);
    queries.push(query);
  };

  // Person protection is always queried fail-closed.
  ensureQuery({ id: 'person', query: { kind: 'auto-people' } });

  const resolveRole = (role: RoleName, capabilityId?: string): PartId | null => {
    if (role === 'capability-mask') {
      if (!capabilityId) return null;
      const partId = `capability:${capabilityId}`;
      ensureQuery({ id: partId, query: { kind: 'capability-mask', capabilityId } });
      if (availableParts.has(partId)) {
        boundRoles[partId] = partId;
        return partId;
      }
      return null;
    }
    if (role === 'full-frame') {
      boundRoles['full-frame'] = 'full-frame';
      return 'full-frame';
    }
    const candidates = ROLE_TO_PART_CANDIDATES[role];
    for (const candidate of candidates) {
      if (availableParts.has(candidate)) {
        boundRoles[role] = candidate;
        return candidate;
      }
    }
    // Check prefix matches for multi-part classical detections like corner-mark-bottom-right.
    if (role === 'corner-marks') {
      const cornerParts = [...availableParts].filter(id =>
        id.startsWith('corner-mark') || id.startsWith('corner_mark') || id.startsWith('corner-badge') || id === 'logo');
      if (cornerParts.length > 0) {
        boundRoles[role] = cornerParts[0]!;
        return cornerParts[0]!;
      }
    }
    if (role === 'person') {
      boundRoles.person = 'person';
      return 'person';
    }
    return null;
  };

  const compileExpr = (
    expr: RoleMatteExpr,
    optional: boolean,
  ): { readonly matte: MatteExpr | null; readonly missing: RoleName[] } => {
    if ('part' in expr) {
      return { matte: { part: expr.part }, missing: [] };
    }
    if ('role' in expr) {
      if (expr.role === 'corner-marks') {
        const cornerParts = [...availableParts].filter(id =>
          id === 'corner-marks' || id.startsWith('corner-mark') || id.startsWith('corner_mark') || id.startsWith('corner-badge'));
        if (cornerParts.length > 1) {
          boundRoles['corner-marks'] = cornerParts[0]!;
          return { matte: { union: cornerParts.map(part => ({ part })) }, missing: [] };
        }
      }
      const bound = resolveRole(expr.role, expr.role === 'capability-mask' ? expr.capabilityId : undefined);
      if (!bound) {
        return { matte: null, missing: optional ? [] : [expr.role] };
      }
      return { matte: { part: bound }, missing: [] };
    }
    if ('union' in expr) {
      const compiled = expr.union.map(item => compileExpr(item, optional));
      const present = compiled.map(c => c.matte).filter((m): m is MatteExpr => m !== null);
      if (present.length === 0) {
        return { matte: null, missing: compiled.flatMap(c => c.missing) };
      }
      return {
        matte: present.length === 1 ? present[0]! : { union: present },
        missing: [],
      };
    }
    if ('intersect' in expr) {
      const compiled = expr.intersect.map(item => compileExpr(item, optional));
      const missing = compiled.flatMap(c => c.missing);
      if (compiled.some(c => c.matte === null)) return { matte: null, missing };
      const list = compiled.map(c => c.matte!);
      return { matte: list.length === 1 ? list[0]! : { intersect: list }, missing: [] };
    }
    if ('minus' in expr) {
      const left = compileExpr(expr.minus[0], optional);
      if (!left.matte) return left;
      const right = compileExpr(expr.minus[1], true);
      if (!right.matte) return { matte: left.matte, missing: [] };
      return { matte: { minus: [left.matte, right.matte] }, missing: [] };
    }
    if ('ring' in expr) {
      const inner = compileExpr(expr.ring, optional);
      return inner.matte ? { matte: { ring: inner.matte, px: expr.px }, missing: [] } : inner;
    }
    if ('holesOf' in expr) {
      const inner = compileExpr(expr.holesOf, optional);
      return inner.matte ? { matte: { holesOf: inner.matte }, missing: [] } : inner;
    }
    const inner = compileExpr(expr.not, optional);
    return inner.matte ? { matte: { not: inner.matte }, missing: [] } : inner;
  };

  const compileLayers = (roleLayers: readonly RoleLayer[]): { layers: Layer[]; intents: LayerIntent[] } => {
    const layers: Layer[] = [];
    const intents: LayerIntent[] = [];
    for (const roleLayer of roleLayers) {
      const optional = roleLayer.optional === true;
      const whereCompiled = compileExpr(roleLayer.where, optional);
      if (!whereCompiled.matte) {
        if (optional) {
          skippedOptionalLayerIds.push(roleLayer.id);
        } else {
          for (const missing of whereCompiled.missing) missingRequiredRoles.add(missing);
        }
        continue;
      }
      const protectCompiled = roleLayer.protect ? compileExpr(roleLayer.protect, true) : { matte: null, missing: [] };
      const protect = withFailClosedPersonProtection(protectCompiled.matte ?? undefined);

      if (roleLayer.kind === 'adjust') {
        let node = roleLayer.node;
        if (roleLayer.toneSync && context.photoExposureLog2 !== undefined && context.photoExposureLog2 !== null) {
          const targetExp = roleLayer.toneSync.mode === 'reference' && roleLayer.toneSync.referenceLuminance !== undefined
            ? Math.log2(Math.max(0.001, roleLayer.toneSync.referenceLuminance))
            : context.setSummary?.exposureLog2?.median ?? null;
          if (targetExp !== null) {
            const deltaEv = Math.max(
              -roleLayer.toneSync.maxExposureEv,
              Math.min(roleLayer.toneSync.maxExposureEv, targetExp - context.photoExposureLog2),
            );
            if (Math.abs(deltaEv) < 0.03 && optional) {
              skippedOptionalLayerIds.push(roleLayer.id);
              continue;
            }
            node = {
              ...node,
              params: { ...node.params, exposure: Math.round(deltaEv * 1000) / 1000 },
            };
          } else if (optional) {
            skippedOptionalLayerIds.push(roleLayer.id);
            continue;
          }
        }
        layers.push({
          id: roleLayer.id,
          kind: 'adjust',
          where: whereCompiled.matte,
          protect,
          node,
        });
        intents.push({ id: `intent-${roleLayer.id}`, say: roleLayer.intent, layerId: roleLayer.id });
      } else {
        if ('generative' in roleLayer.source) {
          throw new Error('Local role-bound programs cannot compile generative sources.');
        }
        let source: Source = roleLayer.source;
        if (context.tier === 'browser-only' && sourcePrefersPairedWorker(source)) {
          const fallback = roleLayer.browserFallback ?? defaultBrowserFallbackFor(source);
          degradations.push({
            layerId: roleLayer.id,
            requestedSourceKind: sourceKindTag(source),
            fallbackSourceKind: sourceKindTag(fallback),
            note: `Degraded ${sourceKindTag(source)} to ${sourceKindTag(fallback)} in browser-only tier.`,
          });
          source = fallback;
        }
        layers.push({
          id: roleLayer.id,
          kind: 'patch',
          where: whereCompiled.matte,
          protect,
          ...(roleLayer.over !== undefined ? { over: roleLayer.over } : {}),
          source,
          detail: roleLayer.detail,
        });
        intents.push({ id: `intent-${roleLayer.id}`, say: roleLayer.intent, layerId: roleLayer.id });
      }
    }
    return { layers, intents };
  };

  const preCompiled = compileLayers(template.pre);
  const postCompiled = compileLayers(template.post);

  let reframe: ReframeSpec | null = null;
  if (template.reframe) {
    if (template.reframe.kind === 'frame') {
      const subjectCompiled = template.reframe.subject
        ? compileExpr(template.reframe.subject, false)
        : compileExpr({ role: 'subject' }, false);
      if (!subjectCompiled.matte) {
        for (const missing of subjectCompiled.missing) missingRequiredRoles.add(missing);
      }
      reframe = {
        kind: 'frame',
        width: template.reframe.width,
        height: template.reframe.height,
        square: template.reframe.square,
        margin: template.reframe.margin,
        marginPixels: template.reframe.marginPixels,
        ...(subjectCompiled.matte ? { subject: subjectCompiled.matte } : {}),
        padding: template.reframe.padding,
      };
    } else {
      reframe = template.reframe;
    }
  }

  const program: LayerProgram = {
    programId: `${template.templateId}:${context.sourceSha256.slice(0, 12)}`,
    sourceSha256: context.sourceSha256,
    steerEpoch: context.steerEpoch ?? 0,
    intent: [...preCompiled.intents, ...postCompiled.intents],
    queries,
    pre: preCompiled.layers,
    reframe,
    post: postCompiled.layers,
    attempts: [],
  };

  return {
    program,
    boundRoles,
    skippedOptionalLayerIds,
    missingRequiredRoles: [...missingRequiredRoles],
    degradations,
    tokensUsed: 0,
    providerCalls: 0,
  };
}
