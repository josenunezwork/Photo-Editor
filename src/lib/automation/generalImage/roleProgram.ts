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
  NormRect,
  PartAtlas,
  PartId,
  PartQuery,
  PartRef,
  ReframeSpec,
  Rgb,
  Source,
} from './layerProgramTypes';
import { parseNormRect, type LayerProgramWireScene } from './layerProgramContract';
import type { SceneModel } from './sceneModelTypes';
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
import { explicitGeneralImageFramePixelMargin, generalImageFramePreviewSize, isProportionalEnlargement } from './framing';
import {
  ROLE_NAMES,
  ROLE_PROGRAM_LIMITS,
  ROLE_PROGRAM_SCHEMA,
  type CatalogueSetSummary,
  type NamedRoleQuery,
  type RoleColorTarget,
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
  type RoleQuery,
  type RoleRef,
  type RoleReframeSpec,
  type RoleToneSyncBinding,
} from './roleProgramTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Parsing and identity — Validate stored methods and the role-program schema.
//   2. Catalogue templates — Build role programs from qualified methods or a framing request.
//   3. Generalization — Map kept photo edits to reusable roles.
//   4. Photo binding — Resolve roles and protection into an executable layer program.
// Search for "── N." to jump.

// ── 1. Parsing and identity ───────────────────────────────────────────
const ROLE_NAME_SET = new Set<string>(ROLE_NAMES);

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
  // The image task and project method chunks can be entered in either order, so read these bindings at invocation.
  return schema === GENERAL_IMAGE_METHOD_SCHEMA
    || schema === GENERAL_IMAGE_METHOD_SCHEMA_V2
    || schema === GENERAL_IMAGE_METHOD_SCHEMA_V3
    || schema === GENERAL_IMAGE_METHOD_SCHEMA_V4
    || schema === GENERAL_IMAGE_METHOD_SCHEMA_V5;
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

const validBoxFraction = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= -0.5 && value <= 1.5;

function parseRoleBoxLeaf(value: unknown): RoleMatteExpr | null {
  const node = readExactDataRecord(value, { required: ['box'], optional: ['of'] });
  const box = node ? readExactDataRecord(node.box, { required: ['x0', 'y0', 'x1', 'y1'] }) : null;
  if (!node || !box || !validBoxFraction(box.x0) || !validBoxFraction(box.y0) || !validBoxFraction(box.x1)
    || !validBoxFraction(box.y1) || box.x0 >= box.x1 || box.y0 >= box.y1) return null;
  const of = node.of === undefined ? undefined : parseRoleRef(node.of);
  if (node.of !== undefined && !of) return null;
  return { box: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 }, ...(of ? { of } : {}) };
}

/** `allowBox`: a fixed-place `{ box }` leaf is admitted in layer `where`/`protect` only, never a frame subject. */
function parseRoleMatteExpr(value: unknown, depth = 0, allowBox = false): RoleMatteExpr | null {
  if (depth > ROLE_PROGRAM_LIMITS.maxMatteDepth || !value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.includes('box')) return allowBox ? parseRoleBoxLeaf(value) : null;
  if (keys.includes('role')) {
    if (obj.role === 'capability-mask') {
      const cap = readExactDataRecord(value, { required: ['role', 'capabilityId'] });
      return cap && validId(cap.capabilityId) ? { role: 'capability-mask', capabilityId: cap.capabilityId } : null;
    }
    const ref = readExactDataRecord(value, { required: ['role'], optional: ['selection'] });
    if (!ref || typeof ref.role !== 'string' || !ROLE_NAME_SET.has(ref.role) || ref.role === 'capability-mask') return null;
    if (ref.selection !== undefined && ref.selection !== 'one' && ref.selection !== 'all') return null;
    return {
      role: ref.role as Exclude<RoleName, 'capability-mask'>,
      ...(ref.selection !== undefined ? { selection: ref.selection } : {}),
    };
  }
  if (keys.includes('part')) {
    const ref = readExactDataRecord(value, { required: ['part'] });
    return ref && validId(ref.part) ? { part: ref.part } : null;
  }
  if (keys.includes('union')) {
    const node = readExactDataRecord(value, { required: ['union'] });
    const list = node ? readDenseDataArray(node.union, ROLE_PROGRAM_LIMITS.maxMatteTerms) : null;
    if (!list || list.length === 0) return null;
    const parsed = list.map(item => parseRoleMatteExpr(item, depth + 1, allowBox));
    return parsed.every(Boolean) ? { union: parsed as RoleMatteExpr[] } : null;
  }
  if (keys.includes('intersect')) {
    const node = readExactDataRecord(value, { required: ['intersect'] });
    const list = node ? readDenseDataArray(node.intersect, ROLE_PROGRAM_LIMITS.maxMatteTerms) : null;
    if (!list || list.length === 0) return null;
    const parsed = list.map(item => parseRoleMatteExpr(item, depth + 1, allowBox));
    return parsed.every(Boolean) ? { intersect: parsed as RoleMatteExpr[] } : null;
  }
  if (keys.includes('minus')) {
    const node = readExactDataRecord(value, { required: ['minus'] });
    const pair = node ? readDenseDataArray(node.minus, 2) : null;
    if (!pair || pair.length !== 2) return null;
    const left = parseRoleMatteExpr(pair[0], depth + 1, allowBox);
    const right = parseRoleMatteExpr(pair[1], depth + 1, allowBox);
    return left && right ? { minus: [left, right] } : null;
  }
  if (keys.includes('ring')) {
    const node = readExactDataRecord(value, { required: ['ring', 'px'] });
    if (!node || !validInt(node.px, 1, 256)) return null;
    const inner = parseRoleMatteExpr(node.ring, depth + 1, allowBox);
    return inner ? { ring: inner, px: node.px } : null;
  }
  if (keys.includes('holesOf')) {
    const node = readExactDataRecord(value, { required: ['holesOf'] });
    const inner = node ? parseRoleMatteExpr(node.holesOf, depth + 1, allowBox) : null;
    return inner ? { holesOf: inner } : null;
  }
  if (keys.includes('not')) {
    const node = readExactDataRecord(value, { required: ['not'] });
    const inner = node ? parseRoleMatteExpr(node.not, depth + 1, allowBox) : null;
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
    const rec = readExactDataRecord(value, { required: ['asset', 'fit'], optional: ['opacity', 'box'] });
    if (!rec || !validId(rec.asset)) return null;
    if (rec.fit === 'native') {
      return rec.box === undefined && typeof rec.opacity === 'number' && Number.isFinite(rec.opacity) && rec.opacity >= 1 && rec.opacity <= 100
        ? { asset: rec.asset, fit: rec.fit, opacity: rec.opacity } : null;
    }
    if ((rec.fit !== 'contain' && rec.fit !== 'mark' && rec.fit !== 'corner-inset') || rec.opacity !== undefined) return null;
    if (rec.fit === 'corner-inset') return rec.box === undefined ? { asset: rec.asset, fit: rec.fit } : null;
    if (rec.box !== undefined) {
      const box = parseNormRect(rec.box);
      return box ? { asset: rec.asset, fit: rec.fit, box } : null;
    }
    return { asset: rec.asset, fit: rec.fit };
  }
  if ('op' in obj) {
    const rec = readExactDataRecord(value, { required: ['op', 'params'] });
    if (!rec || typeof rec.op !== 'string' || !validId(rec.op) || rec.op === 'match-reference-look') return null;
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
    optional: ['referenceLuminance', 'referenceLinearRgb', 'direction'],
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
  if (rec.direction !== undefined && rec.direction !== 'brighten' && rec.direction !== 'darken' && rec.direction !== 'neutral') {
    return null;
  }
  return {
    mode: rec.mode,
    maxExposureEv: rec.maxExposureEv,
    matchWhiteBalance: rec.matchWhiteBalance,
    ...(rec.referenceLuminance !== undefined ? { referenceLuminance: rec.referenceLuminance } : {}),
    ...(rec.referenceLinearRgb !== undefined
      ? { referenceLinearRgb: rec.referenceLinearRgb as readonly [number, number, number] | null }
      : {}),
    ...(rec.direction !== undefined ? { direction: rec.direction } : {}),
  };
}

function parseColorTarget(value: unknown): RoleColorTarget | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === 'explicit') {
    const rec = readExactDataRecord(value, { required: ['kind', 'rgb'] });
    return rec && validRgb(rec.rgb) ? { kind: 'explicit', rgb: [rec.rgb[0], rec.rgb[1], rec.rgb[2]] } : null;
  }
  if (kind === 'scene-role') {
    const rec = readExactDataRecord(value, { required: ['kind', 'role'] });
    return rec && (rec.role === 'backdrop' || rec.role === 'surround')
      ? { kind: 'scene-role', role: rec.role }
      : null;
  }
  return null;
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
    const where = parseRoleMatteExpr(rec.where, 0, true);
    const protect = rec.protect === undefined ? undefined : parseRoleMatteExpr(rec.protect, 0, true);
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
      optional: ['protect', 'over', 'colorTarget', 'browserFallback', 'optional'],
    });
    if (!rec || !validId(rec.id) || !validText(rec.intent, 240)) return null;
    if (rec.detail !== 'none' && rec.detail !== 'preserve-hf' && rec.detail !== 'match-grain') return null;
    const where = parseRoleMatteExpr(rec.where, 0, true);
    const protect = rec.protect === undefined ? undefined : parseRoleMatteExpr(rec.protect, 0, true);
    const source = parseLocalSource(rec.source);
    const colorTarget = rec.colorTarget === undefined ? undefined : parseColorTarget(rec.colorTarget);
    const browserFallback = rec.browserFallback === undefined ? undefined : parseLocalSource(rec.browserFallback);
    if (!where || (rec.protect !== undefined && !protect) || !source
      || (rec.colorTarget !== undefined && !colorTarget)
      || (rec.browserFallback !== undefined && !browserFallback)) {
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
      ...(colorTarget ? { colorTarget } : {}),
      ...(browserFallback ? { browserFallback } : {}),
      ...(rec.optional ? { optional: true } : {}),
    };
  }
  return null;
}

function parseRoleReframe(value: unknown, bindRememberedGeometry: boolean): RoleReframeSpec | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  const validSize = (width: unknown, height: unknown) =>
    (bindRememberedGeometry && width === 0 && height === 0) || validRoleReframeSize(width, height);
  if (kind === 'frame') {
    const rec = readExactDataRecord(value, {
      required: ['kind', 'width', 'height', 'square', 'margin', 'marginPixels', 'padding'],
      optional: ['subject', 'maxEnlargement', 'whenTooSmall', 'keepSizeMinFill'],
    });
    if (!rec || !validSize(rec.width, rec.height)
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
      width: rec.width as number,
      height: rec.height as number,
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
    if (!rec || !validSize(rec.width, rec.height)) return null;
    if (rec.rotationDegrees !== null && !validFinite(rec.rotationDegrees, -15, 15)) return null;
    return { kind: 'straighten', width: rec.width as number, height: rec.height as number, rotationDegrees: rec.rotationDegrees };
  }
  if (kind === 'upscale') {
    const rec = readExactDataRecord(value, { required: ['kind', 'scale', 'width', 'height'] });
    if (!rec || !validFinite(rec.scale, 1, 4)
      || !validSize(rec.width, rec.height)) return null;
    return { kind: 'upscale', scale: rec.scale, width: rec.width as number, height: rec.height as number };
  }
  return null;
}

function validRoleReframeSize(width: unknown, height: unknown): boolean {
  return validInt(width, 16, ROLE_PROGRAM_LIMITS.maxDimension) && validInt(height, 16, ROLE_PROGRAM_LIMITS.maxDimension);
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
    optional: ['pngBase64', 'placement'],
  });
  if (!rec || !validId(rec.assetId) || typeof rec.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(rec.sha256)) return null;
  if (!validInt(rec.width, 1, 1024) || !validInt(rec.height, 1, 1024)) return null;
  if (rec.corner !== 'top-left' && rec.corner !== 'top-right' && rec.corner !== 'bottom-left' && rec.corner !== 'bottom-right') return null;
  if (!validFinite(rec.size, 0.05, 0.35) || !validFinite(rec.insetX, 0, 0.15) || !validFinite(rec.insetY, 0, 0.15)) return null;
  if (rec.placement !== undefined && rec.placement !== 'canvas-anchor' && rec.placement !== 'surface-quad') return null;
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
    ...(rec.placement !== undefined ? { placement: rec.placement } : {}),
    ...(rec.pngBase64 !== undefined ? { pngBase64: rec.pngBase64 } : {}),
  };
}

function parseRoleRef(value: unknown): RoleRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if ('role' in obj) {
    if (obj.role === 'capability-mask') {
      const cap = readExactDataRecord(value, { required: ['role', 'capabilityId'] });
      return cap && validId(cap.capabilityId) ? { role: 'capability-mask', capabilityId: cap.capabilityId } : null;
    }
    const ref = readExactDataRecord(value, { required: ['role'], optional: ['selection'] });
    if (!ref || typeof ref.role !== 'string' || !ROLE_NAME_SET.has(ref.role) || ref.role === 'capability-mask') return null;
    if (ref.selection !== undefined && ref.selection !== 'one' && ref.selection !== 'all') return null;
    return {
      role: ref.role as Exclude<RoleName, 'capability-mask'>,
      ...(ref.selection !== undefined ? { selection: ref.selection } : {}),
    };
  }
  if ('part' in obj) {
    const ref = readExactDataRecord(value, { required: ['part'] });
    return ref && validId(ref.part) ? { part: ref.part } : null;
  }
  return null;
}

function parseRoleQuery(value: unknown): RoleQuery | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === 'auto-people') {
    const rec = readExactDataRecord(value, { required: ['kind'] });
    return rec ? { kind: 'auto-people' } : null;
  }
  if (kind === 'auto-hardware' || kind === 'interior-holes') {
    const rec = readExactDataRecord(value, { required: ['kind', 'inside'] });
    const inside = rec ? parseRoleRef(rec.inside) : null;
    return rec && inside ? { kind, inside } : null;
  }
  if (kind === 'capability-mask') {
    const rec = readExactDataRecord(value, { required: ['kind', 'capabilityId'] });
    return rec && validId(rec.capabilityId) ? { kind: 'capability-mask', capabilityId: rec.capabilityId } : null;
  }
  if (kind === 'find') {
    const rec = readExactDataRecord(value, { required: ['kind', 'noun', 'count'], optional: ['within'] });
    if (!rec || !validText(rec.noun, 120) || (rec.count !== 'one' && rec.count !== 'all')) return null;
    const within = rec.within === undefined ? undefined : parseRoleRef(rec.within);
    if (rec.within !== undefined && !within) return null;
    return { kind: 'find', noun: rec.noun, count: rec.count, ...(within ? { within } : {}) };
  }
  return null;
}

function parseNamedRoleQueries(value: unknown): readonly NamedRoleQuery[] | null {
  const list = readDenseDataArray(value, ROLE_PROGRAM_LIMITS.maxQueries);
  if (!list) return null;
  const seen = new Set<string>();
  const out: NamedRoleQuery[] = [];
  for (const item of list) {
    const rec = readExactDataRecord(item, { required: ['id', 'query'] });
    const query = rec ? parseRoleQuery(rec.query) : null;
    if (!rec || !validId(rec.id) || seen.has(rec.id) || !query) return null;
    seen.add(rec.id);
    out.push({ id: rec.id, query });
  }
  return out;
}

/** Structural fail-closed parser for a serialized `RoleProgram`. */
export function parseRoleProgram(value: unknown, options?: Readonly<{ bindRememberedGeometry: true }>): RoleProgram | null {
  try {
    canonicalStableJson(value, ROLE_JSON_BUDGET);
  } catch {
    return null;
  }
  const rec = readExactDataRecord(value, {
    required: ['schema', 'templateId', 'name', 'description', 'execution', 'parameters', 'pre', 'reframe', 'post', 'policies'],
    optional: ['queries', 'replacementAsset', 'sourceMethodDigest'],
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
  const queries = rec.queries === undefined ? undefined : parseNamedRoleQueries(rec.queries);
  if (rec.queries !== undefined && !queries) return null;
  const paramNames = (parameters as GeneralImageMethodParameter[]).map(p => p.name);
  const layerIds = [...(pre as RoleLayer[]), ...(post as RoleLayer[])].map(l => l.id);
  if (new Set(paramNames).size !== paramNames.length || new Set(layerIds).size !== layerIds.length) return null;
  const reframe = rec.reframe === null ? null : parseRoleReframe(rec.reframe, options?.bindRememberedGeometry === true);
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
    ...(queries && queries.length > 0 ? { queries } : {}),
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

// ── 2. Catalogue templates ────────────────────────────────────────────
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
      union: [{ role: 'corner-marks', selection: 'all' }, { role: 'learned-brand-marks' }],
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
      ...(mark.placement ? { placement: mark.placement } : {}),
    };
    const source: Source = mark.placement
      ? { asset: assetId, fit: 'native', opacity: 100 }
      : { asset: assetId, fit: 'contain' };
    post.push({
      id: 'place-replacement-mark',
      kind: 'patch',
      intent: `Place the shop brand mark in the ${mark.corner} corner.`,
      where: { role: 'brand-mark-slot' },
      protect: { union: [makeSubjectWhere(), { role: 'person' }] },
      source,
      browserFallback: { ...source },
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
      where: { union: [{ role: 'corner-marks', selection: 'all' }, { role: 'learned-brand-marks' }] },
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

// ── 3. Generalization ─────────────────────────────────────────────────
/** Standard part IDs in a PartAtlas that correspond to each symbolic role. */
const ROLE_TO_PART_CANDIDATES: Readonly<Record<Exclude<RoleName, 'capability-mask'>, readonly PartId[]>> = Object.freeze({
  subject: ['subject', 'product', 'foreground'],
  backdrop: ['backdrop', 'background', 'sweep'],
  'cast-shadow': ['cast-shadow', 'shadow'],
  'contact-shadow': ['contact-shadow'],
  'interior-holes': ['interior-holes', 'holes:product', 'holes'],
  hardware: ['hardware', 'auto-hardware', 'auto_hardware'],
  'corner-marks': ['corner-marks', 'corner-mark', 'corner-badge', 'logo'],
  'margin-text': ['margin-text', 'margin-mark:0', 'caption', 'text:overlay', 'text'],
  floor: ['floor'],
  wall: ['wall'],
  'glass-pane': ['glass-pane:bank', 'glass-pane'],
  person: ['person', 'people', 'auto-people'],
  'learned-brand-marks': ['learned-brand-marks', 'learned-marks'],
  'brand-mark-slot': ['brand-mark-slot'],
  'full-frame': ['whole-photo', 'full-frame'],
});

/** Maps a concrete SceneModel/PartAtlas part id + kind to its canonical symbolic RoleName (or null if single-photo). */
export function partToSymbolicRole(partId: PartId, partKind?: string): Exclude<RoleName, 'capability-mask'> | null {
  if (partId === 'whole-photo' || partId === 'full-frame') return 'full-frame';
  if (partId === 'brand-mark-slot') return 'brand-mark-slot';
  if (partId === 'learned-brand-marks' || partId === 'learned-marks') return 'learned-brand-marks';
  if (partId === 'product' || partId === 'subject' || partId === 'foreground' || partKind === 'product') return 'subject';
  if (partId === 'backdrop' || partId === 'background' || partId === 'sweep' || partKind === 'backdrop') return 'backdrop';
  if (partId === 'cast-shadow' || partKind === 'cast-shadow') return 'cast-shadow';
  if (partId === 'contact-shadow' || partKind === 'contact-shadow') return 'contact-shadow';
  if (partId === 'interior-holes' || partId.startsWith('holes:') || partKind === 'interior-hole') return 'interior-holes';
  if (partId === 'hardware' || partId === 'auto-hardware' || partId === 'auto_hardware' || partKind === 'hardware') return 'hardware';
  if (partId === 'floor' || partKind === 'floor') return 'floor';
  if (partId === 'wall' || partKind === 'wall') return 'wall';
  if (partId === 'person' || partId === 'people' || partId === 'auto-people' || partId.startsWith('person:') || partKind === 'person') {
    return 'person';
  }
  if (partId === 'glass-pane' || partId.startsWith('glass-pane:') || partKind === 'glass-pane') return 'glass-pane';
  if (
    partId === 'corner-marks'
    || partId.startsWith('corner-mark')
    || partId.startsWith('corner_mark')
    || partId.startsWith('corner-badge')
    || partId === 'logo'
    || partKind === 'logo'
  ) {
    return 'corner-marks';
  }
  if (
    partId === 'margin-text'
    || partId.startsWith('margin-mark')
    || partId === 'text:overlay'
    || partId === 'caption'
    || partKind === 'text'
  ) {
    return 'margin-text';
  }
  return null;
}

/**
 * How many separate products a subject mask holds, counted conservatively: a missed hold falls back to running the
 * automation as before, a false hold stops a good photo. The mask goes onto a `grid × grid` lattice where a cell is on
 * if ANY pixel in it is on (thin wires and handles survive). Blobs closer than `bridgeShortSide` of the frame's shorter
 * side join (a shadow, reflection, saucer or cap); blobs stacked in one column (their x-spans overlap by
 * `stackOverlap` of the narrower) join; blobs touching the same frame edge join (one product cut by the frame). A blob
 * then counts only if it holds `minTotalShare` of the subject area and `minLargestShare` of the largest blob, both
 * measured in SUBSTANTIAL cells (1 each): a cell holding a pixel whose 8-connected pixel component spans at least
 * `substantialCells` cell sides (the larger of its bounding box's width and height). A wire at any angle, a dash
 * longer than that and a solid part all span it; a speck or a compact dust clump of k pixels spans about sqrt(k), so
 * dust only joins things and never counts. A solid part weighs the same per cell as a wire, so it does not outweigh a
 * wire-frame product. Any-pixel cells drive connectivity.
 */
export const SUBJECT_COMPONENT_LIMITS = Object.freeze({
  grid: 128, bridgeShortSide: 0.09, minTotalShare: 0.15, minLargestShare: 0.25, stackOverlap: 0.5, substantialCells: 2,
});

/** Products in a subject mask: `count` (0 when empty) and whether two or more of them may be one product's parts. */
export type SubjectProductsV1 = Readonly<{ count: number; ambiguous: boolean }>;

/** Separate products in a mask, as a number: two or more for clearly separate products and for ambiguous ones. */
export function countSubjectComponents(values: ArrayLike<number>, width: number, height: number, threshold = 127): number {
  return countSubjectProducts(values, width, height, threshold).count;
}

export function countSubjectProducts(values: ArrayLike<number>, width: number, height: number, threshold = 127): SubjectProductsV1 {
  const { grid, bridgeShortSide, minTotalShare, minLargestShare, stackOverlap, substantialCells } = SUBJECT_COMPONENT_LIMITS;
  if (width <= 0 || height <= 0 || values.length < width * height) return { count: 0, ambiguous: false };
  const cells = grid * grid;
  const cellX = new Int32Array(width);
  for (let x = 0; x < width; x++) cellX[x] = Math.min(grid - 1, Math.floor((x * grid) / width));
  // One pass over the mask as row runs: a cell is on (for connectivity) if any pixel in it is on. Runs join one pixel
  // component, which keeps its bounding box, when they are 8-connected or a knight's move apart (a 1 px line drawn
  // one pixel per row or column at a shallow or steep slope steps two pixels across). Dust stays apart unless dense.
  const runX0: number[] = [], runX1: number[] = [], runRow: number[] = [], up: number[] = [];
  const boxX0: number[] = [], boxX1: number[] = [], boxY0: number[] = [], boxY1: number[] = [];
  const root = (i: number): number => {
    while (up[i] !== i) { up[i] = up[up[i]!]!; i = up[i]!; }
    return i;
  };
  const on = new Uint8Array(cells);
  const join = (q: number, id: number) => {
    const a = root(q), b = root(id);
    if (a === b) return;
    up[b] = a;
    boxX0[a] = Math.min(boxX0[a]!, boxX0[b]!); boxX1[a] = Math.max(boxX1[a]!, boxX1[b]!);
    boxY0[a] = Math.min(boxY0[a]!, boxY0[b]!); boxY1[a] = Math.max(boxY1[a]!, boxY1[b]!);
  };
  let above2 = 0, above = 0, aboveEnd = 0;
  for (let y = 0; y < height; y++) {
    const row = Math.min(grid - 1, Math.floor((y * grid) / height)) * grid;
    const base = y * width, rowStart = runX0.length;
    let p = above, p2 = above2;
    for (let x = 0; x < width; x++) {
      if (values[base + x]! <= threshold) continue;
      const x0 = x;
      while (x + 1 < width && values[base + x + 1]! > threshold) x++;
      const id = runX0.length;
      runX0.push(x0); runX1.push(x); runRow.push(row); up.push(id);
      boxX0.push(x0); boxX1.push(x); boxY0.push(y); boxY1.push(y);
      on.fill(1, row + cellX[x0]!, row + cellX[x]! + 1);
      // Row above: within two pixels across. Two rows up: within one pixel across.
      while (p < aboveEnd && runX1[p]! < x0 - 2) p++;
      for (let q = p; q < aboveEnd && runX0[q]! <= x + 2; q++) join(q, id);
      while (p2 < above && runX1[p2]! < x0 - 1) p2++;
      for (let q = p2; q < above && runX0[q]! <= x + 1; q++) join(q, id);
    }
    above2 = above; above = rowStart; aboveEnd = runX0.length;
  }
  if (runX0.length === 0) return { count: 0, ambiguous: false };
  // Area weight: 1 per cell holding a pixel of a component that spans `substantialCells` cell sides.
  const minSpan = Math.max(2, (substantialCells * Math.min(width, height)) / grid);
  const weight = new Uint8Array(cells);
  for (let i = 0; i < runX0.length; i++) {
    const r = root(i);
    if (Math.max(boxX1[r]! - boxX0[r]!, boxY1[r]! - boxY0[r]!) + 1 >= minSpan) weight.fill(1, runRow[i]! + cellX[runX0[i]!]!, runRow[i]! + cellX[runX1[i]!]! + 1);
  }
  let total = 0;
  for (let i = 0; i < cells; i++) total += weight[i]!;
  // Nothing substantial (a subject smaller than two cells, or only specks): one product at most.
  if (total === 0) return { count: 1, ambiguous: false };
  // Half the bridge on each side, in cells of each axis, so a gap up to the bridge closes.
  const halfBridge = (bridgeShortSide * Math.min(width, height)) / 2;
  const rx = Math.max(1, Math.round((halfBridge * grid) / width));
  const ry = Math.max(1, Math.round((halfBridge * grid) / height));
  const grown = new Uint8Array(cells);
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!on[y * grid + x]) continue;
      for (let yy = Math.max(0, y - ry); yy <= Math.min(grid - 1, y + ry); yy++) {
        grown.fill(1, yy * grid + Math.max(0, x - rx), yy * grid + Math.min(grid - 1, x + rx) + 1);
      }
    }
  }
  type Blob = { area: number; x0: number; x1: number; y0: number; y1: number; edges: number };
  const blobs: Blob[] = [];
  const label = new Int32Array(cells);
  const stack: number[] = [];
  for (let start = 0; start < cells; start++) {
    if (!grown[start] || label[start]) continue;
    const blob: Blob = { area: 0, x0: grid, x1: -1, y0: grid, y1: -1, edges: 0 };
    label[start] = blobs.length + 1;
    stack.push(start);
    while (stack.length > 0) {
      const index = stack.pop()!;
      const x = index % grid, y = (index - x) / grid;
      if (on[index]) {
        blob.area += weight[index]!;
        blob.x0 = Math.min(blob.x0, x);
        blob.x1 = Math.max(blob.x1, x);
        blob.y0 = Math.min(blob.y0, y);
        blob.y1 = Math.max(blob.y1, y);
        if (x === 0) blob.edges |= 1;
        if (x === grid - 1) blob.edges |= 2;
        if (y === 0) blob.edges |= 4;
        if (y === grid - 1) blob.edges |= 8;
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= grid || yy >= grid) continue;
          const n = yy * grid + xx;
          if (grown[n] && !label[n]) { label[n] = blobs.length + 1; stack.push(n); }
        }
      }
    }
    if (blob.x1 >= 0) blobs.push(blob); // dust-only blobs (area 0) still join by edge and column, as before
  }
  // Drop centered, near-full-width caption/price banners in a separate top or bottom band before joining, like dust:
  // they must not count as a second product, inflate the total-area floor, or transitively bridge two products in
  // union-find. Requiring >= 65% frame span, horizontal centering (within 10% of frame center), and horizontal overlap
  // with a substantial non-caption blob prevents dropping a real short wide product (pen, sunglasses, strap) in a
  // margin band or a lone wide product (e.g. a ruler near an edge).
  const isCaptionCandidate = (b: Blob) => {
    if (b.area === 0) return false;
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
    const inMarginBand = (b.y1 + 1) / grid <= 0.22 || b.y0 / grid >= 0.78;
    const wideBanner = bw / grid >= 0.65 && Math.abs((b.x0 + b.x1 + 1) / (2 * grid) - 0.5) <= 0.1;
    return inMarginBand && wideBanner && bh / grid <= 0.135 && bw * width >= 2.5 * bh * height;
  };
  const nonCaptionAll = blobs.filter((b) => b.area > 0 && !isCaptionCandidate(b));
  const maxNonCaption = nonCaptionAll.reduce((m, b) => Math.max(m, b.area), 0);
  // Ignore tiny non-caption crumbs (< minLargestShare of the main product) when checking band separation so a stray
  // corner speck beside a caption never blocks dropping the banner.
  const nonCaption = nonCaptionAll.filter((b) => b.area >= minLargestShare * maxNonCaption);
  const activeBlobs = nonCaption.length > 0
    ? blobs.filter((b) => {
      if (
        !isCaptionCandidate(b)
        || !nonCaption.every((o) => b.y1 < o.y0 || b.y0 > o.y1)
        || !nonCaption.some((o) => Math.min(b.x1, o.x1) >= Math.max(b.x0, o.x0))
      ) return true;
      total -= b.area;
      return false;
    })
    : blobs;
  // Join stacked blobs and blobs cut by the same frame edge (union-find), then apply the size floors. Mask geometry
  // cannot always tell one product's parts from two products, so two join rules run and give three outcomes:
  // - sure: they read as one product's parts. A small part (cap, lid, tag, dust) within two bridges, or within three
  //   and a half when it sits above the larger part and is at least 0.7 of its width (a cap or lid on top); legs of one
  //   product cut by a frame edge (each far longer across the edge than along it) within three and a half bridges, or
  //   within five when both are slender (>= 4.2x in real pixels) and closely match in width, length (>= 0.85x) and
  //   area (>= 0.8x, e.g. matching stool legs); or
  //   two parts of agreeing width within two bridges (the dilation already closed the first). The 3.5 limits cover the
  //   pinned cap + label and U-shape singles (gap 300 of 1000) without merging thicker bottles (aspect <= 4) at gap
  //   350-400. A band within one cell of a limit stays apart.
  // - maybe: they could be one product's parts. Within four bridges, parts of unequal area (a lid, label, reflection or
  //   shadow), stacked parts whose widths differ over 2x (a base or shadow), or legs at least half again as long across
  //   the edge as along it.
  // - pair: two freestanding side-by-side components of agreeing area (~0.8x), shape and height (a mirrored pair such
  //   as earrings or shoes) are held as ambiguous rather than asserted as two different products.
  // Sure joins give one product: 1. Two or more even with maybe joins (and not a mirrored pair): clearly separate
  // products. Between: ambiguous, held for review rather than guessed either way.
  const bridgeX = 2 * rx, bridgeY = 2 * ry;
  const agree = (p: number, q: number) => Math.min(p, q) >= 0.5 * Math.max(p, q);
  const tightAgree = (p: number, q: number) => Math.min(p, q) >= 0.85 * Math.max(p, q);
  const componentsJoinedBy = (maybe: boolean): Blob[] => {
    const parent = activeBlobs.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < activeBlobs.length; i++) {
      for (let j = i + 1; j < activeBlobs.length; j++) {
        const a = activeBlobs[i]!, b = activeBlobs[j]!;
        const aw = a.x1 - a.x0 + 1, bw = b.x1 - b.x0 + 1, ah = a.y1 - a.y0 + 1, bh = b.y1 - b.y0 + 1;
        const small = Math.min(a.area, b.area), large = Math.max(a.area, b.area);
        const part = small < 0.5 * large;
        const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1;
        const gapY = Math.max(b.y0 - a.y1, a.y0 - b.y1) - 1, gapX = Math.max(b.x0 - a.x1, a.x0 - b.x1) - 1;
        const within = (gap: number, bridge: number, bridges: number) => gap + 1 < bridges * bridge;
        const smallOnTop = (a.area <= b.area ? a.y1 < b.y0 : b.y1 < a.y0);
        const shared = a.edges & b.edges;
        const acrossX = (shared & 12) !== 0, acrossY = (shared & 3) !== 0; // top/bottom: along x; left/right: along y
        const gapAlong = acrossX ? gapX : gapY, bridgeAlong = acrossX ? bridgeX : bridgeY;
        const isStacked = overlap >= stackOverlap * Math.min(aw, bw);
        const legsOf = (k: number) => (acrossX && ah >= k * aw && bh >= k * bw) || (acrossY && aw >= k * ah && bw >= k * bh);
        const legsOfPx = (k: number) =>
          (acrossX && ah * height >= k * aw * width && bh * height >= k * bw * width)
          || (acrossY && aw * width >= k * ah * height && bw * width >= k * bh * height);
        const slenderLegs = legsOfPx(4.2) && tightAgree(aw, bw) && tightAgree(ah, bh)
          && Math.min(a.area, b.area) >= 0.8 * Math.max(a.area, b.area);
        let joined: boolean;
        if (!maybe) {
          const capOnTop = smallOnTop && Math.min(aw, bw) >= 0.7 * Math.max(aw, bw);
          const stacked = isStacked && ((part && within(gapY, bridgeY, capOnTop ? 3.5 : 2))
            || (agree(aw, bw) && within(gapY, bridgeY, 2)));
          const edgeCut = shared !== 0 && ((part && within(gapAlong, bridgeAlong, 2))
            || (legsOf(2) && within(gapAlong, bridgeAlong, 3.5))
            || (slenderLegs && within(gapAlong, bridgeAlong, 5))
            || (acrossX && agree(aw, bw) && within(gapX, bridgeX, 2))
            || (acrossY && agree(ah, bh) && within(gapY, bridgeY, 2)));
          joined = stacked || edgeCut;
        } else {
          const unequal = small < 0.8 * large;
          const stacked = isStacked && within(gapY, bridgeY, 4) && (unequal || !agree(aw, bw));
          const edgeCut = shared !== 0 && ((within(gapAlong, bridgeAlong, 4) && (unequal || legsOf(1.5)))
            || (slenderLegs && within(gapAlong, bridgeAlong, 5)));
          joined = stacked || edgeCut;
        }
        // Dust (area 0) joins anything it touches by column or edge, as before; the size floors drop it either way.
        if (joined || (small === 0 && (isStacked || shared !== 0))) parent[find(i)] = find(j);
      }
    }
    const merged = new Map<number, Blob>();
    // Skip dust (area 0) when aggregating boxes and edges so backdrop specks never distort a product's shape or edge bits.
    activeBlobs.forEach((blob, i) => {
      if (blob.area === 0) return;
      const r = find(i);
      const prev = merged.get(r);
      if (!prev) {
        merged.set(r, { ...blob });
      } else {
        prev.area += blob.area;
        prev.x0 = Math.min(prev.x0, blob.x0);
        prev.x1 = Math.max(prev.x1, blob.x1);
        prev.y0 = Math.min(prev.y0, blob.y0);
        prev.y1 = Math.max(prev.y1, blob.y1);
        prev.edges |= blob.edges;
      }
    });
    const largest = Math.max(...[...merged.values()].map((c) => c.area));
    const kept: Blob[] = [];
    for (const comp of merged.values()) {
      if (comp.area >= minTotalShare * total && comp.area >= minLargestShare * largest) kept.push(comp);
    }
    return kept;
  };
  const isMirroredPair = (a: Blob, b: Blob): boolean => {
    if (a.edges !== 0 || b.edges !== 0) return false;
    const aw = a.x1 - a.x0 + 1, bw = b.x1 - b.x0 + 1, ah = a.y1 - a.y0 + 1, bh = b.y1 - b.y0 + 1;
    const overlapX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1;
    if (overlapX > 0.2 * Math.min(aw, bw)) return false;
    const overlapY = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
    const maxH = Math.max(ah, bh);
    const cyA = (a.y0 + a.y1) / 2, cyB = (b.y0 + b.y1) / 2;
    if (overlapY < 0.6 * maxH || Math.abs(cyA - cyB) > 0.25 * maxH) return false;
    const areaClose = Math.min(a.area, b.area) >= 0.75 * Math.max(a.area, b.area);
    const shapeClose = Math.min(aw, bw) >= 0.75 * Math.max(aw, bw) && Math.min(ah, bh) >= 0.75 * Math.max(ah, bh);
    return areaClose && shapeClose;
  };
  const sureParts = componentsJoinedBy(false);
  const sure = Math.max(1, sureParts.length);
  if (sure === 1) return { count: 1, ambiguous: false };
  const pair = sureParts.length === 2 && isMirroredPair(sureParts[0]!, sureParts[1]!);
  return { count: sure, ambiguous: pair || Math.max(1, componentsJoinedBy(true).length) === 1 };
}

function subjectMaskOf(atlas: PartAtlas): Uint8Array {
  const { width, height } = atlas.workingSize;
  const merged = new Uint8Array(Math.max(0, width * height));
  for (const id of atlas.listParts()) {
    if (partToSymbolicRole(id, atlas.getPartMeta?.({ part: id })?.kind) !== 'subject') continue;
    const mask = atlas.getMask({ part: id }, 'working');
    if (!mask || mask.length < merged.length) continue;
    for (let i = 0; i < merged.length; i++) if (mask[i]! > 127) merged[i] = 255;
  }
  return merged;
}

/** Separate products across every subject part of a photo (aliases of one product overlap and union into one). */
export function subjectProductCountV1(atlas: PartAtlas): number {
  return subjectProductsV1(atlas).count;
}

/** Like subjectProductCountV1, with whether two or more may be one product's parts (held as ambiguous, not as two). */
export function subjectProductsV1(atlas: PartAtlas): SubjectProductsV1 {
  const { width, height } = atlas.workingSize;
  return countSubjectProducts(subjectMaskOf(atlas), width, height);
}

/**
 * The template id of a recorded program carrying "hold if more than one product". Only this program counts products;
 * on two or more the subject is ambiguous and required, whatever its layers name.
 */
export const RECORDED_HOLD_ONE_TEMPLATE_ID = 'recorded-automation-hold-one';

const MULTI_INSTANCE_ROLES = new Set<RoleName>(['margin-text', 'corner-marks', 'interior-holes', 'glass-pane']);

const EXPLICIT_NAMED_RGB: Readonly<Record<string, Rgb>> = Object.freeze({
  white: [255, 255, 255],
  'pure white': [255, 255, 255],
  black: [18, 18, 20],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  'light gray': [224, 224, 224],
  'light grey': [224, 224, 224],
  slate: [96, 112, 128],
  'slate blue': [88, 108, 134],
  navy: [32, 48, 86],
  'navy blue': [32, 48, 86],
  blue: [44, 96, 178],
  red: [188, 42, 42],
  green: [46, 130, 74],
  'forest green': [36, 92, 56],
  tan: [186, 162, 126],
  beige: [210, 194, 164],
  yellow: [224, 192, 52],
  orange: [216, 116, 40],
  charcoal: [56, 58, 62],
});

function extractExplicitGoalRgbs(goal: string): readonly Rgb[] {
  const out: Rgb[] = [];
  const hexRe = /#([0-9a-f]{6})\b/gi;
  let hexMatch: RegExpExecArray | null;
  while ((hexMatch = hexRe.exec(goal)) !== null) {
    const hex = hexMatch[1]!;
    out.push([
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ]);
  }
  const lower = goal.toLowerCase();
  for (const [name, rgb] of Object.entries(EXPLICIT_NAMED_RGB)) {
    const escaped = name.replace(/\s+/g, '\\s+');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) out.push(rgb);
  }
  return out;
}

function rgbClose(a: Rgb, b: Rgb, maxDiff = 28): boolean {
  return Math.abs(a[0] - b[0]) <= maxDiff
    && Math.abs(a[1] - b[1]) <= maxDiff
    && Math.abs(a[2] - b[2]) <= maxDiff;
}

function rgbMatchesExplicitGoal(rgb: Rgb, explicitRgbs: readonly Rgb[]): boolean {
  return explicitRgbs.some(candidate => rgbClose(rgb, candidate, 32));
}

function hasExplicitNumericToneAmount(goal: string): boolean {
  return /\b(?:[+-]?\d+(?:\.\d+)?\s*(?:ev|stops?|%))\b/i.test(goal);
}

/** Converts an 8-bit sRGB luma (0..255) to scene-linear luminance (0..1). */
export function srgbLumaToLinear(luma255: number): number {
  const c = Math.max(0, Math.min(1, luma255 / 255));
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function goalAsksForAllOfRole(goal: string, role: RoleName): boolean {
  const lower = goal.toLowerCase();
  if (/\b(?:all|both|every)\b/.test(lower)) return true;
  if (role === 'margin-text' && /\b(?:captions|labels|watermarks)\b/.test(lower)) return true;
  if (role === 'corner-marks' && /\b(?:badges|logos|marks|specks)\b/.test(lower)) return true;
  return false;
}

function primaryRoleFromMatteExpr(expr: RoleMatteExpr): RoleName | null {
  if ('role' in expr) return expr.role;
  if ('part' in expr) return partToSymbolicRole(expr.part);
  if ('union' in expr) {
    for (const child of expr.union) {
      const r = primaryRoleFromMatteExpr(child);
      if (r && r !== 'full-frame') return r;
    }
    return expr.union[0] ? primaryRoleFromMatteExpr(expr.union[0]) : null;
  }
  if ('intersect' in expr) return expr.intersect[0] ? primaryRoleFromMatteExpr(expr.intersect[0]) : null;
  if ('minus' in expr) return primaryRoleFromMatteExpr(expr.minus[0]);
  if ('ring' in expr) return primaryRoleFromMatteExpr(expr.ring);
  if ('holesOf' in expr) return primaryRoleFromMatteExpr(expr.holesOf);
  if ('box' in expr) return expr.of ? primaryRoleFromMatteExpr(expr.of) : null;
  return primaryRoleFromMatteExpr(expr.not);
}

function extractOpRgb(params: Record<string, unknown>): Rgb | null {
  if (Array.isArray(params.targetRgb) && params.targetRgb.length === 3
    && params.targetRgb.every(v => typeof v === 'number' && Number.isFinite(v))) {
    return [Math.round(params.targetRgb[0]!), Math.round(params.targetRgb[1]!), Math.round(params.targetRgb[2]!)];
  }
  if (typeof params.red === 'number' && typeof params.green === 'number' && typeof params.blue === 'number') {
    return [Math.round(params.red), Math.round(params.green), Math.round(params.blue)];
  }
  return null;
}

function generalizeSourceForRole(
  source: Source,
  where: RoleMatteExpr,
  explicitRgbs: readonly Rgb[],
  backdropRgb: Rgb | null,
): { readonly source: Source; readonly colorTarget?: RoleColorTarget } | null {
  if ('generative' in source) return null;
  if ('fill' in source) {
    if (Array.isArray(source.fill)) {
      const rgb: Rgb = [source.fill[0], source.fill[1], source.fill[2]];
      if (rgbMatchesExplicitGoal(rgb, explicitRgbs)) {
        return {
          source: { fill: [rgb[0], rgb[1], rgb[2]] },
          colorTarget: { kind: 'explicit', rgb: [rgb[0], rgb[1], rgb[2]] },
        };
      }
      const primaryRole = primaryRoleFromMatteExpr(where);
      if (primaryRole === 'backdrop' || (backdropRgb !== null && rgbClose(rgb, backdropRgb, 36))) {
        return { source: { fill: 'match-ring' }, colorTarget: { kind: 'scene-role', role: 'backdrop' } };
      }
      // Refuse to freeze an arbitrary literal RGB sampled from Photo 1 that was not named in the request.
      return null;
    }
    return { source: { fill: source.fill } };
  }
  if ('inpaint' in source) return { source: { inpaint: source.inpaint } };
  if ('asset' in source) return { source: { ...source } };
  if ('op' in source) {
    // A stored role template cannot bind the photograph attached to an Ask turn.
    if (source.op === 'match-reference-look') return null;
    if (source.op === 'remove-corner-mark') {
      // Corner marks vary by corner from photo to photo; match-ring fills whichever corners are grounded.
      return { source: { fill: 'match-ring' } };
    }
    const rawParams = source.params && typeof source.params === 'object' && !Array.isArray(source.params)
      ? { ...(source.params as Record<string, unknown>) }
      : {};
    // Strip single-photo normalized bounding boxes so remembered ops never reuse photo A's coordinates on photo B.
    if ('left' in rawParams && 'top' in rawParams && 'right' in rawParams && 'bottom' in rawParams) {
      rawParams.left = 0;
      rawParams.top = 0;
      rawParams.right = 10_000;
      rawParams.bottom = 10_000;
    }
    if (source.op === 'replace-background' || source.op === 'cutout-background') {
      const rgb = extractOpRgb(rawParams);
      if (rgb && !rgbMatchesExplicitGoal(rgb, explicitRgbs)) {
        delete rawParams.red;
        delete rawParams.green;
        delete rawParams.blue;
        delete rawParams.targetRgb;
        return { source: { op: source.op, params: rawParams }, colorTarget: { kind: 'scene-role', role: 'backdrop' } };
      }
      if (rgb) {
        return { source: { op: source.op, params: rawParams }, colorTarget: { kind: 'explicit', rgb } };
      }
    }
    if (source.op === 'recolor-surface') {
      const rgb = extractOpRgb(rawParams);
      if (rgb && !rgbMatchesExplicitGoal(rgb, explicitRgbs)) {
        // Never freeze an unnamed target colour sampled from Photo 1.
        return null;
      }
      if (rgb) {
        return { source: { op: source.op, params: rawParams }, colorTarget: { kind: 'explicit', rgb } };
      }
    }
    return { source: { op: source.op, params: rawParams } };
  }
  return null;
}

export interface GeneralizeLayerProgramInput {
  readonly program: LayerProgram;
  readonly scene: LayerProgramWireScene | SceneModel;
  readonly goal: string;
  readonly name?: string;
  readonly templateId?: string;
  /** Measured scene-linear luminance (0..1) per symbolic role from Photo 1 for relative tone normalization. */
  readonly partLuminanceByRole?: Readonly<Partial<Record<RoleName, number>>>;
  /** Measured backdrop RGB from Photo 1 so sampled backdrop fills generalize to a scene role rather than literal RGB. */
  readonly backdropRgb?: Rgb | null;
}

export function parseFrameSizeFromText(goal: string): Readonly<{ width: number; height: number; square: boolean }> | null {
  const match = /\b(\d{2,5})\s*[×x]\s*(\d{2,5})(?:\s*px)?\b/iu.exec(goal);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return validRoleReframeSize(width, height) ? { width, height, square: width === height } : null;
}

function requestedUpscaleFactor(goal: string): number | null {
  const match = /(?<![\p{L}\p{N}.,])([0-9]+(?:\.[0-9]+)?)\s*[×x](?!\s*[0-9]|[\p{L}_])/iu.exec(goal);
  return match ? Number(match[1]) : null;
}

export function parseFrameMarginPixelsFromText(goal: string): number | null {
  const match = /\b(\d{1,5})\s*px\s*(?:of\s+)?(?:margin|padding|border|on each (?:side|end))\b/iu.exec(goal)
    ?? /\b(?:margin|padding|border)\s+(?:of\s+)?(\d{1,5})\s*px\b/iu.exec(goal);
  const pixels = match ? Number(match[1]) : null;
  return validInt(pixels, 0, ROLE_PROGRAM_LIMITS.maxDimension) ? pixels : null;
}

/**
 * Generalizes a kept `LayerProgram` into a photo-independent, role-bound `RoleProgram`.
 * Replaces concrete pick numbers and part ids with symbolic roles (preserving single-instance vs all selection
 * semantics), normalizes qualitative tone adjustments relative to measured luminance, converts sampled backdrop
 * colours to scene roles instead of freezing Photo 1 RGB, strips single-photo pixel boxes, and fails closed
 * (returns null) for generative, coordinate-only, or unnormalizable photo-specific programs.
 */
export function generalizeLayerProgramToRoleProgram(input: GeneralizeLayerProgramInput): RoleProgram | null {
  const { program, scene, goal } = input;
  if (program.pre.length === 0 && program.reframe === null && program.post.length === 0) return null;

  const pickToRole = new Map<number, RoleRef>();
  const partToRole = new Map<PartId, RoleRef>();
  const singleProductPartIds = new Set<PartId>();
  const measuredLumaByRole = new Map<RoleName, number>();
  const explicitRgbs = extractExplicitGoalRgbs(goal);
  const explicitToneAmount = hasExplicitNumericToneAmount(goal);
  const explicitOutputSize = parseFrameSizeFromText(goal);
  let backdropRgb: Rgb | null = input.backdropRgb ?? null;

  if (input.partLuminanceByRole) {
    for (const [role, luma] of Object.entries(input.partLuminanceByRole)) {
      if (typeof luma === 'number' && Number.isFinite(luma) && luma > 0 && luma <= 1) {
        measuredLumaByRole.set(role as RoleName, luma);
      }
    }
  }

  const isConcreteSingleInstancePart = (partId: PartId, role: Exclude<RoleName, 'capability-mask'>): boolean => {
    if (!MULTI_INSTANCE_ROLES.has(role)) return false;
    return partId !== 'corner-marks' && partId !== 'margin-text' && partId !== 'interior-holes' && partId !== 'glass-pane:bank';
  };

  // A numbered product instance identifies an object in this photo. Erasing its ID changes the matte to the whole subject.
  const reusableSceneRole = (partId: PartId, kind: string): Exclude<RoleName, 'capability-mask'> | null => {
    const role = partToSymbolicRole(partId, kind);
    if (role === 'subject' && !ROLE_TO_PART_CANDIDATES.subject.includes(partId)) {
      singleProductPartIds.add(partId);
      return null;
    }
    return role;
  };

  if ('listNumberedParts' in scene) {
    if (backdropRgb === null && scene.geometry.backdropRgb) {
      backdropRgb = [scene.geometry.backdropRgb[0], scene.geometry.backdropRgb[1], scene.geometry.backdropRgb[2]];
    }
    for (const { pick, part } of scene.listNumberedParts()) {
      const role = reusableSceneRole(part.name, part.kind);
      if (role) {
        const single = isConcreteSingleInstancePart(part.name, role) && !goalAsksForAllOfRole(goal, role);
        const ref: RoleRef = single ? { role, selection: 'one' } : { role };
        pickToRole.set(pick, ref);
        partToRole.set(part.name, ref);
        if (!measuredLumaByRole.has(role) && Number.isFinite(part.surface.meanLuma)) {
          measuredLumaByRole.set(role, Math.max(0.005, srgbLumaToLinear(part.surface.meanLuma)));
        }
      }
    }
    for (const part of scene.listParts()) {
      const role = reusableSceneRole(part.name, part.kind);
      if (role && !measuredLumaByRole.has(role) && Number.isFinite(part.surface.meanLuma)) {
        measuredLumaByRole.set(role, Math.max(0.005, srgbLumaToLinear(part.surface.meanLuma)));
      }
    }
    partToRole.set('whole-photo', { role: 'full-frame' });
    partToRole.set('full-frame', { role: 'full-frame' });
  } else {
    for (const part of scene.parts) {
      const role = reusableSceneRole(part.id, part.kind);
      if (role) {
        const single = isConcreteSingleInstancePart(part.id, role) && !goalAsksForAllOfRole(goal, role);
        const ref: RoleRef = single ? { role, selection: 'one' } : { role };
        if (part.pick !== undefined) pickToRole.set(part.pick, ref);
        partToRole.set(part.id, ref);
      }
    }
  }

  const cloneRoleRef = (ref: RoleRef): RoleRef =>
    'role' in ref
      ? (ref.role === 'capability-mask'
          ? { role: 'capability-mask', capabilityId: ref.capabilityId }
          : { role: ref.role, ...(ref.selection !== undefined ? { selection: ref.selection } : {}) })
      : { part: ref.part };

  // A reference to one of this program's own queries resolves only to what that query lifted to. It never falls
  // through to a scene part or a role word with the same id: `{ part: 'logo' }` naming clicks is not the logo role.
  // Ids are collected up front because a diff or repair can list a query before the query it is scoped by.
  const declaredQueryIds = new Set<PartId>(program.queries.map(entry => entry.id));
  const autoPeopleQueryIds = new Set<PartId>();

  const mapPartRef = (ref: PartRef, liftedQueryIds: ReadonlySet<PartId>): RoleRef | null => {
    if ('pick' in ref) {
      const mapped = pickToRole.get(ref.pick);
      if (!mapped) return null;
      // A single `{ pick }` on a multi-instance role never widens into a union of all instances.
      if ('role' in mapped && mapped.role !== 'capability-mask' && MULTI_INSTANCE_ROLES.has(mapped.role) && !goalAsksForAllOfRole(goal, mapped.role)) {
        return { role: mapped.role, selection: 'one' };
      }
      return cloneRoleRef(mapped);
    }
    if (singleProductPartIds.has(ref.part)) return null;
    if (declaredQueryIds.has(ref.part) && !liftedQueryIds.has(ref.part) && !autoPeopleQueryIds.has(ref.part)) return null;
    const known = partToRole.get(ref.part);
    if (known) return cloneRoleRef(known);
    if (liftedQueryIds.has(ref.part)) return { part: ref.part };
    const inferred = partToSymbolicRole(ref.part);
    if (!inferred) return null;
    const single = isConcreteSingleInstancePart(ref.part, inferred) && !goalAsksForAllOfRole(goal, inferred);
    return single ? { role: inferred, selection: 'one' } : { role: inferred };
  };

  // Lift generalizable queries. Every PartQuery kind has a case, so a new kind fails typecheck instead of falling
  // through to `partToSymbolicRole` and being remembered as whatever role its id spells (`logo`, `caption`).
  const liftedQueries: NamedRoleQuery[] = [];
  const liftedQueryIds = new Set<PartId>();
  const ungeneralizableQueryIds = new Set<PartId>();

  for (const entry of program.queries) {
    const q: PartQuery = entry.query;
    switch (q.kind) {
      // Strokes and a person selection belong to this photo. Clicks (`sam-points`) and a sampled seed colour
      // (`color-region`) are coordinates on this photo, not a role on the next one. RoleQuery has no form for
      // `scattered-defects` or `attached-shadow`, so replay could not re-ground them: a speck search is fenced by
      // its `near` box or seeded by this photo's review, and a shadow `of` one grounded part is not the scene's
      // `cast-shadow` role. Storing any of these as a role would replay a different region.
      case 'mark-stroke':
      case 'overlay-strokes':
      case 'person-selection':
      case 'sam-points':
      case 'color-region':
      case 'scattered-defects':
      case 'attached-shadow':
        ungeneralizableQueryIds.add(entry.id);
        continue;
      case 'auto-people':
        partToRole.set(entry.id, { role: 'person' });
        autoPeopleQueryIds.add(entry.id);
        continue;
      case 'auto-hardware':
      case 'interior-holes': {
        const inside = mapPartRef(q.inside, liftedQueryIds);
        if (!inside) {
          ungeneralizableQueryIds.add(entry.id);
          continue;
        }
        liftedQueries.push({ id: entry.id, query: { kind: q.kind, inside } });
        liftedQueryIds.add(entry.id);
        continue;
      }
      case 'capability-mask':
        liftedQueries.push({ id: entry.id, query: { kind: 'capability-mask', capabilityId: q.capabilityId } });
        liftedQueryIds.add(entry.id);
        continue;
      case 'find': {
        // The containing part can still hold multiple instances; it cannot replace a photo-specific point.
        if (q.near !== undefined) {
          ungeneralizableQueryIds.add(entry.id);
          continue;
        }
        const within = q.within ? mapPartRef(q.within, liftedQueryIds) : undefined;
        if (q.within && !within) {
          ungeneralizableQueryIds.add(entry.id);
          continue;
        }
        liftedQueries.push({
          id: entry.id,
          query: { kind: 'find', noun: q.noun.trim(), count: q.count, ...(within ? { within } : {}) },
        });
        liftedQueryIds.add(entry.id);
        continue;
      }
      default:
        return unreachableQueryKind(q);
    }
  }

  const liftMatte = (expr: MatteExpr): RoleMatteExpr | null => {
    if ('pick' in expr || 'part' in expr) {
      if ('part' in expr && ungeneralizableQueryIds.has(expr.part)) return null;
      return mapPartRef(expr, liftedQueryIds);
    }
    if ('union' in expr) {
      const items = expr.union.map(liftMatte);
      return items.every((c): c is RoleMatteExpr => c !== null) ? { union: items } : null;
    }
    if ('intersect' in expr) {
      const items = expr.intersect.map(liftMatte);
      return items.every((c): c is RoleMatteExpr => c !== null) ? { intersect: items } : null;
    }
    if ('minus' in expr) {
      const left = liftMatte(expr.minus[0]);
      const right = liftMatte(expr.minus[1]);
      return left && right ? { minus: [left, right] } : null;
    }
    if ('ring' in expr) {
      const inner = liftMatte(expr.ring);
      return inner ? { ring: inner, px: expr.px } : null;
    }
    if ('holesOf' in expr) {
      const inner = liftMatte(expr.holesOf);
      return inner ? { holesOf: inner } : null;
    }
    // A compiled fixed place is bound to one photo's canvas; it does not generalize back to a role.
    if ('rect' in expr) return null;
    const inner = liftMatte(expr.not);
    return inner ? { not: inner } : null;
  };

  const intentByLayer = new Map<string, string>();
  for (const item of program.intent) {
    if (!intentByLayer.has(item.layerId)) intentByLayer.set(item.layerId, item.say);
  }

  const liftLayers = (layers: readonly Layer[]): RoleLayer[] | null => {
    const out: RoleLayer[] = [];
    for (const layer of layers) {
      const where = liftMatte(layer.where);
      if (!where) return null;
      const protect = layer.protect ? liftMatte(layer.protect) : undefined;
      if (layer.protect && !protect) return null;
      const intent = ((intentByLayer.get(layer.id) ?? goal.trim()) || `Apply ${layer.id}`).slice(0, 240);
      if (layer.kind === 'adjust') {
        const { type, params } = layer.node;
        // Unnormalizable curve/levels tables are fitted to Photo 1's histogram and cannot replay safely across photos.
        if ((type === 'curves' || type === 'levels' || type === 'color-balance') && !explicitToneAmount) {
          return null;
        }
        let normalizedNode = layer.node;
        let toneSync: RoleToneSyncBinding | undefined;
        if (!explicitToneAmount && (type === 'exposure' || type === 'brightness-contrast')) {
          const ev = type === 'exposure'
            ? (typeof params.exposure === 'number' ? params.exposure : 0)
            : (typeof params.brightness === 'number' ? params.brightness * 1.5 : 0);
          if (Math.abs(ev) > 0.02) {
            const targetRole = primaryRoleFromMatteExpr(where) ?? 'subject';
            const srcLinear = measuredLumaByRole.get(targetRole) ?? measuredLumaByRole.get('subject') ?? measuredLumaByRole.get('full-frame');
            if (srcLinear === undefined) {
              // Never freeze Photo 1's absolute EV/brightness without a measured luminance baseline.
              return null;
            }
            const targetLinear = Math.max(0.02, Math.min(0.88, srcLinear * (2 ** ev)));
            const direction: RoleToneSyncBinding['direction'] = ev > 0.05 ? 'brighten' : ev < -0.05 ? 'darken' : 'neutral';
            toneSync = {
              mode: 'reference',
              referenceLuminance: Math.round(targetLinear * 10000) / 10000,
              maxExposureEv: Math.round(Math.max(0.25, Math.min(ROLE_PROGRAM_LIMITS.maxToneEv, Math.abs(ev))) * 1000) / 1000,
              matchWhiteBalance: false,
              direction,
            };
            normalizedNode = {
              ...layer.node,
              params: type === 'exposure'
                ? { ...params, exposure: 0 }
                : { ...params, brightness: 0 },
            };
          }
        }
        out.push({
          id: layer.id,
          kind: 'adjust',
          intent,
          where,
          ...(protect ? { protect } : {}),
          node: normalizedNode,
          ...(toneSync ? { toneSync } : {}),
        });
      } else {
        const generalized = generalizeSourceForRole(layer.source, where, explicitRgbs, backdropRgb);
        if (!generalized) return null;
        const cleanSource = generalized.source;
        out.push({
          id: layer.id,
          kind: 'patch',
          intent,
          where,
          ...(protect ? { protect } : {}),
          ...(layer.over !== undefined ? { over: layer.over } : {}),
          source: cleanSource,
          ...(generalized.colorTarget ? { colorTarget: generalized.colorTarget } : {}),
          ...(sourcePrefersPairedWorker(cleanSource) ? { browserFallback: defaultBrowserFallbackFor(cleanSource) } : {}),
          detail: layer.detail,
        });
      }
    }
    return out;
  };

  const pre = liftLayers(program.pre);
  const post = liftLayers(program.post);
  if (!pre || !post) return null;

  let reframe: RoleReframeSpec | null = null;
  if (program.reframe) {
    // A crop box belongs to this photo. A saved look must ground its subject on every new photo.
    if (program.reframe.kind === 'crop') return null;
    if (program.reframe.kind === 'perspective') return null;
    if (explicitOutputSize && (explicitOutputSize.width !== program.reframe.width
      || explicitOutputSize.height !== program.reframe.height)) return null;
    if (program.reframe.kind === 'frame') {
      if (program.reframe.expand) return null;
      const subject = program.reframe.subject ? liftMatte(program.reframe.subject) : { role: 'subject' as const };
      if (!subject) return null;
      const shortEdge = Math.min(program.reframe.width, program.reframe.height);
      const explicitMarginPixels = parseFrameMarginPixelsFromText(goal);
      const programPixelMargin = explicitGeneralImageFramePixelMargin(program.reframe);
      const sourceMargin = programPixelMargin ?? (program.reframe.margin === null || shortEdge === 0
        ? null : Math.round(program.reframe.margin * shortEdge));
      if (explicitMarginPixels !== null && explicitMarginPixels !== sourceMargin) return null;
      const relativeMargin = programPixelMargin !== null && shortEdge > 0
        ? programPixelMargin / shortEdge : program.reframe.margin;
      if (programPixelMargin !== null && explicitMarginPixels === null && shortEdge === 0) return null;
      reframe = {
        kind: 'frame',
        width: explicitOutputSize?.width ?? 0,
        height: explicitOutputSize?.height ?? 0,
        square: program.reframe.square,
        margin: explicitMarginPixels === null ? relativeMargin : null,
        marginPixels: explicitMarginPixels,
        subject,
        padding: Array.isArray(program.reframe.padding)
          ? (() => {
              const padRgb: Rgb = [program.reframe.padding[0], program.reframe.padding[1], program.reframe.padding[2]];
              return rgbMatchesExplicitGoal(padRgb, explicitRgbs) ? padRgb : 'auto';
            })()
          : program.reframe.padding,
      };
    } else if (program.reframe.kind === 'straighten') {
      reframe = {
        kind: 'straighten',
        width: explicitOutputSize ? program.reframe.width : 0,
        height: explicitOutputSize ? program.reframe.height : 0,
        // Never freeze one photo's measured roll angle across different photos; auto-straighten per photo.
        rotationDegrees: null,
      };
    } else {
      const factor = explicitOutputSize ? null : requestedUpscaleFactor(goal);
      if (factor !== null) {
        const native = 'listNumberedParts' in scene ? scene.geometry.native : scene.native;
        const matches = program.reframe.width === 0 && program.reframe.height === 0
          ? program.reframe.scale === factor
          : program.reframe.width === Math.round(native.width * factor)
            && program.reframe.height === Math.round(native.height * factor);
        if (!matches) return null;
      }
      reframe = {
        kind: 'upscale',
        scale: factor ?? program.reframe.scale,
        width: explicitOutputSize ? program.reframe.width : 0,
        height: explicitOutputSize ? program.reframe.height : 0,
      };
    }
  }

  const trimmedName = (input.name ?? goal.trim()).slice(0, ROLE_PROGRAM_LIMITS.maxNameLength) || 'Remembered edit';
  const slug = trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'edit';
  const candidate: RoleProgram = {
    schema: ROLE_PROGRAM_SCHEMA,
    templateId: input.templateId ?? `mem-${slug}`,
    name: trimmedName,
    description: goal.trim().slice(0, ROLE_PROGRAM_LIMITS.maxDescriptionLength) || trimmedName,
    execution: 'device-local',
    parameters: [],
    ...(liftedQueries.length > 0 ? { queries: liftedQueries } : {}),
    pre,
    reframe,
    post,
    policies: {
      personProtection: 'fail-closed',
      browserFallback: 'degrade',
    },
  };

  return parseRoleProgram(candidate, { bindRememberedGeometry: true });
}

/** Type-level exhaustiveness for the generalize loop: a PartQuery kind without a case fails typecheck here. */
function unreachableQueryKind(query: never): null {
  void query;
  return null;
}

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

// ── 4. Photo binding ──────────────────────────────────────────────────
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
  /** Measured scene-linear luminance (0..1) per symbolic role on the current photo. */
  readonly partLuminanceByRole?: Readonly<Partial<Record<RoleName, number>>>;
  /** Measured backdrop RGB on the current photo for resolving scene-role backdrop colours. */
  readonly backdropRgb?: Rgb | null;
  readonly bindRememberedGeometry?: true;
  readonly strictRoleBinding?: true;
  readonly sceneTilt?: number | null;
  readonly parameters?: RoleProgramParameters;
}

/** A compile result that also names the optional layers skipped because their roles are absent (strict mode only). */
export interface StrictRoleProgramCompileResult extends RoleProgramCompileResult {
  /** Subset of `skippedOptionalLayerIds`: no ambiguous or incompatible role was met, the roles are simply absent. */
  readonly absentOptionalLayerIds?: readonly string[];
}

/**
 * Compiles a reusable `RoleProgram` into a concrete per-photo `LayerProgram` at 0 LLM tokens.
 * Resolves symbolic roles against `atlas` (preserving single-instance vs all selection semantics),
 * adapts scene-normalized tone and backdrop colour roles to the current photo, enforces fail-closed
 * person protection on every layer, and degrades worker-preferred sources in `browser-only` mode.
 */
export function compileRoleProgramToLayerProgram(
  template: RoleProgram,
  context: RoleProgramCompileContext,
): StrictRoleProgramCompileResult {
  const availableParts = new Set(context.atlas.listParts());
  const boundRoles: Record<string, PartId> = {};
  const queries: NamedPartQuery[] = [];
  const addedQueryIds = new Set<string>();
  const missingRequiredRoles = new Set<RoleName>();
  const ambiguousRoles = new Set<RoleName>();
  const incompatibleParameters: string[] = [];
  // A fixed place (box) that cannot be placed exactly holds the photo, whatever the layer's position or optionality.
  const boxHolds = new Set<string>();
  const skippedOptionalLayerIds: string[] = [];
  const absentOptionalLayerIds: string[] = [];
  // Counts every ambiguous-role hit, including repeats of a role already in `ambiguousRoles`, so each layer can tell
  // whether its own `where` met an ambiguous role.
  let ambiguousHits = 0;
  const degradations: RoleProgramDegradation[] = [];
  // The grid a box is written on: the native photo before a reframe, the reframed output after it (set per section
  // below). A box is judged only there, as the recorded binder judges it.
  let boxGrid: Readonly<{ width: number; height: number }> = context.atlas.nativeSize;
  // Boxes in keep-out position (a `protect` or a subtrahend) whose part is absent or that land wholly off the photo.
  let absentKeepOutBoxes = 0;

  // "Hold if more than one product": only the recorded program that carries it counts products, and two or more hold
  // the photo whatever its layers name (backdrop, full frame, not-subject).
  if (template.templateId === RECORDED_HOLD_ONE_TEMPLATE_ID && subjectProductCountV1(context.atlas) > 1) {
    ambiguousRoles.add('subject');
    missingRequiredRoles.add('subject');
  }

  const ensureQuery = (query: NamedPartQuery) => {
    if (addedQueryIds.has(query.id)) return;
    addedQueryIds.add(query.id);
    queries.push(query);
  };

  // Geometry-only recall has no layer matte to protect. Saved method compilation keeps its existing query.
  if (!context.bindRememberedGeometry || template.pre.length || template.post.length) {
    ensureQuery({ id: 'person', query: { kind: 'auto-people' } });
  }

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
      const resolved = availableParts.has('whole-photo') ? 'whole-photo' : 'full-frame';
      boundRoles['full-frame'] = resolved;
      return resolved;
    }
    if (role === 'brand-mark-slot') {
      if (!availableParts.has('brand-mark-slot')) return null;
      boundRoles['brand-mark-slot'] = 'brand-mark-slot';
      return 'brand-mark-slot';
    }
    const candidates = ROLE_TO_PART_CANDIDATES[role];
    for (const candidate of candidates) {
      if (availableParts.has(candidate)) {
        boundRoles[role] = candidate;
        return candidate;
      }
    }
    // Check prefix matches for multi-part classical detections like corner-mark:bottom-right or margin-mark:0.
    if (role === 'corner-marks') {
      const cornerParts = [...availableParts].filter(id =>
        id.startsWith('corner-mark') || id.startsWith('corner_mark') || id.startsWith('corner-badge') || id === 'logo');
      if (cornerParts.length > 0) {
        boundRoles[role] = cornerParts[0]!;
        return cornerParts[0]!;
      }
    }
    if (role === 'margin-text') {
      const marginParts = [...availableParts].filter(id =>
        id === 'margin-text' || id.startsWith('margin-mark') || id === 'text:overlay');
      if (marginParts.length > 0) {
        boundRoles[role] = marginParts[0]!;
        return marginParts[0]!;
      }
    }
    if (role === 'interior-holes') {
      const holeParts = [...availableParts].filter(id => id === 'interior-holes' || id.startsWith('holes:'));
      if (holeParts.length > 0) {
        boundRoles[role] = holeParts[0]!;
        return holeParts[0]!;
      }
    }
    if (role === 'glass-pane') {
      const paneParts = [...availableParts].filter(id => id === 'glass-pane:bank' || id.startsWith('glass-pane:'));
      if (paneParts.length > 0) {
        boundRoles[role] = paneParts[0]!;
        return paneParts[0]!;
      }
    }
    if (role === 'person') {
      boundRoles.person = 'person';
      return 'person';
    }
    return null;
  };

  // Compile role-bound Tier-1 queries (never storing single-photo pixel boxes).
  const compiledQueryIds = new Set<PartId>();
  for (const entry of template.queries ?? []) {
    const q = entry.query;
    if (q.kind === 'auto-people') {
      ensureQuery({ id: entry.id, query: { kind: 'auto-people' } });
      compiledQueryIds.add(entry.id);
    } else if (q.kind === 'capability-mask') {
      ensureQuery({ id: entry.id, query: { kind: 'capability-mask', capabilityId: q.capabilityId } });
      compiledQueryIds.add(entry.id);
    } else if (q.kind === 'auto-hardware' || q.kind === 'interior-holes') {
      const insidePart = 'part' in q.inside
        ? q.inside.part
        : resolveRole(q.inside.role, q.inside.role === 'capability-mask' ? q.inside.capabilityId : undefined);
      if (insidePart) {
        ensureQuery({ id: entry.id, query: { kind: q.kind, inside: { part: insidePart } } });
        compiledQueryIds.add(entry.id);
      } else if ('role' in q.inside) {
        missingRequiredRoles.add(q.inside.role);
      }
    } else if (q.kind === 'find') {
      let withinRef: PartRef | undefined;
      if (q.within) {
        const resolvedWithin = 'part' in q.within
          ? q.within.part
          : resolveRole(q.within.role, q.within.role === 'capability-mask' ? q.within.capabilityId : undefined);
        if (!resolvedWithin) {
          if ('role' in q.within) missingRequiredRoles.add(q.within.role);
          continue;
        }
        withinRef = { part: resolvedWithin };
      }
      ensureQuery({
        id: entry.id,
        query: { kind: 'find', noun: q.noun, count: q.count, ...(withinRef ? { within: withinRef } : {}) },
      });
      compiledQueryIds.add(entry.id);
    }
  }

  // `absentIsClean` is set for the `where` of an optional layer, for every subtrahend of a `minus` and for a layer's
  // `protect`: a role with no candidate part on this photo is then a clean absence rather than an incompatible
  // parameter, even in strict project mode. `subtractive` marks the last two: the region is removed from (or kept
  // out of) the edit, so an absence there only means nothing to subtract or protect. Under a `not` that reading
  // inverts (the complement of an absent region is the whole frame), so a subtractive absence there stays a hold.
  const compileExpr = (
    expr: RoleMatteExpr,
    optional: boolean,
    absentIsClean = false,
    subtractive = false,
  ): { readonly matte: MatteExpr | null; readonly missing: RoleName[] } => {
    if ('part' in expr) {
      if (availableParts.has(expr.part) || compiledQueryIds.has(expr.part)) {
        return { matte: { part: expr.part }, missing: [] };
      }
      if (context.strictRoleBinding) incompatibleParameters.push(expr.part);
      return { matte: null, missing: [] };
    }
    if ('role' in expr) {
      const selection = expr.role === 'capability-mask' ? undefined : expr.selection;
      if (expr.role === 'corner-marks') {
        const cornerParts = [...availableParts].filter(id =>
          id === 'corner-marks' || id.startsWith('corner-mark') || id.startsWith('corner_mark') || id.startsWith('corner-badge'));
        const concreteCorners = cornerParts.filter(id => id !== 'corner-marks');
        const effectiveCorners = concreteCorners.length > 0 ? concreteCorners : cornerParts;
        if (effectiveCorners.length > 1) {
          if (selection === 'one') {
            ambiguousRoles.add('corner-marks');
            ambiguousHits++;
            return { matte: null, missing: optional ? [] : ['corner-marks'] };
          }
          boundRoles['corner-marks'] = effectiveCorners[0]!;
          return { matte: { union: effectiveCorners.map(part => ({ part })) }, missing: [] };
        }
      }
      if (expr.role === 'margin-text') {
        const marginParts = [...availableParts].filter(id =>
          id === 'margin-text' || id.startsWith('margin-mark') || id === 'text:overlay');
        const concreteMargins = marginParts.filter(id => id !== 'margin-text');
        const effectiveMargins = concreteMargins.length > 0 ? concreteMargins : marginParts;
        if (effectiveMargins.length > 1) {
          // Never widen a single picked margin caption into a union of all captions unless explicitly marked `selection: 'all'`.
          if (selection !== 'all') {
            ambiguousRoles.add('margin-text');
            ambiguousHits++;
            return { matte: null, missing: optional ? [] : ['margin-text'] };
          }
          boundRoles['margin-text'] = effectiveMargins[0]!;
          return { matte: { union: effectiveMargins.map(part => ({ part })) }, missing: [] };
        }
      }
      const bound = resolveRole(expr.role, expr.role === 'capability-mask' ? expr.capabilityId : undefined);
      if (!bound) {
        if (context.strictRoleBinding && !absentIsClean) incompatibleParameters.push(expr.role);
        return { matte: null, missing: optional ? [] : [expr.role] };
      }
      return { matte: { part: bound }, missing: [] };
    }
    if ('union' in expr) {
      const compiled = expr.union.map(item => compileExpr(item, optional, absentIsClean, subtractive));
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
      const compiled = expr.intersect.map(item => compileExpr(item, optional, absentIsClean, subtractive));
      const missing = compiled.flatMap(c => c.missing);
      if (compiled.some(c => c.matte === null)) return { matte: null, missing };
      const list = compiled.map(c => c.matte!);
      return { matte: list.length === 1 ? list[0]! : { intersect: list }, missing: [] };
    }
    if ('minus' in expr) {
      const left = compileExpr(expr.minus[0], optional, absentIsClean, subtractive);
      if (!left.matte) return left;
      // Subtracting an absent region is a no-op (the minuend's matte is returned unchanged), so an absent role
      // anywhere in subtrahend position is a clean absence for every layer, not only optional ones.
      const absentBefore = absentKeepOutBoxes;
      const right = compileExpr(expr.minus[1], true, true, true);
      if (!right.matte) {
        // Every member of the carve-out was a box that could not be placed: nothing is left of what was marked. Inside
        // a keep-out, a lost carve-out only keeps more out, so it never holds there.
        if (!subtractive && absentKeepOutBoxes > absentBefore) boxHolds.add('A fixed place on a part could not be placed on this photo.');
        return { matte: left.matte, missing: [] };
      }
      return { matte: { minus: [left.matte, right.matte] }, missing: [] };
    }
    if ('ring' in expr) {
      const inner = compileExpr(expr.ring, optional, absentIsClean, subtractive);
      return inner.matte ? { matte: { ring: inner.matte, px: expr.px }, missing: [] } : inner;
    }
    if ('holesOf' in expr) {
      const inner = compileExpr(expr.holesOf, optional, absentIsClean, subtractive);
      return inner.matte ? { matte: { holesOf: inner.matte }, missing: [] } : inner;
    }
    if ('box' in expr) {
      let frame: NormRect = { left: 0, top: 0, right: 10_000, bottom: 10_000 };
      if (expr.of) {
        const of = compileExpr(expr.of, optional, absentIsClean, subtractive);
        if (!of.matte) {
          // In a `protect` or subtrahend a box on an absent part drops out like an absent role; the keep-out holds only
          // when every member of it is gone (judged where the keep-out is compiled).
          if (subtractive) absentKeepOutBoxes++;
          return of;
        }
        const meta = 'part' in of.matte ? context.atlas.getPartMeta?.(of.matte) ?? null : null;
        const box = meta?.box ?? ('part' in of.matte ? partMaskBox(context.atlas, of.matte) : null);
        // A grounded part whose place cannot be measured cannot place the rectangle: hold, never guess or drop it.
        if (!box) {
          boxHolds.add('A fixed place on a part could not be placed on this photo.');
          return { matte: null, missing: [] };
        }
        frame = box;
      }
      const raw = (from: number, to: number, f: number) => from + f * (to - from);
      const edges = {
        left: raw(frame.left, frame.right, expr.box.x0), top: raw(frame.top, frame.bottom, expr.box.y0),
        right: raw(frame.left, frame.right, expr.box.x1), bottom: raw(frame.top, frame.bottom, expr.box.y1),
      };
      const at = (value: number) => Math.min(10_000, Math.max(0, Math.round(value)));
      const rect: NormRect = { left: at(edges.left), top: at(edges.top), right: at(edges.right), bottom: at(edges.bottom) };
      const empty = rect.left >= rect.right || rect.top >= rect.bottom;
      // A keep-out box only restricts where the edit writes: clipped to the photo it still keeps out every pixel of the
      // marked place that is on the photo. One with nothing left on the photo drops out like an absent member.
      if (subtractive) {
        if (!empty) return { matte: { rect }, missing: [] };
        absentKeepOutBoxes++;
        return { matte: null, missing: [] };
      }
      // Same rule as the recorded binder (`insideCanvas`): a write box that leaves the photo by more than half a pixel of
      // the grid it is written on holds; clamping it would write a smaller place than was recorded.
      const slackX = 5_000 / Math.max(1, boxGrid.width);
      const slackY = 5_000 / Math.max(1, boxGrid.height);
      if (empty || edges.left < -slackX || edges.top < -slackY || edges.right > 10_000 + slackX || edges.bottom > 10_000 + slackY) {
        boxHolds.add('A fixed place falls off the canvas on this photo.');
        return { matte: null, missing: [] };
      }
      // A place that rasterises to no pixel on the grid it is written on would write nothing: hold, never no-op.
      if (rectCoversNoPixel(rect, boxGrid)) {
        boxHolds.add('A fixed place is too small to cover a pixel on this photo.');
        return { matte: null, missing: [] };
      }
      return { matte: { rect }, missing: [] };
    }
    const inner = subtractive ? compileExpr(expr.not, optional) : compileExpr(expr.not, optional, absentIsClean);
    return inner.matte ? { matte: { not: inner.matte }, missing: [] } : inner;
  };

  const compileLayers = (roleLayers: readonly RoleLayer[]): { layers: Layer[]; intents: LayerIntent[] } => {
    const layers: Layer[] = [];
    const intents: LayerIntent[] = [];
    for (const roleLayer of roleLayers) {
      const optional = roleLayer.optional === true;
      const strictOptional = optional && context.strictRoleBinding === true;
      const incompatibleBefore = incompatibleParameters.length;
      const ambiguousBefore = ambiguousHits;
      const whereCompiled = compileExpr(roleLayer.where, optional, strictOptional);
      if (!whereCompiled.matte) {
        if (optional) {
          skippedOptionalLayerIds.push(roleLayer.id);
          // Nothing ambiguous or incompatible was met: every role the layer names is simply absent on this photo.
          if (strictOptional && incompatibleParameters.length === incompatibleBefore && ambiguousHits === ambiguousBefore) {
            absentOptionalLayerIds.push(roleLayer.id);
          }
        } else {
          for (const missing of whereCompiled.missing) missingRequiredRoles.add(missing);
        }
        continue;
      }
      // `protect` is kept out of the edit exactly like a subtrahend: an absent role in it has nothing to protect on this
      // photo, and a null matte leaves only the fail-closed person term (`missing` is always empty here).
      const absentBefore = absentKeepOutBoxes;
      const protectCompiled = roleLayer.protect ? compileExpr(roleLayer.protect, true, true, true) : { matte: null, missing: [] };
      // A protect left with no member at all after a box in it could not be placed: hold, never drop what was marked.
      if (!protectCompiled.matte && absentKeepOutBoxes > absentBefore) {
        boxHolds.add('A fixed place on a part could not be placed on this photo.');
      }
      const protect = withFailClosedPersonProtection(protectCompiled.matte ?? undefined);

      if (roleLayer.kind === 'adjust') {
        let node = roleLayer.node;
        if (roleLayer.toneSync) {
          const targetRole = primaryRoleFromMatteExpr(roleLayer.where) ?? 'subject';
          const roleLinear = context.partLuminanceByRole?.[targetRole]
            ?? context.partLuminanceByRole?.subject
            ?? context.partLuminanceByRole?.['full-frame'];
          const photoExpLog2 = roleLinear !== undefined && Number.isFinite(roleLinear) && roleLinear > 0
            ? Math.log2(Math.max(0.001, roleLinear))
            : context.photoExposureLog2 ?? null;
          if (photoExpLog2 !== null) {
            const targetExp = roleLayer.toneSync.mode === 'reference' && roleLayer.toneSync.referenceLuminance !== undefined
              ? Math.log2(Math.max(0.001, roleLayer.toneSync.referenceLuminance))
              : context.setSummary?.exposureLog2?.median ?? null;
            if (targetExp !== null) {
              const rawDeltaEv = targetExp - photoExpLog2;
              const direction = roleLayer.toneSync.direction;
              if (direction === 'brighten' && rawDeltaEv <= 0.05) {
                // Photo is already at or brighter than Photo 1's achieved luminance; fall back to Plan instead of clipping or darkening.
                incompatibleParameters.push(`${roleLayer.id}:tone-already-bright`);
              } else if (direction === 'darken' && rawDeltaEv >= -0.05) {
                incompatibleParameters.push(`${roleLayer.id}:tone-already-dark`);
              }
              const headroomEv = Math.log2(0.9) - photoExpLog2;
              const maxAllowedEv = direction === 'brighten'
                ? Math.min(roleLayer.toneSync.maxExposureEv, Math.max(0, headroomEv))
                : roleLayer.toneSync.maxExposureEv;
              const deltaEv = Math.max(
                -roleLayer.toneSync.maxExposureEv,
                Math.min(maxAllowedEv, rawDeltaEv),
              );
              if (Math.abs(deltaEv) < 0.03 && optional) {
                skippedOptionalLayerIds.push(roleLayer.id);
                continue;
              }
              node = node.type === 'brightness-contrast'
                ? {
                    ...node,
                    params: { ...node.params, brightness: Math.round(Math.max(-1, Math.min(1, deltaEv / 1.5)) * 1000) / 1000 },
                  }
                : {
                    ...node,
                    params: { ...node.params, exposure: Math.round(deltaEv * 1000) / 1000 },
                  };
            } else if (optional) {
              skippedOptionalLayerIds.push(roleLayer.id);
              continue;
            }
          } else if (roleLayer.toneSync.mode === 'reference' && !optional) {
            incompatibleParameters.push(`${roleLayer.id}:tone-unmeasured`);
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
        if (roleLayer.colorTarget?.kind === 'scene-role' && roleLayer.colorTarget.role === 'backdrop') {
          if (context.backdropRgb) {
            const rgb: Rgb = [context.backdropRgb[0], context.backdropRgb[1], context.backdropRgb[2]];
            if ('fill' in source) {
              source = { fill: rgb };
            } else if ('op' in source && (source.op === 'replace-background' || source.op === 'cutout-background')) {
              const prevParams = source.params && typeof source.params === 'object' && !Array.isArray(source.params)
                ? source.params as Record<string, unknown>
                : {};
              source = { op: source.op, params: { ...prevParams, red: rgb[0], green: rgb[1], blue: rgb[2] } };
            }
          } else {
            incompatibleParameters.push(`${roleLayer.id}:backdrop-rgb-missing`);
          }
        }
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

  const native = context.atlas.nativeSize;
  const rememberedAbsoluteSize = template.reframe && context.bindRememberedGeometry ? parseFrameSizeFromText(template.description) : null;
  const resolveSize = (scale: number, square = false) => {
    const width = square ? Math.max(native.width, native.height) : native.width;
    const height = square ? width : native.height;
    return { width: Math.round(width * scale), height: Math.round(height * scale) };
  };
  // Post layers run on the reframed output: the same size the reframe below resolves to (native when it has none).
  const postGrid = (() => {
    const stored = template.reframe;
    if (!stored) return native;
    const size = !context.bindRememberedGeometry || rememberedAbsoluteSize ? { width: stored.width, height: stored.height }
      : stored.kind === 'frame' ? resolveSize(1, stored.square)
        : stored.kind === 'straighten' ? resolveSize(1)
          : resolveSize(stored.scale);
    return size.width > 0 && size.height > 0 ? size : native;
  })();

  boxGrid = native;
  const preCompiled = compileLayers(template.pre);
  boxGrid = postGrid;
  const postCompiled = compileLayers(template.post);
  boxGrid = native;

  let reframe: ReframeSpec | null = null;
  if (template.reframe) {
    const storedSize = { width: template.reframe.width, height: template.reframe.height };
    if (template.reframe.kind === 'frame') {
      const size = context.bindRememberedGeometry && !rememberedAbsoluteSize
        ? resolveSize(1, template.reframe.square) : storedSize;
      const subjectCompiled = template.reframe.subject
        ? compileExpr(template.reframe.subject, false)
        : compileExpr({ role: 'subject' }, false);
      if (!subjectCompiled.matte) {
        for (const missing of subjectCompiled.missing) missingRequiredRoles.add(missing);
      }
      const { padding, square } = template.reframe;
      const savedMarginPixels = template.reframe.marginPixels;
      const pixelMarginWasRequested = !context.bindRememberedGeometry || parseFrameMarginPixelsFromText(template.description) !== null;
      const margin = !pixelMarginWasRequested && savedMarginPixels !== null && storedSize.width > 0
        ? savedMarginPixels / Math.min(storedSize.width, storedSize.height) : template.reframe.margin;
      const marginPixels = pixelMarginWasRequested ? savedMarginPixels : null;
      if (context.bindRememberedGeometry && (marginPixels ?? 0) >= 0.49 * Math.min(size.width, size.height)) {
        incompatibleParameters.push('reframe:margins');
      }
      reframe = {
        kind: 'frame', ...size,
        square, margin, marginPixels, padding,
        ...(subjectCompiled.matte ? { subject: subjectCompiled.matte } : {}),
      };
    } else if (context.bindRememberedGeometry && template.reframe.kind === 'straighten') {
      const rotationDegrees = context.sceneTilt ?? null;
      if (rotationDegrees === null || Math.abs(rotationDegrees) < 0.25) incompatibleParameters.push('reframe:tilt');
      reframe = { kind: 'straighten', ...(rememberedAbsoluteSize ? storedSize : resolveSize(1)), rotationDegrees };
    } else if (context.bindRememberedGeometry && template.reframe.kind === 'upscale') {
      const size = rememberedAbsoluteSize ? storedSize : resolveSize(template.reframe.scale);
      const scale = rememberedAbsoluteSize
        ? Math.max(size.width / native.width, size.height / native.height) : template.reframe.scale;
      const requestedFactor = rememberedAbsoluteSize ? null : requestedUpscaleFactor(template.description);
      if (!isProportionalEnlargement(native, size) || scale > 4 || (requestedFactor !== null && requestedFactor !== scale)) {
        incompatibleParameters.push('reframe:upscale');
      }
      reframe = { kind: 'upscale', ...size, scale };
    } else {
      reframe = template.reframe;
    }
    if (!validRoleReframeSize(reframe.width, reframe.height) || (context.bindRememberedGeometry && !generalImageFramePreviewSize(reframe))
      || (rememberedAbsoluteSize && (storedSize.width !== rememberedAbsoluteSize.width || storedSize.height !== rememberedAbsoluteSize.height))) {
      incompatibleParameters.push('reframe:output-size');
      reframe = null;
    }
  }

  const program: LayerProgram = {
    programId: `${template.templateId}:${context.sourceSha256.slice(0, 12)}`,
    sourceSha256: context.sourceSha256,
    steerEpoch: context.steerEpoch ?? 0,
    intent: [
      ...preCompiled.intents,
      ...(reframe && context.bindRememberedGeometry
        ? [{ id: 'intent-reframe', layerId: 'reframe', say: template.description.slice(0, 240) || template.name }] : []),
      ...postCompiled.intents,
    ],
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
    ...(absentOptionalLayerIds.length > 0 ? { absentOptionalLayerIds } : {}),
    missingRequiredRoles: [...missingRequiredRoles],
    ...(ambiguousRoles.size > 0 ? { ambiguousRoles: [...ambiguousRoles] } : {}),
    ...(incompatibleParameters.length > 0 ? { incompatibleParameters } : {}),
    ...(boxHolds.size > 0 ? { boxHolds: [...boxHolds] } : {}),
    degradations,
    tokensUsed: 0,
    providerCalls: 0,
  };
}

/** True when a 0..10000 rect rasterises to no pixel on `size`, with the pixel edges `rectMatteAlpha` uses. */
function rectCoversNoPixel(rect: NormRect, size: Readonly<{ width: number; height: number }>): boolean {
  const edge = (value: number, extent: number) => Math.min(extent, Math.max(0, Math.ceil((value * extent) / 10_000 - 0.5)));
  return edge(rect.right, size.width) <= edge(rect.left, size.width) || edge(rect.bottom, size.height) <= edge(rect.top, size.height);
}

/** Bounds of a part's working-grid mask as a canvas NormRect (0..10000), or null when the mask is absent or empty. */
function partMaskBox(atlas: PartAtlas, ref: PartRef): NormRect | null {
  const { width, height } = atlas.workingSize;
  const mask = atlas.getMask(ref, 'working');
  if (!mask || width <= 0 || height <= 0 || mask.length !== width * height) return null;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]! < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return {
    left: Math.floor(minX * 10_000 / width), top: Math.floor(minY * 10_000 / height),
    right: Math.ceil((maxX + 1) * 10_000 / width), bottom: Math.ceil((maxY + 1) * 10_000 / height),
  };
}
