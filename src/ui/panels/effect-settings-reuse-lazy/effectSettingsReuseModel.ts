import { getOpDefinition, HUE_RANGE_LABELS, SELECTIVE_COLOR_RANGES, type ParamSpec } from '@/engine/ops/registry';
import { shortenName } from '@/lib/shell/copyFormat';
import { isRecord } from '@/lib/guards';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { EffectSettingsReuseOwner } from '@/ui/panels/properties/effectSettingsReuseOwner';
import { supportsSettingsReuse } from '@/ui/panels/properties/effectSettingsReuseOwner';
import { REUSE_REVIEW_COPY } from './effectSettingsReuseCopy';

export type ReuseValue = number | number[] | string | boolean;
export type ReuseValues = Readonly<Record<string, ReuseValue>>;
export interface ReuseSource {
  readonly layerId: string;
  readonly nodeId: string;
  readonly layer: WeakRef<Layer>;
  readonly node: WeakRef<AdjustmentNode>;
  readonly name: string;
  readonly position: number;
  readonly layerPosition: number;
}
export interface ReuseRequest {
  readonly source: ReuseSource;
  readonly original: ReuseValues;
  readonly values: ReuseValues;
  readonly fields: readonly string[];
}
export const REUSE_PAGE_SIZE = 11;

function captureValue(spec: ParamSpec, value: unknown): ReuseValue | null {
  if (spec.kind === 'slider' || spec.kind === 'angle') {
    if (!Array.isArray(spec.defaultValue)) return typeof value === 'number' && Number.isFinite(value) ? value : null;
    const length = spec.defaultValue.length;
    if (!Array.isArray(value) || length < 1 || length > 9 || value.length !== length
      || Reflect.ownKeys(value).length !== length + 1) return null;
    const result: number[] = [];
    for (let index = 0; index < length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable
        || typeof descriptor.value !== 'number' || !Number.isFinite(descriptor.value)) return null;
      result.push(descriptor.value);
    }
    return result;
  }
  if (spec.kind === 'checkbox') return typeof value === 'boolean' ? value : null;
  if (typeof value !== 'string' || value.length > 64) return null;
  if (spec.kind === 'color') return /^#[\da-f]{6}$/i.test(value) ? value : null;
  return spec.kind === 'choice' && spec.options.some((option) => option.value === value) ? value : null;
}

/** Capture declared stored values exactly; missing, compound and malformed fields never acquire defaults. */
export function captureReuseValues(node: AdjustmentNode): ReuseValues | null {
  if (!supportsSettingsReuse(node.type) || !isRecord(node.params)) return null;
  const result: Record<string, ReuseValue> = Object.create(null) as Record<string, ReuseValue>;
  let entries = 0;
  for (const spec of getOpDefinition(node.type).params) {
    if (Object.hasOwn(result, spec.name)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(node.params, spec.name);
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) return null;
    const value = captureValue(spec, descriptor.value);
    if (value === null) return null;
    entries += Array.isArray(value) ? value.length : 1;
    if (entries > 64) return null;
    result[spec.name] = value;
  }
  return result;
}

export function reuseValueEqual(a: ReuseValue, b: ReuseValue): boolean {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((value, index) => Object.is(value, b[index])) : Object.is(a, b);
}

export function reuseValuesEqual(a: ReuseValues, b: ReuseValues): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && reuseValueEqual(a[key], b[key]));
}

export function reuseSourceCurrent(source: ReuseSource, document: Document, type: AdjustmentNode['type']): boolean {
  const layers = document.layers.filter((layer) => layer.id === source.layerId);
  const layer = layers[0];
  const nodes = layer?.effects.filter((node) => node.id === source.nodeId) ?? [];
  return layers.length === 1 && layer === source.layer.deref() && nodes.length === 1
    && nodes[0] === source.node.deref() && nodes[0]?.type === type;
}

/** Paging bounds retained descriptors; discovery still traverses the complete current document. */
export function reuseSources(document: Document, owner: EffectSettingsReuseOwner, query: string, page: number) {
  const rows: ReuseSource[] = [];
  let total = 0;
  const search = query.slice(0, 128).trim().toLocaleLowerCase();
  const start = Math.max(0, page) * REUSE_PAGE_SIZE;
  for (let layerIndex = 0; layerIndex < document.layers.length; layerIndex += 1) {
    const layer = document.layers[layerIndex];
    if (document.layers.some((entry, otherIndex) => otherIndex !== layerIndex && entry.id === layer.id)) continue;
    for (let index = 0; index < layer.effects.length; index += 1) {
      const node = layer.effects[index];
      if (node.type !== owner.type || (layer.id === owner.layerId && node.id === owner.sourceId)
        || layer.effects.some((entry, otherIndex) => otherIndex !== index && entry.id === node.id) || !captureReuseValues(node)) continue;
      if (search && !layer.name.toLocaleLowerCase().includes(search) && !String(index + 1).includes(search)) continue;
      if (total >= start && rows.length < REUSE_PAGE_SIZE) rows.push({ layerId: layer.id, nodeId: node.id,
        layer: new WeakRef(layer), node: new WeakRef(node), name: boundedReuseName(layer.name), position: index + 1, layerPosition: layerIndex + 1 });
      total += 1;
    }
  }
  return { rows, total };
}

export function boundedReuseName(name: string): string {
  return shortenName(name, 96);
}

export function reuseArrayLabels(type: AdjustmentNode['type'], length: number): readonly string[] | null {
  if (type === 'hue-saturation' && length === HUE_RANGE_LABELS.length) return HUE_RANGE_LABELS;
  if (type === 'selective-color' && length === SELECTIVE_COLOR_RANGES.length) return SELECTIVE_COLOR_RANGES;
  return type === 'color-balance' && length === 3 ? REUSE_REVIEW_COPY.balanceRanges : null;
}

export function reusePatch(request: ReuseRequest): ReuseValues | null {
  const keys = Object.keys(request.original);
  if (request.fields.length > 32 || new Set(request.fields).size !== request.fields.length
    || !request.fields.every((field) => keys.includes(field) && Object.hasOwn(request.values, field))) return null;
  const result = { ...request.original };
  for (const field of request.fields) result[field] = request.values[field];
  return result;
}

export function reuseSourcePage(owner: EffectSettingsReuseOwner, query: string, page: number, enabled: boolean) {
  const document = enabled ? owner.document.deref() : undefined;
  return document ? reuseSources(document, owner, query, page) : { rows: [], total: 0 };
}
