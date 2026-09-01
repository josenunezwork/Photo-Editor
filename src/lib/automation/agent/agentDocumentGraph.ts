import { BLEND_MODES } from '@/engine/blendModes';
import { getOpDefinition, hasOp, type ParamSpec } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import type { LayerStyleType } from '@/model/Layer';
import type { BlendMode } from '@/model/types';

/**
 * A deliberately small document graph that is safe to disclose to a provider.
 * It is positional by design: local document and layer identifiers never cross
 * this boundary, and a handle is only usable with the revision that produced it.
 */
export const AGENT_DOCUMENT_GRAPH_V1 = 'agent-document-graph-v1';
export const MAX_AGENT_DOCUMENT_GRAPH_LAYERS = 256;

/** Shared representability bounds for every provider-visible document graph. */
export const AGENT_DOCUMENT_GRAPH_MAX_EDGE = 100_000;
export const AGENT_DOCUMENT_GRAPH_MAX_OFFSET = 1_000_000;
export const AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES = 360_000;
const MAX_DOCUMENT_EDGE = AGENT_DOCUMENT_GRAPH_MAX_EDGE;
const MAX_OFFSET = AGENT_DOCUMENT_GRAPH_MAX_OFFSET;
const MAX_ROTATION_DEGREES = AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES;
const MAX_ROTATION_RADIANS = MAX_ROTATION_DEGREES * Math.PI / 180;
const MAX_EFFECTS_OR_STYLES = 256;
const MAX_AGENT_DOCUMENT_GRAPH_JSON_BYTES = 262_144;
const own = Object.prototype.hasOwnProperty;
const encoder = new TextEncoder();
export const AGENT_LAYER_BLEND_MODE_IDS = Object.freeze(BLEND_MODES.map((mode) => mode.id));
const BLEND_MODE_IDS = new Set<string>(AGENT_LAYER_BLEND_MODE_IDS);
const SAFE_TYPE = /^[a-z][a-z0-9-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const AGENT_LAYER_STYLE_TYPES = new Set<string>([
  'drop-shadow',
  'inner-shadow',
  'outer-glow',
  'inner-glow',
  'bevel-emboss',
  'stroke',
  'color-overlay',
  'gradient-overlay',
] as const satisfies readonly LayerStyleType[]);

type UnknownRecord = Record<string, unknown>;

export type AgentLayerContentKindV1 = 'pixels' | 'text' | 'vector';

export interface AgentDocumentGraphLayerV1 {
  readonly handle: string;
  readonly parentHandle: string | null;
  readonly type: 'raster' | 'group' | 'adjustment';
  /** Current builders always emit this; omission admits legacy V1 graphs. */
  readonly contentKind?: AgentLayerContentKindV1;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacityBps: number;
  readonly blendMode: BlendMode;
  readonly hasMask: boolean;
  readonly maskEnabled: boolean;
  readonly clipToBelow: boolean;
  readonly adjustmentScope: 'backdrop' | 'group' | 'clipping-base';
  readonly effectTypes: readonly string[];
  /**
   * ADR 0031: per-effect closed bounded scalar params, aligned index-for-index
   * with `effectTypes` — exactly what a `manage_effect` update needs to match
   * the observed stack. Only registry-validated scalar kinds ride (slider/
   * angle numbers within spec bounds, choice ids, checkboxes, hex colors);
   * seeds, curves/levels maps, and vector params stay local. Optional on the
   * wire for additive compatibility.
   */
  readonly effectParams?: readonly Readonly<Record<string, number | boolean | string>>[];
  readonly styleTypes: readonly string[];
  readonly transform: Readonly<{
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    rotationMilliDegrees: number;
  }>;
}

export interface AgentDocumentGraphV1 {
  readonly version: typeof AGENT_DOCUMENT_GRAPH_V1;
  readonly document: Readonly<{ width: number; height: number; revision: number }>;
  readonly activeHandle: string | null;
  readonly layers: readonly AgentDocumentGraphLayerV1[];
  /** SHA-256 of this graph excluding this digest field, using canonical JSON. */
  readonly graphDigest: string;
}

export type AgentLayerHandleResolutionV1 =
  | Readonly<{ ok: true; layerId: string }>
  | Readonly<{ ok: false; reason: 'document-missing' | 'document-changed' | 'revision-changed' | 'handle-invalid' }>;

export interface AgentLayerBindingV1 {
  readonly documentId: string;
  readonly revision: number;
  readonly handle: string;
}

export interface AgentSetLayerPropertiesV1 {
  readonly layer: string;
  readonly visible?: boolean;
  readonly opacityBps?: number;
  readonly blendMode?: BlendMode;
}

/** This is local-only: callers must never include its layerId in provider input/output. */
export interface AgentSetLayerPropertiesMutationPlanV1 {
  readonly layerId: string;
  readonly visible?: boolean;
  readonly opacity?: number;
  readonly blendMode?: BlendMode;
}

function record(value: unknown): UnknownRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as UnknownRecord : null;
}

function exactDataRecord(source: unknown, keys: readonly string[]): UnknownRecord | null {
  const candidate = record(source);
  if (!candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null;
  const actual = Object.keys(candidate);
  if (actual.length !== keys.length || !actual.every((key) => keys.includes(key))) return null;
  for (const key of actual) {
    const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  return candidate;
}

/** Never invokes a getter or traverses an inherited property. */
function value(source: unknown, key: string): unknown {
  const candidate = record(source);
  if (!candidate || !own.call(candidate, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
  return descriptor && own.call(descriptor, 'value') ? descriptor.value : undefined;
}

function strictArray(source: unknown, maximum: number): readonly unknown[] | null {
  if (!Array.isArray(source) || source.length > maximum) return null;
  const keys = Object.keys(source);
  if (keys.length !== source.length || Object.getOwnPropertySymbols(source).length !== 0) return null;
  const items: unknown[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
    items.push(descriptor.value);
  }
  return items;
}

function integer(source: unknown, minimum: number, maximum: number): number | null {
  return typeof source === 'number' && Number.isSafeInteger(source) && source >= minimum && source <= maximum ? source : null;
}

function finite(source: unknown, minimum: number, maximum: number): number | null {
  return typeof source === 'number' && Number.isFinite(source) && source >= minimum && source <= maximum ? source : null;
}

function boolean(source: unknown): boolean | null {
  return typeof source === 'boolean' ? source : null;
}

function providerContentKind(source: unknown): AgentLayerContentKindV1 | null {
  return source === 'pixels' || source === 'text' || source === 'vector' ? source : null;
}

function localContentKind(type: unknown, text: unknown, vector: unknown): AgentLayerContentKindV1 | null {
  const hasText = text !== undefined;
  const hasVector = vector !== undefined;
  if (hasText && hasVector) return null;
  if ((hasText || hasVector) && type !== 'raster') return null;
  if (hasText) return record(text) ? 'text' : null;
  if (hasVector) return record(vector) ? 'vector' : null;
  return 'pixels';
}

function safeType(source: unknown): string | null {
  return typeof source === 'string' && SAFE_TYPE.test(source) ? source : null;
}

function nullRecord<T extends object>(properties: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), properties)) as Readonly<T>;
}

function nullArray<T>(items: readonly T[]): readonly T[] {
  const copy = items.slice();
  Object.setPrototypeOf(copy, null);
  return Object.freeze(copy);
}

function resolutionFailure(reason: Extract<AgentLayerHandleResolutionV1, { ok: false }>['reason']): AgentLayerHandleResolutionV1 {
  return nullRecord({ ok: false as const, reason });
}

function resolutionSuccess(layerId: string): AgentLayerHandleResolutionV1 {
  return nullRecord({ ok: true as const, layerId });
}

function canonicalJson(source: unknown, depth = 0, count = { value: 0 }): string {
  if (depth > 12 || ++count.value > 16_384) throw new TypeError('Agent document graph exceeds canonical bounds.');
  if (source === null || typeof source === 'boolean' || typeof source === 'string') return JSON.stringify(source);
  if (typeof source === 'number') {
    if (!Number.isFinite(source)) throw new TypeError('Agent document graph contains a non-finite number.');
    return JSON.stringify(source);
  }
  if (Array.isArray(source)) {
    const items: string[] = [];
    for (let index = 0; index < source.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(source, String(index));
      if (!descriptor || !own.call(descriptor, 'value')) throw new TypeError('Agent document graph array is malformed.');
      items.push(canonicalJson(descriptor.value, depth + 1, count));
    }
    return `[${items.join(',')}]`;
  }
  const candidate = record(source);
  if (!candidate) throw new TypeError('Agent document graph contains a non-plain value.');
  return `{${Object.keys(candidate).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value(candidate, key), depth + 1, count)}`).join(',')}}`;
}

async function sha256(source: unknown): Promise<string> {
  const bytes = encoder.encode(canonicalJson(source));
  if (bytes.byteLength > MAX_AGENT_DOCUMENT_GRAPH_JSON_BYTES) throw new RangeError('Agent document graph exceeds its byte limit.');
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function parseTypeList(source: unknown, allowed: (type: string) => boolean): readonly string[] | null {
  const items = strictArray(source, MAX_EFFECTS_OR_STYLES);
  if (!items) return null;
  const types: string[] = [];
  for (const item of items) {
    const type = safeType(value(item, 'type'));
    if (!type || !allowed(type)) return null;
    types.push(type);
  }
  return nullArray(types);
}

const EFFECT_PARAM_COLOR = /^#[0-9a-f]{6}$/;
const MAX_EFFECT_PARAMS_PER_EFFECT = 32;

/** True for a registry param whose value is representable as a bounded provider-safe scalar. */
function scalarEffectParamValue(spec: ParamSpec, raw: unknown): number | boolean | string | null {
  if (spec.name === 'seed') return null;
  if ((spec.kind === 'slider' || spec.kind === 'angle') && !Array.isArray(spec.defaultValue)) {
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= spec.min && raw <= spec.max ? raw : null;
  }
  if (spec.kind === 'choice') return typeof raw === 'string' && spec.options.some((option) => option.value === raw) ? raw : null;
  if (spec.kind === 'checkbox') return typeof raw === 'boolean' ? raw : null;
  if (spec.kind === 'color') return typeof raw === 'string' && EFFECT_PARAM_COLOR.test(raw) ? raw : null;
  return null;
}

/**
 * ADR 0031 builder side: projects one local effect's params onto the closed
 * scalar record. Non-scalar or out-of-spec values are omitted (never clamped,
 * never guessed), so the emitted record always re-validates strictly.
 */
function buildScalarEffectParams(type: string, rawParams: unknown): Readonly<Record<string, number | boolean | string>> {
  const output: Record<string, number | boolean | string> = Object.create(null);
  const specs = getOpDefinition(type as Parameters<typeof getOpDefinition>[0]).params;
  for (const spec of specs) {
    const parsed = scalarEffectParamValue(spec, value(rawParams, spec.name));
    if (parsed !== null) output[spec.name] = parsed;
  }
  return Object.freeze(output);
}

/** Builder-side effects parse: closed type list plus aligned scalar param records. */
function parseEffectList(source: unknown): Readonly<{ types: readonly string[]; params: readonly Readonly<Record<string, number | boolean | string>>[] }> | null {
  const items = strictArray(source, MAX_EFFECTS_OR_STYLES);
  if (!items) return null;
  const types: string[] = [];
  const params: Readonly<Record<string, number | boolean | string>>[] = [];
  for (const item of items) {
    const type = safeType(value(item, 'type'));
    if (!type || !hasOp(type)) return null;
    types.push(type);
    params.push(buildScalarEffectParams(type, value(item, 'params')));
  }
  return nullRecord({ types: nullArray(types), params: nullArray(params) });
}

/** Strict wire-side validation of `effectParams` against the aligned effect types. */
function parseProviderEffectParams(source: unknown, effectTypes: readonly string[]): readonly Readonly<Record<string, number | boolean | string>>[] | null {
  const items = strictArray(source, MAX_EFFECTS_OR_STYLES);
  if (!items || items.length !== effectTypes.length) return null;
  const output: Readonly<Record<string, number | boolean | string>>[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const type = effectTypes[index];
    const candidate = record(items[index]);
    if (!type || !hasOp(type) || !candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null;
    const keys = Object.keys(candidate);
    if (keys.length > MAX_EFFECT_PARAMS_PER_EFFECT) return null;
    const specs = getOpDefinition(type as Parameters<typeof getOpDefinition>[0]).params;
    const parsed: Record<string, number | boolean | string> = Object.create(null);
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
      if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
      const spec = specs.find((entry) => entry.name === key);
      const parsedValue = spec ? scalarEffectParamValue(spec, descriptor.value) : null;
      if (parsedValue === null) return null;
      parsed[key] = parsedValue;
    }
    output.push(Object.freeze(parsed));
  }
  return nullArray(output);
}

interface ParsedLocalLayer {
  readonly id: string;
  readonly parentId: string | null;
  readonly output: AgentDocumentGraphLayerV1;
}

function parseLayer(source: unknown, index: number): ParsedLocalLayer | null {
  const id = value(source, 'id');
  const parentId = value(source, 'parentId');
  const type = value(source, 'type');
  const contentKind = localContentKind(type, value(source, 'text'), value(source, 'vector'));
  const visible = boolean(value(source, 'visible'));
  const locked = boolean(value(source, 'locked'));
  const opacity = finite(value(source, 'opacity'), 0, 1);
  const blendMode = value(source, 'blendMode');
  const hasMask = boolean(value(source, 'hasMask'));
  const maskEnabled = boolean(value(source, 'maskEnabled'));
  const clipToBelow = boolean(value(source, 'clipToBelow'));
  const adjustmentScope = value(source, 'adjustmentScope');
  const offset = value(source, 'offset');
  const size = value(source, 'size');
  // Editor layers store radians; the provider graph intentionally exposes
  // bounded milli-degrees to keep its DTO integer-only and unit-explicit.
  const rotation = finite(value(source, 'rotation'), -MAX_ROTATION_RADIANS, MAX_ROTATION_RADIANS);
  const effects = parseEffectList(value(source, 'effects'));
  const effectTypes = effects ? effects.types : null;
  const styleTypes = parseTypeList(value(source, 'styles'), (type) => AGENT_LAYER_STYLE_TYPES.has(type));
  const offsetX = finite(value(offset, 'x'), -MAX_OFFSET, MAX_OFFSET);
  const offsetY = finite(value(offset, 'y'), -MAX_OFFSET, MAX_OFFSET);
  const width = finite(value(size, 'w'), 0, MAX_DOCUMENT_EDGE);
  const height = finite(value(size, 'h'), 0, MAX_DOCUMENT_EDGE);
  if (
    typeof id !== 'string' || id.length < 1 || id.length > 512 || (parentId !== null && (typeof parentId !== 'string' || parentId.length < 1 || parentId.length > 512))
    || (type !== 'raster' && type !== 'group' && type !== 'adjustment') || !contentKind || visible === null || locked === null || opacity === null
    || typeof blendMode !== 'string' || !BLEND_MODE_IDS.has(blendMode) || hasMask === null || maskEnabled === null || clipToBelow === null
    || (adjustmentScope !== 'backdrop' && adjustmentScope !== 'group' && adjustmentScope !== 'clipping-base') || rotation === null
    || !effects || !effectTypes || !styleTypes || offsetX === null || offsetY === null || width === null || height === null
  ) return null;
  const output = nullRecord<AgentDocumentGraphLayerV1>({
    handle: `layer-${index + 1}`,
    parentHandle: null,
    type,
    contentKind,
    visible,
    locked,
    opacityBps: Math.round(opacity * 10_000),
    blendMode: blendMode as BlendMode,
    hasMask,
    maskEnabled,
    clipToBelow,
    adjustmentScope,
    effectTypes,
    effectParams: effects.params,
    styleTypes,
    transform: nullRecord({ offsetX, offsetY, width, height, rotationMilliDegrees: Math.round(rotation * 180_000 / Math.PI) }),
  });
  return nullRecord({ id, parentId, output });
}

/**
 * Builds a frozen, provider-safe view. A malformed/hostile document is a capability
 * gap rather than a partial disclosure, so it returns null without reading getters.
 */
async function buildAgentDocumentGraphUnsafe(document: Document | unknown | null | undefined): Promise<AgentDocumentGraphV1 | null> {
  if (document === null || document === undefined) return null;
  const width = integer(value(document, 'width'), 1, MAX_DOCUMENT_EDGE);
  const height = integer(value(document, 'height'), 1, MAX_DOCUMENT_EDGE);
  const revision = integer(value(document, 'revision'), 0, 2 ** 31 - 1);
  const activeLayerId = value(document, 'activeLayerId');
  const rawLayers = strictArray(value(document, 'layers'), MAX_AGENT_DOCUMENT_GRAPH_LAYERS);
  if (width === null || height === null || revision === null || (activeLayerId !== null && typeof activeLayerId !== 'string') || !rawLayers) return null;

  const parsed = rawLayers.map((layer, index) => parseLayer(layer, index));
  if (parsed.some((layer) => layer === null)) return null;
  const layers = parsed as ParsedLocalLayer[];
  const generatedHandles = new Set(layers.map((layer) => layer.output.handle));
  // Handles are the only layer identifiers a provider may see. If a local ID
  // happens to equal one, fail closed rather than risk turning a local ID into
  // provider-visible data or making the positional binding ambiguous.
  if (layers.some((layer) => generatedHandles.has(layer.id))) return null;
  const handlesById = new Map<string, string>();
  for (const layer of layers) {
    if (handlesById.has(layer.id)) return null;
    handlesById.set(layer.id, layer.output.handle);
  }
  if (activeLayerId !== null && !handlesById.has(activeLayerId)) return null;

  const outputLayers: AgentDocumentGraphLayerV1[] = [];
  for (const layer of layers) {
    const parentHandle = layer.parentId === null ? null : handlesById.get(layer.parentId) ?? null;
    if (layer.parentId !== null && parentHandle === null) return null;
    if (parentHandle === layer.output.handle) return null;
    outputLayers.push(nullRecord({ ...layer.output, parentHandle }));
  }
  const base: Omit<AgentDocumentGraphV1, 'graphDigest'> = nullRecord({
    version: AGENT_DOCUMENT_GRAPH_V1 as typeof AGENT_DOCUMENT_GRAPH_V1,
    document: nullRecord({ width, height, revision }),
    activeHandle: activeLayerId === null ? null : handlesById.get(activeLayerId) ?? null,
    layers: nullArray(outputLayers),
  });
  return parseAgentDocumentGraphV1(nullRecord<AgentDocumentGraphV1>({ ...base, graphDigest: await sha256(base) }));
}

export async function buildAgentDocumentGraphV1(document: Document | unknown | null | undefined): Promise<AgentDocumentGraphV1 | null> {
  try {
    return await buildAgentDocumentGraphUnsafe(document);
  } catch {
    return null;
  }
}

function parseLayerHandle(valueToParse: unknown): string | null {
  if (typeof valueToParse !== 'string' || !/^layer-(?:[1-9]|[1-9][0-9]{1,2})$/.test(valueToParse)) return null;
  const index = Number(valueToParse.slice('layer-'.length));
  return index >= 1 && index <= MAX_AGENT_DOCUMENT_GRAPH_LAYERS ? valueToParse : null;
}

function parseProviderTypeList(source: unknown, allowed: (type: string) => boolean): readonly string[] | null {
  const items = strictArray(source, MAX_EFFECTS_OR_STYLES);
  if (!items) return null;
  const output: string[] = [];
  for (const item of items) {
    const parsed = safeType(item);
    if (!parsed || !allowed(parsed)) return null;
    output.push(parsed);
  }
  return nullArray(output);
}

const PROVIDER_GRAPH_LAYER_KEYS = [
  'handle',
  'parentHandle',
  'type',
  'visible',
  'locked',
  'opacityBps',
  'blendMode',
  'hasMask',
  'maskEnabled',
  'clipToBelow',
  'adjustmentScope',
  'effectTypes',
  'styleTypes',
  'transform',
] as const;

function parseProviderGraphLayer(source: unknown, index: number): AgentDocumentGraphLayerV1 | null {
  // ADR 0031 `effectParams` and IMP62 `contentKind` are additive V1 keys.
  const candidate = exactDataRecord(source, [...PROVIDER_GRAPH_LAYER_KEYS, 'effectParams', 'contentKind'])
    ?? exactDataRecord(source, [...PROVIDER_GRAPH_LAYER_KEYS, 'contentKind'])
    ?? exactDataRecord(source, [...PROVIDER_GRAPH_LAYER_KEYS, 'effectParams'])
    ?? exactDataRecord(source, PROVIDER_GRAPH_LAYER_KEYS);
  if (!candidate) return null;
  const handle = parseLayerHandle(value(candidate, 'handle'));
  const rawParent = value(candidate, 'parentHandle');
  const parentHandle = rawParent === null ? null : parseLayerHandle(rawParent);
  const type = value(candidate, 'type');
  const hasContentKind = own.call(candidate, 'contentKind');
  const contentKind = hasContentKind ? providerContentKind(value(candidate, 'contentKind')) : null;
  const visible = boolean(value(candidate, 'visible'));
  const locked = boolean(value(candidate, 'locked'));
  const opacityBps = integer(value(candidate, 'opacityBps'), 0, 10_000);
  const blendMode = value(candidate, 'blendMode');
  const hasMask = boolean(value(candidate, 'hasMask'));
  const maskEnabled = boolean(value(candidate, 'maskEnabled'));
  const clipToBelow = boolean(value(candidate, 'clipToBelow'));
  const adjustmentScope = value(candidate, 'adjustmentScope');
  const effectTypes = parseProviderTypeList(value(candidate, 'effectTypes'), hasOp);
  const hasEffectParams = own.call(candidate, 'effectParams');
  const effectParams = hasEffectParams && effectTypes ? parseProviderEffectParams(value(candidate, 'effectParams'), effectTypes) : null;
  const styleTypes = parseProviderTypeList(value(candidate, 'styleTypes'), (type) => AGENT_LAYER_STYLE_TYPES.has(type));
  const transform = exactDataRecord(value(candidate, 'transform'), ['offsetX', 'offsetY', 'width', 'height', 'rotationMilliDegrees']);
  const offsetX = finite(value(transform, 'offsetX'), -MAX_OFFSET, MAX_OFFSET);
  const offsetY = finite(value(transform, 'offsetY'), -MAX_OFFSET, MAX_OFFSET);
  const width = finite(value(transform, 'width'), 0, MAX_DOCUMENT_EDGE);
  const height = finite(value(transform, 'height'), 0, MAX_DOCUMENT_EDGE);
  const rotationMilliDegrees = integer(value(transform, 'rotationMilliDegrees'), -MAX_ROTATION_DEGREES * 1000, MAX_ROTATION_DEGREES * 1000);
  if (
    handle !== `layer-${index + 1}` || (rawParent !== null && !parentHandle)
    || (type !== 'raster' && type !== 'group' && type !== 'adjustment')
    || (hasContentKind && !contentKind)
    || ((contentKind === 'text' || contentKind === 'vector') && type !== 'raster')
    || visible === null || locked === null || opacityBps === null
    || typeof blendMode !== 'string' || !BLEND_MODE_IDS.has(blendMode)
    || hasMask === null || maskEnabled === null || clipToBelow === null
    || (adjustmentScope !== 'backdrop' && adjustmentScope !== 'group' && adjustmentScope !== 'clipping-base')
    || !effectTypes || !styleTypes || !transform || (hasEffectParams && !effectParams)
    || offsetX === null || offsetY === null || width === null || height === null || rotationMilliDegrees === null
  ) return null;
  return nullRecord({
    handle,
    parentHandle,
    type,
    ...(contentKind ? { contentKind } : {}),
    visible,
    locked,
    opacityBps,
    blendMode: blendMode as BlendMode,
    hasMask,
    maskEnabled,
    clipToBelow,
    adjustmentScope,
    effectTypes,
    ...(effectParams ? { effectParams } : {}),
    styleTypes,
    transform: nullRecord({ offsetX, offsetY, width, height, rotationMilliDegrees }),
  });
}

/**
 * Strictly copies an untrusted wire graph. The digest is syntactically checked;
 * the enclosing observation digest and local revision fence bind it to a run.
 */
function parseAgentDocumentGraphUnsafe(source: unknown): AgentDocumentGraphV1 | null {
  const candidate = exactDataRecord(source, ['version', 'document', 'activeHandle', 'layers', 'graphDigest']);
  if (!candidate || value(candidate, 'version') !== AGENT_DOCUMENT_GRAPH_V1) return null;
  const rawDocument = exactDataRecord(value(candidate, 'document'), ['width', 'height', 'revision']);
  const width = integer(value(rawDocument, 'width'), 1, MAX_DOCUMENT_EDGE);
  const height = integer(value(rawDocument, 'height'), 1, MAX_DOCUMENT_EDGE);
  const revision = integer(value(rawDocument, 'revision'), 0, 2 ** 31 - 1);
  const rawLayers = strictArray(value(candidate, 'layers'), MAX_AGENT_DOCUMENT_GRAPH_LAYERS);
  const rawActive = value(candidate, 'activeHandle');
  const activeHandle = rawActive === null ? null : parseLayerHandle(rawActive);
  const graphDigest = value(candidate, 'graphDigest');
  if (
    !rawDocument || width === null || height === null || revision === null || !rawLayers
    || (rawActive !== null && !activeHandle) || typeof graphDigest !== 'string' || !SHA256.test(graphDigest)
  ) return null;
  const layers: AgentDocumentGraphLayerV1[] = [];
  for (let index = 0; index < rawLayers.length; index += 1) {
    const parsed = parseProviderGraphLayer(rawLayers[index], index);
    if (!parsed) return null;
    layers.push(parsed);
  }
  const byHandle = new Map(layers.map((layer) => [layer.handle, layer]));
  if (activeHandle && !byHandle.has(activeHandle)) return null;
  for (const layer of layers) {
    if (layer.parentHandle === null) continue;
    const parent = byHandle.get(layer.parentHandle);
    if (!parent || parent.type !== 'group' || parent.handle === layer.handle) return null;
    const visited = new Set([layer.handle]);
    let next: AgentDocumentGraphLayerV1 | undefined = parent;
    while (next) {
      if (visited.has(next.handle)) return null;
      visited.add(next.handle);
      next = next.parentHandle ? byHandle.get(next.parentHandle) : undefined;
    }
  }
  const output = nullRecord<AgentDocumentGraphV1>({
    version: AGENT_DOCUMENT_GRAPH_V1,
    document: nullRecord({ width, height, revision }),
    activeHandle,
    layers: nullArray(layers),
    graphDigest,
  });
  if (encoder.encode(canonicalJson(output)).byteLength > MAX_AGENT_DOCUMENT_GRAPH_JSON_BYTES) return null;
  return output;
}

export function parseAgentDocumentGraphV1(source: unknown): AgentDocumentGraphV1 | null {
  try {
    return parseAgentDocumentGraphUnsafe(source);
  } catch {
    return null;
  }
}

/** Resolve an opaque handle only after proving the same local document revision. */
function resolveAgentLayerHandleUnsafe(document: Document | unknown | null | undefined, binding: AgentLayerBindingV1 | unknown): AgentLayerHandleResolutionV1 {
  if (document === null || document === undefined) return resolutionFailure('document-missing');
  const documentId = value(document, 'id');
  const revision = integer(value(document, 'revision'), 0, 2 ** 31 - 1);
  const layers = strictArray(value(document, 'layers'), MAX_AGENT_DOCUMENT_GRAPH_LAYERS);
  const requestedDocumentId = value(binding, 'documentId');
  const requestedRevision = integer(value(binding, 'revision'), 0, 2 ** 31 - 1);
  const handle = parseLayerHandle(value(binding, 'handle'));
  if (typeof documentId !== 'string' || typeof requestedDocumentId !== 'string' || documentId !== requestedDocumentId) return resolutionFailure('document-changed');
  if (revision === null || requestedRevision === null || revision !== requestedRevision) return resolutionFailure('revision-changed');
  if (!layers || !handle) return resolutionFailure('handle-invalid');
  const index = Number(handle.slice('layer-'.length)) - 1;
  const layerId = value(layers[index], 'id');
  return typeof layerId === 'string' && layerId.length > 0
    ? resolutionSuccess(layerId)
    : resolutionFailure('handle-invalid');
}

export function resolveAgentLayerHandleV1(document: Document | unknown | null | undefined, binding: AgentLayerBindingV1 | unknown): AgentLayerHandleResolutionV1 {
  try {
    return resolveAgentLayerHandleUnsafe(document, binding);
  } catch {
    return resolutionFailure('handle-invalid');
  }
}

/** Strict, provider-facing DTO for reversible visibility/opacity/blend edits. */
function parseAgentSetLayerPropertiesUnsafe(source: unknown): AgentSetLayerPropertiesV1 | null {
  const candidate = record(source);
  if (!candidate || Object.getOwnPropertySymbols(candidate).length !== 0) return null;
  const keys = Object.keys(candidate);
  if (keys.length < 2 || keys.length > 4 || !keys.includes('layer') || !keys.every((key) => ['layer', 'visible', 'opacityBps', 'blendMode'].includes(key))) return null;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(candidate, key);
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  const layer = parseLayerHandle(value(candidate, 'layer'));
  const visibleValue = value(candidate, 'visible');
  const opacityValue = value(candidate, 'opacityBps');
  const blendValue = value(candidate, 'blendMode');
  const visible = visibleValue === undefined ? undefined : boolean(visibleValue);
  const opacityBps = opacityValue === undefined ? undefined : integer(opacityValue, 0, 10_000);
  const blendMode = blendValue === undefined ? undefined : typeof blendValue === 'string' && BLEND_MODE_IDS.has(blendValue) ? blendValue as BlendMode : null;
  if (!layer || visible === null || opacityBps === null || blendMode === null
    || visible === undefined && opacityBps === undefined && blendMode === undefined) return null;
  return nullRecord({
    layer,
    ...(visible !== undefined ? { visible } : {}),
    ...(opacityBps !== undefined ? { opacityBps } : {}),
    ...(blendMode !== undefined ? { blendMode } : {}),
  });
}

export function parseAgentSetLayerPropertiesV1(source: unknown): AgentSetLayerPropertiesV1 | null {
  try {
    return parseAgentSetLayerPropertiesUnsafe(source);
  } catch {
    return null;
  }
}

/** Maps provider-safe bps to editor opacity, after local handle resolution. It never mutates state. */
export function buildAgentSetLayerPropertiesMutationPlanV1(
  document: Document | unknown | null | undefined,
  binding: AgentLayerBindingV1 | unknown,
  properties: AgentSetLayerPropertiesV1 | unknown,
): AgentSetLayerPropertiesMutationPlanV1 | AgentLayerHandleResolutionV1 | null {
  try {
    const parsed = parseAgentSetLayerPropertiesV1(properties);
    if (!parsed) return null;
    const resolved = resolveAgentLayerHandleV1(document, nullRecord({
      documentId: value(binding, 'documentId'),
      revision: value(binding, 'revision'),
      handle: parsed.layer,
    }));
    if (!resolved.ok) return resolved;
    return nullRecord({
      layerId: resolved.layerId,
      ...(parsed.visible !== undefined ? { visible: parsed.visible } : {}),
      ...(parsed.opacityBps !== undefined ? { opacity: parsed.opacityBps / 10_000 } : {}),
      ...(parsed.blendMode !== undefined ? { blendMode: parsed.blendMode } : {}),
    });
  } catch {
    return null;
  }
}
