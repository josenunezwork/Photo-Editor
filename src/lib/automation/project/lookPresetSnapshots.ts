import { getOpDefinition, hasOp, opUsesSeed, opVersionedParam, type OpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { OpPreset } from '@/engine/ops/presets';
import type { AdjustmentOpType, AdjustmentParamValue, CurveMap, GradientRamp, LevelsMap } from '@/model/AdjustmentNode';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core';

export const LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION = 2 as const;
/** Bump whenever the op registry's replay semantics or parameter schemas change. */
export const LOOK_PRESET_OP_ENGINE_VERSION = 'op-registry-v3' as const;
const LEGACY_LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION = 1;
const LEGACY_LOOK_PRESET_OP_ENGINE_VERSION = 'op-registry-v1';

export const LOOK_PRESET_SNAPSHOT_LIMITS = {
  maxPresets: 64,
  maxPresetIdChars: 128,
  maxPresetLabelChars: 256,
  maxNodesPerPreset: 64,
  maxParamStringChars: 4_096,
  maxVectorLength: 64,
  maxCurvePoints: 64,
} as const;

export interface LookPresetSnapshotNodeV1 {
  type: AdjustmentOpType;
  /** Complete effective parameter map, including a deterministic seed where the op uses one. */
  params: Record<string, AdjustmentParamValue>;
  opacity: number;
  enabled: boolean;
}

/** Closed, self-describing, metadata-only replay contract. It never contains pixels or model data. */
export interface LookPresetSnapshotV1 {
  /** V1 is accepted only as an import compatibility shape and materializes as V2. */
  schemaVersion: typeof LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION | typeof LEGACY_LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION;
  opEngineVersion: typeof LOOK_PRESET_OP_ENGINE_VERSION | typeof LEGACY_LOOK_PRESET_OP_ENGINE_VERSION;
  id: string;
  label: string;
  nodes: LookPresetSnapshotNodeV1[];
}

export interface LookPresetSnapshotValidation {
  snapshots: LookPresetSnapshotV1[] | null;
  errors: string[];
}

/** Versioned semantic identity used when a local history entry captures a
 * look. It binds the complete effective node graph, not a mutable preset id. */
export async function digestLookPresetSnapshotV1(value: unknown): Promise<string> {
  const snapshot = materializeLookPresetSnapshotV1(value);
  return digestCanonicalJson(snapshot, AUTOMATION_CORE_BUDGETS.parser, { domain: 'gimpshop:look-preset-snapshot:v1' });
}

const SNAPSHOT_KEYS = ['schemaVersion', 'opEngineVersion', 'id', 'label', 'nodes'] as const;
const NODE_KEYS = ['type', 'params', 'opacity', 'enabled'] as const;
const CURVE_CHANNELS = ['value', 'red', 'green', 'blue', 'alpha'] as const;
const LEVEL_KEYS = ['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput', 'clampInput', 'clampOutput'] as const;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const FORBIDDEN_VALUE = /(?:^data:|\b(?:bearer|basic)\s+[\w.~+/=-]{12,}|\b(?:sk|AIza)[-_\w]{16,}|-----BEGIN [A-Z ]+-----|\b(?:base64|data:image|blob:)|^[A-Za-z0-9+/]{80,}={0,2}$)/i;
const UNSAFE_IDENTIFIER_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/**
 * The snapshot boundary is deliberately descriptor based.  These values can
 * originate in imported automation data, so neither validation nor cloning is
 * allowed to read an inherited property, invoke an accessor, or serialize an
 * object with a user supplied `toJSON` method.
 */
function dataDescriptors(value: unknown): Record<string, PropertyDescriptor> | null {
  try {
    if (value === null || typeof value !== 'object' || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value) as Record<string, PropertyDescriptor>;
    return Object.values(descriptors).every((descriptor) => descriptor.enumerable && 'value' in descriptor) ? descriptors : null;
  } catch {
    return null;
  }
}

function isDenseArray(value: unknown): value is unknown[] {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
    if (Object.getOwnPropertySymbols(value).length !== 0) return false;
    const descriptors = Object.getOwnPropertyDescriptors(value) as Record<string, PropertyDescriptor>;
    const length = descriptors['length'];
    if (!length || !('value' in length) || typeof length.value !== 'number' || !Number.isSafeInteger(length.value)) return false;
    const keys = Object.keys(descriptors).filter((key) => key !== 'length');
    if (Object.keys(descriptors).some((key) => key !== 'length' && (!descriptors[key]!.enumerable || !('value' in descriptors[key]!)))) return false;
    return keys.length === length.value && keys.every((key, index) => key === index.toString());
  } catch {
    return false;
  }
}

/**
 * Deliberately stricter than `isPlainRecord` and `isExactDataRecord` in
 * `@/lib/automation/guards`, and kept local for that reason (IMP56 B1).
 *
 * The single difference is the prototype: both shared tiers accept
 * `Object.getPrototypeOf(value) === null`, because `Object.create(null)` is this
 * codebase's standing idiom for an opaque DTO. This guard requires
 * `Object.prototype` **exactly**, so a null-prototype bag is rejected — a snapshot
 * is a JSON document, and every production feed here is a `JSON.parse` result or a
 * literal built in this module. Repointing it at either shared tier would widen
 * what a look preset snapshot is allowed to be, so do not "tidy" it onto them.
 *
 * The `try`/`catch` is the second local requirement: `dataDescriptors` interrogates
 * descriptors, and a Proxy may throw from its traps.
 */
// eslint-disable-next-line no-restricted-syntax -- deliberately STRICTER than @/lib/automation/guards' isPlainRecord: it requires Object.prototype exactly and so rejects a null-prototype bag, which the shared tier accepts. Folding it in would be a weakening. See the comment above.
function isPlainRecord(value: unknown): value is Record<string, unknown> {
  try {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.getPrototypeOf(value) === Object.prototype && dataDescriptors(value) !== null;
  } catch {
    return false;
  }
}

function dataValue(record: Record<string, unknown>, key: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    return descriptor && descriptor.enumerable && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function boundedText(value: unknown, maximum: number): value is string {
  return typeof value === 'string'
    && value === value.trim()
    && value.length > 0
    && value.length <= maximum
    && !UNSAFE_IDENTIFIER_TEXT.test(value)
    && !FORBIDDEN_VALUE.test(value);
}

function invalid(errors: string[], path: string, message: string): false {
  errors.push(path + ' ' + message);
  return false;
}

function cloneClosedData(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
    throw new Error('Look preset parameters must contain JSON data only.');
  }
  if (depth > 8) throw new Error('Look preset parameters exceed the supported nesting depth.');
  if (Array.isArray(value)) {
    if (!isDenseArray(value)) throw new Error('Look preset parameters must use dense ordinary arrays.');
    const length = value.length;
    const copy: unknown[] = new Array(length);
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, index.toString());
      if (!descriptor || !('value' in descriptor)) throw new Error('Look preset array contains an accessor.');
      copy[index] = cloneClosedData(descriptor.value, depth + 1);
    }
    return copy;
  }
  if (!isPlainRecord(value)) throw new Error('Look preset parameters must use plain data records.');
  // Define own data properties so even a malicious "__proto__" key cannot
  // reach Object.prototype's legacy setter.
  const copy = Object.create(Object.prototype) as Record<string, unknown>;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Object.keys(descriptors)) {
    const descriptor = descriptors[key];
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) throw new Error('Look preset parameter record contains an accessor.');
    Object.defineProperty(copy, key, { value: cloneClosedData(descriptor.value, depth + 1), enumerable: true, configurable: true, writable: true });
  }
  return copy;
}

function cloneParam<T extends AdjustmentParamValue>(value: T): T {
  return cloneClosedData(value) as T;
}

function stableSeed(presetId: string, nodeIndex: number, type: AdjustmentOpType): number {
  const source = `${presetId}:${nodeIndex}:${type}:seed-v1`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 10_001;
}

/**
 * A capture may use the full 128-character preset identifier. Never embed it
 * in a point id: this fixed-width FNV-1a namespace plus the structural tuple
 * stays well below the durable 128-character point-id limit. The tuple makes
 * every generated id distinct within a curve channel without relying on hash
 * uniqueness alone.
 */
function stableCurvePointId(presetId: string, nodeIndex: number, channel: string, pointIndex: number, disambiguator = 0): string {
  const source = `${presetId}:${nodeIndex.toString()}:${channel}:${pointIndex.toString()}:curve-point-v2`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = disambiguator === 0 ? '' : `-${disambiguator.toString()}`;
  return `curve-v2-${(hash >>> 0).toString(16).padStart(8, '0')}-${nodeIndex.toString()}-${channel}-${pointIndex.toString()}${suffix}`;
}

function expectedParams(definition: OpDefinition, presetId: string, nodeIndex: number): Record<string, AdjustmentParamValue> {
  const params = Object.create(Object.prototype) as Record<string, AdjustmentParamValue>;
  for (const spec of definition.params) params[spec.name] = spec.kind === 'curve'
    ? withStableCurvePointIds(spec.defaultValue as CurveMap, presetId, nodeIndex)
    : cloneParam(spec.defaultValue);
  if (opUsesSeed(definition)) params.seed = stableSeed(presetId, nodeIndex, definition.type);
  return params;
}

function validNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validateCurve(value: unknown): value is CurveMap {
  if (!isPlainRecord(value) || !hasExactKeys(value, CURVE_CHANNELS)) return false;
  return CURVE_CHANNELS.every((channel) => {
    const points = value[channel];
    if (!isDenseArray(points) || points.length < 2 || points.length > LOOK_PRESET_SNAPSHOT_LIMITS.maxCurvePoints) return false;
    let previousX = -1;
    const ids = new Set<string>();
    return points.every((point) => {
      if (!isPlainRecord(point) || !hasExactKeys(point, ['id', 'x', 'y']) || typeof point.id !== 'string' || point.id.length < 1 || point.id.length > 128 || ids.has(point.id) || !validNumber(point.x, 0, 1) || !validNumber(point.y, 0, 1) || point.x <= previousX) return false;
      ids.add(point.id);
      previousX = point.x;
      return true;
    });
  });
}

/** Upgrade pre-identity local curve values at the durable capture boundary. */
function withStableCurvePointIds(value: CurveMap, presetId: string, nodeIndex: number): CurveMap {
  const copy = Object.create(Object.prototype) as CurveMap;
  for (const channel of CURVE_CHANNELS) {
    const points = value[channel];
    const usedIds = new Set<string>();
    copy[channel] = points.map((point, pointIndex) => {
      let id = point.id && point.id.length > 0 ? point.id : stableCurvePointId(presetId, nodeIndex, channel, pointIndex);
      let disambiguator = 0;
      while (usedIds.has(id)) id = stableCurvePointId(presetId, nodeIndex, channel, pointIndex, ++disambiguator);
      usedIds.add(id);
      return { id, x: point.x, y: point.y };
    });
  }
  return copy;
}

function validateLevels(value: unknown): value is LevelsMap {
  if (!isPlainRecord(value) || !hasExactKeys(value, CURVE_CHANNELS)) return false;
  return CURVE_CHANNELS.every((channel) => {
    const level = value[channel];
    return isPlainRecord(level) && hasExactKeys(level, LEVEL_KEYS)
      && validNumber(level.lowInput, 0, 1) && validNumber(level.highInput, 0, 1) && level.lowInput < level.highInput
      && validNumber(level.gamma, 0.01, 100)
      && validNumber(level.lowOutput, 0, 1) && validNumber(level.highOutput, 0, 1) && level.lowOutput <= level.highOutput
      && typeof level.clampInput === 'boolean' && typeof level.clampOutput === 'boolean';
  });
}

function validateGradientRamp(value: unknown): value is GradientRamp {
  if (!isPlainRecord(value) || !hasExactKeys(value, ['stops']) || !isDenseArray(value.stops) || value.stops.length < 2 || value.stops.length > 32) return false;
  let previousOffset = -1;
  const ids = new Set<string>();
  return value.stops.every((stop) => {
    if (!isPlainRecord(stop) || !hasExactKeys(stop, ['id', 'offset', 'color', 'opacity']) || typeof stop.id !== 'string' || stop.id.length < 1 || stop.id.length > 128 || ids.has(stop.id) || !validNumber(stop.offset, 0, 1) || !validNumber(stop.opacity, 0, 1) || typeof stop.color !== 'string' || !HEX_COLOR.test(stop.color) || stop.offset < previousOffset) return false;
    ids.add(stop.id);
    previousOffset = stop.offset;
    return true;
  });
}

function matchesParamSpec(value: unknown, spec: ParamSpec): value is AdjustmentParamValue {
  switch (spec.kind) {
    case 'checkbox': return typeof value === 'boolean';
    case 'choice': return typeof value === 'string' && spec.options.some((option) => option.value === value);
    case 'color': return typeof value === 'string' && HEX_COLOR.test(value);
    case 'curve': return validateCurve(value);
    case 'levels': return validateLevels(value);
    case 'gradient': return validateGradientRamp(value);
    case 'slider':
    case 'angle':
      if (typeof spec.defaultValue === 'number') return validNumber(value, spec.min, spec.max);
      if (!Array.isArray(spec.defaultValue)) return false;
      return isDenseArray(value) && value.length === spec.defaultValue.length && value.length <= LOOK_PRESET_SNAPSHOT_LIMITS.maxVectorLength
        && value.every((entry) => validNumber(entry, spec.min, spec.max));
  }
}

function matchesSeed(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10_000;
}

function validateNode(value: unknown, path: string, errors: string[]): LookPresetSnapshotNodeV1 | null {
  if (!isPlainRecord(value) || !hasExactKeys(value, NODE_KEYS) || typeof value.type !== 'string' || !hasOp(value.type)) {
    invalid(errors, path, 'must contain exactly type, params, opacity, and enabled for a supported operation.');
    return null;
  }
  if (!validNumber(value.opacity, 0, 1) || typeof value.enabled !== 'boolean' || !isPlainRecord(value.params)) {
    invalid(errors, path, 'contains invalid effective parameters, opacity, or enabled state.');
    return null;
  }
  const definition = getOpDefinition(value.type);
  // Hidden versioned settings (edge-safe Sharpen) are optional: a Look saved before the op had one keeps the older rule.
  const sourceParams = value.params;
  const versionedNames = Object.keys(sourceParams).filter((name) => opVersionedParam(definition.type, name, sourceParams[name]));
  const expectedNames = Array.from(new Set([...definition.params.map((spec) => spec.name), ...(opUsesSeed(definition) ? ['seed'] : []), ...versionedNames]));
  if (!hasExactKeys(value.params, expectedNames)) {
    invalid(errors, path + '.params', 'must contain every and only effective operation parameter.');
    return null;
  }
  const params: Record<string, AdjustmentParamValue> = {};
  for (const spec of definition.params) {
    const param = value.params[spec.name];
    if (!matchesParamSpec(param, spec)) {
      invalid(errors, `${path}.params.${spec.name}`, 'does not match the operation parameter schema.');
      return null;
    }
    params[spec.name] = cloneParam(param);
  }
  if (opUsesSeed(definition)) {
    if (!matchesSeed(value.params.seed)) { invalid(errors, path + '.params.seed', 'must be an integer from 0 through 10000.'); return null; }
    params.seed = value.params.seed;
  }
  for (const name of versionedNames) params[name] = sourceParams[name] as number;
  return { type: value.type, params, opacity: value.opacity, enabled: value.enabled };
}

function cloneSnapshot(snapshot: LookPresetSnapshotV1): LookPresetSnapshotV1 {
  return {
    schemaVersion: LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION,
    opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION,
    id: snapshot.id,
    label: snapshot.label,
    nodes: snapshot.nodes.map((node) => ({ type: node.type, params: Object.fromEntries(Object.entries(node.params).map(([key, value]) => [key, cloneParam(value)])), opacity: node.opacity, enabled: node.enabled })),
  };
}

/** Captures a sparse editor preset as a complete effective, versioned replay snapshot. */
export function captureLookPresetSnapshotV1(preset: OpPreset): LookPresetSnapshotV1 {
  if (!isPlainRecord(preset)) throw new Error('Look preset must be a plain data record.');
  const presetId = dataValue(preset, 'id');
  const presetLabel = dataValue(preset, 'label');
  const presetNodes = dataValue(preset, 'nodes');
  if (!boundedText(presetId, LOOK_PRESET_SNAPSHOT_LIMITS.maxPresetIdChars) || !boundedText(presetLabel, LOOK_PRESET_SNAPSHOT_LIMITS.maxPresetLabelChars)) {
    throw new Error('Look preset id and label must be bounded safe text.');
  }
  if (!isDenseArray(presetNodes) || presetNodes.length === 0 || presetNodes.length > LOOK_PRESET_SNAPSHOT_LIMITS.maxNodesPerPreset) {
    throw new Error('Look preset must contain between 1 and 64 dense nodes.');
  }
  const nodes = presetNodes.map((source, nodeIndex) => {
    if (!isPlainRecord(source)) throw new Error(`Look preset node ${nodeIndex} is unsupported.`);
    const type = dataValue(source, 'type'); const opacity = dataValue(source, 'opacity'); const enabled = dataValue(source, 'enabled'); const sourceParams = dataValue(source, 'params');
    if (typeof type !== 'string' || !hasOp(type)) throw new Error(`Look preset node ${nodeIndex} is unsupported.`);
    if (opacity !== undefined && !validNumber(opacity, 0, 1)) throw new Error(`Look preset node ${nodeIndex} has invalid opacity.`);
    if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error(`Look preset node ${nodeIndex} has invalid enabled state.`);
    const definition = getOpDefinition(type);
    const params = expectedParams(definition, presetId, nodeIndex);
    if (sourceParams !== undefined) {
      if (!isPlainRecord(sourceParams)) throw new Error(`Look preset node ${nodeIndex} parameters must be a plain object.`);
      const paramDescriptors = dataDescriptors(sourceParams);
      if (!paramDescriptors) throw new Error(`Look preset node ${nodeIndex} parameters must be plain data.`);
      for (const name of Object.keys(paramDescriptors)) {
        const value = paramDescriptors[name]!.value;
        const spec = definition.params.find((candidate) => candidate.name === name);
        // V1 Gradient Map snapshots used a source-RGB mix scalar. Current
        // snapshots have exact map semantics; omit the retired field while
        // preserving the complete authored ramp below.
        if (type === 'gradient-map' && name === 'mix') continue;
        if (name === 'seed' && opUsesSeed(definition)) {
          if (!matchesSeed(value)) throw new Error(`Look preset node ${nodeIndex} seed is invalid.`);
          params.seed = value;
        } else if (!spec && opVersionedParam(type, name, value)) {
          // A hidden versioned setting (edge-safe Sharpen) keeps the rule the Look was made with.
          params[name] = value as number;
        } else if (!spec || !matchesParamSpec(value, spec)) {
          throw new Error(`Look preset node ${nodeIndex} parameter “${name}” does not match the operation schema.`);
        } else params[name] = spec.kind === 'curve'
          ? withStableCurvePointIds(value as CurveMap, presetId, nodeIndex)
          : cloneParam(value);
      }
    }
    return { type, params, opacity: opacity ?? 1, enabled: enabled ?? true };
  });
  return assertValidLookPresetSnapshotV1({ schemaVersion: LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION, opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION, id: presetId, label: presetLabel, nodes });
}

/**
 * Legacy snapshots predate durable curve-point identities and the exact
 * Gradient Map ramp. They are data-only records, so upgrade them before
 * validation rather than accepting a second mutable runtime grammar.
 */
function migrateLegacyLookPresetSnapshot(value: unknown, geometryOnly = false): unknown {
  if (!isPlainRecord(value)) return value;
  let copy: Record<string, unknown>;
  try {
    copy = cloneClosedData(value) as Record<string, unknown>;
  } catch {
    // Preserve adversarial input for the strict validator; migration must not
    // turn a validation rejection into a throwing deserialization path.
    return value;
  }
  // Keep generated ids under the durable 128-character identifier cap even
  // when an imported preset uses the full allowed id length.
  const snapshotId = typeof copy.id === 'string' ? stableLegacyId(copy.id) : 'legacy';
  if (!Array.isArray(copy.nodes)) return copy;
  copy.nodes = copy.nodes.map((rawNode, nodeIndex) => {
    if (!isPlainRecord(rawNode)) return rawNode;
    const node = cloneClosedData(rawNode) as Record<string, unknown>;
    if (!isPlainRecord(node.params)) return node;
    const params = cloneClosedData(node.params) as Record<string, unknown>;
    if (node.type === 'vignette' && ['centerX', 'centerY', 'radiusX', 'radiusY'].every(key => !Object.hasOwn(params, key))) {
      Object.assign(params, { centerX: .5, centerY: .5, radiusX: 1, radiusY: 1 });
    }
    if (!geometryOnly && node.type === 'gradient-map') {
      const mix = params.mix;
      if (typeof mix === 'number' && Number.isFinite(mix)) {
        node.opacity = Math.min(1, Math.max(0, typeof node.opacity === 'number' ? node.opacity : 1)) * Math.min(1, Math.max(0, mix));
        delete params.mix;
      }
      if (!isPlainRecord(params.gradient) && typeof params.shadow === 'string' && typeof params.highlight === 'string') {
        params.gradient = { stops: [
          { id: `${snapshotId}-${nodeIndex.toString()}-legacy-shadow`, offset: 0, color: params.shadow, opacity: 1 },
          { id: `${snapshotId}-${nodeIndex.toString()}-legacy-highlight`, offset: 1, color: params.highlight, opacity: 1 },
        ] };
        delete params.shadow;
        delete params.highlight;
      }
    }
    if (!geometryOnly && node.type === 'curves' && isPlainRecord(params.curves)) {
      const curves = cloneClosedData(params.curves) as Record<string, unknown>;
      for (const channel of CURVE_CHANNELS) {
        if (!Array.isArray(curves[channel])) continue;
        const usedIds = new Set<string>();
        curves[channel] = curves[channel].map((rawPoint, pointIndex) => {
          if (!isPlainRecord(rawPoint)) return rawPoint;
          if (typeof rawPoint.id === 'string' && rawPoint.id.length > 0) {
            usedIds.add(rawPoint.id);
            return rawPoint;
          }
          let id = stableCurvePointId(snapshotId, nodeIndex, channel, pointIndex);
          let disambiguator = 0;
          while (usedIds.has(id)) id = stableCurvePointId(snapshotId, nodeIndex, channel, pointIndex, ++disambiguator);
          usedIds.add(id);
          return { ...rawPoint, id };
        });
      }
      params.curves = curves;
    }
    node.params = params;
    return node;
  });
  if (geometryOnly) copy.opEngineVersion = LOOK_PRESET_OP_ENGINE_VERSION;
  return copy;
}

function stableLegacyId(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return `legacy-${(hash >>> 0).toString(36)}`;
}

/** Strict validation and canonical detached materialization for one V1 snapshot. */
export function validateLookPresetSnapshotV1(value: unknown): { snapshot: LookPresetSnapshotV1 | null; errors: string[] } {
  const errors: string[] = [];
  // Identity selects the parser before any transformation. A malformed V2 is
  // never silently accepted as an old snapshot just because it resembles one.
  const isLegacyInput = isPlainRecord(value)
    && value.schemaVersion === LEGACY_LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION
    && value.opEngineVersion === LEGACY_LOOK_PRESET_OP_ENGINE_VERSION;
  const isFrameVignetteInput = isPlainRecord(value) && value.schemaVersion === 2 && value.opEngineVersion === 'op-registry-v2';
  const migrated = isLegacyInput ? migrateLegacyLookPresetSnapshot(value) : isFrameVignetteInput ? migrateLegacyLookPresetSnapshot(value, true) : value;
  if (!isPlainRecord(migrated) || !hasExactKeys(migrated, SNAPSHOT_KEYS)) return { snapshot: null, errors: ['Look preset snapshot has unsupported or missing fields.'] };
  const legacyVersion = migrated.schemaVersion === LEGACY_LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION && migrated.opEngineVersion === LEGACY_LOOK_PRESET_OP_ENGINE_VERSION;
  if (!legacyVersion && migrated.schemaVersion !== LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION) return { snapshot: null, errors: ['Unsupported look preset snapshot schema version.'] };
  if (!legacyVersion && migrated.opEngineVersion !== LOOK_PRESET_OP_ENGINE_VERSION) return { snapshot: null, errors: ['Look preset snapshot op engine version does not match this runtime.'] };
  if (!boundedText(migrated.id, LOOK_PRESET_SNAPSHOT_LIMITS.maxPresetIdChars) || !boundedText(migrated.label, LOOK_PRESET_SNAPSHOT_LIMITS.maxPresetLabelChars)) return { snapshot: null, errors: ['Look preset snapshot id and label must be bounded safe text.'] };
  if (!isDenseArray(migrated.nodes) || migrated.nodes.length === 0 || migrated.nodes.length > LOOK_PRESET_SNAPSHOT_LIMITS.maxNodesPerPreset) return { snapshot: null, errors: ['Look preset snapshot must contain between 1 and 64 dense nodes.'] };
  const nodes = migrated.nodes.map((node, index) => validateNode(node, `lookPresetSnapshot.nodes[${index}]`, errors));
  if (errors.length > 0 || nodes.some((node) => node === null)) return { snapshot: null, errors };
  return { snapshot: { schemaVersion: LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION, opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION, id: migrated.id, label: migrated.label, nodes: nodes as LookPresetSnapshotNodeV1[] }, errors: [] };
}

function assertValidLookPresetSnapshotV1(value: unknown): LookPresetSnapshotV1 {
  const result = validateLookPresetSnapshotV1(value);
  if (!result.snapshot) throw new Error(result.errors.join(' '));
  return cloneSnapshot(result.snapshot);
}

export function materializeLookPresetSnapshotV1(value: unknown): LookPresetSnapshotV1 {
  return assertValidLookPresetSnapshotV1(value);
}

export function validateLookPresetSnapshots(value: unknown): LookPresetSnapshotValidation {
  if (!isDenseArray(value) || value.length > LOOK_PRESET_SNAPSHOT_LIMITS.maxPresets) return { snapshots: null, errors: ['Look preset snapshots must be a bounded dense array.'] };
  const ids = new Set<string>();
  const snapshots: LookPresetSnapshotV1[] = [];
  const errors: string[] = [];
  value.forEach((entry, index) => {
    const result = validateLookPresetSnapshotV1(entry);
    if (!result.snapshot) { errors.push(...result.errors.map((error) => `lookPresetSnapshots[${index}] ${error}`)); return; }
    if (ids.has(result.snapshot.id)) { errors.push(`lookPresetSnapshots[${index}].id must be unique.`); return; }
    ids.add(result.snapshot.id);
    snapshots.push(result.snapshot);
  });
  return errors.length === 0 ? { snapshots: snapshots.map(cloneSnapshot), errors: [] } : { snapshots: null, errors };
}

export function assertValidLookPresetSnapshots(value: unknown): LookPresetSnapshotV1[] {
  const result = validateLookPresetSnapshots(value);
  if (!result.snapshots) throw new Error(result.errors.join(' '));
  return result.snapshots;
}

export function firstReferencedLookPresetIds(recipe: Pick<AutomationRecipe, 'steps'>): string[] {
  const seen = new Set<string>();
  return recipe.steps.flatMap((step) => step.type === 'apply-look-preset' && !seen.has(step.presetId) ? (seen.add(step.presetId), [step.presetId]) : []);
}

export function validateLookPresetSnapshotCoverage(recipe: Pick<AutomationRecipe, 'steps'>, snapshots: unknown): LookPresetSnapshotValidation {
  const validated = validateLookPresetSnapshots(snapshots);
  if (!validated.snapshots) return validated;
  const expected = firstReferencedLookPresetIds(recipe);
  if (validated.snapshots.length !== expected.length || validated.snapshots.some((snapshot, index) => snapshot.id !== expected[index])) {
    return { snapshots: null, errors: ['Look preset snapshots must cover each referenced preset exactly once in first-reference order.'] };
  }
  return validated;
}

export function assertLookPresetSnapshotCoverage(recipe: Pick<AutomationRecipe, 'steps'>, snapshots: unknown): LookPresetSnapshotV1[] {
  const result = validateLookPresetSnapshotCoverage(recipe, snapshots);
  if (!result.snapshots) throw new Error(result.errors.join(' '));
  return result.snapshots;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isPlainRecord(value)) return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

export function serializeLookPresetSnapshotsCanonical(value: unknown): string {
  return canonicalJson(assertValidLookPresetSnapshots(value));
}

/** Deterministic correlation aid only, never an authenticity or tamper-proofing control. */
export function lookPresetSnapshotsCorrelationFingerprint(value: unknown): string {
  const source = serializeLookPresetSnapshotsCanonical(value);
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < source.length; index += 1) { hash ^= BigInt(source.charCodeAt(index)); hash = BigInt.asUintN(64, hash * 0x100000001b3n); }
  return 'look-preset-correlation-v1:' + hash.toString(16).padStart(16, '0');
}
