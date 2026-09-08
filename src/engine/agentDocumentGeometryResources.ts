import type { Document } from '@/model/Document';

import {
  normalizeAgentRawTextureSnapshot,
  rawTextureSnapshotsEqual,
  transformRawTextureSnapshot,
  type AgentResourceTransform,
} from './agentResourceSnapshot';
import {
  checkedRawTextureSnapshotByteLength,
  validateRawSnapshotByteLimit,
  type RawTextureSnapshot,
} from './gl/rawTextureSnapshot';

export interface AgentDocumentGeometryResourcePlanEntry {
  readonly layerId: string;
  readonly source: boolean;
  readonly mask: boolean;
  readonly width: number;
  readonly height: number;
}

export interface AgentDocumentGeometryResourceEntrySnapshot {
  readonly layerId: string;
  readonly source: RawTextureSnapshot | null;
  readonly mask: RawTextureSnapshot | null;
}

export interface AgentDocumentGeometryResourceBundle {
  readonly entries: readonly AgentDocumentGeometryResourceEntrySnapshot[];
  readonly byteLength: number;
}

function validDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function exactRecord(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(label + ' must be an object.');
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== keys.length || ownKeys.some((key) => typeof key !== 'string') || keys.some((key) => !ownKeys.includes(key))) {
    throw new Error(label + ' must contain exactly the supported fields.');
  }
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) throw new Error(label + ' fields must be enumerable data properties.');
  }
  return value as Record<string, unknown>;
}

export function normalizeAgentDocumentGeometryResourcePlan(
  input: readonly AgentDocumentGeometryResourcePlanEntry[],
): readonly AgentDocumentGeometryResourcePlanEntry[] {
  if (!Array.isArray(input)) throw new Error('Agent document geometry resource plan must be an array.');
  const ids = new Set<string>();
  return input.map((inputEntry) => {
    const record = exactRecord(inputEntry, ['layerId', 'source', 'mask', 'width', 'height'], 'Agent document geometry resource plan entry');
    const entry = {
      layerId: record.layerId,
      source: record.source,
      mask: record.mask,
      width: record.width,
      height: record.height,
    };
    if (typeof entry.layerId !== 'string' || entry.layerId.length === 0 || ids.has(entry.layerId)) {
      throw new Error('Agent document geometry resource plan ids must be unique non-empty strings.');
    }
    if (typeof entry.source !== 'boolean' || typeof entry.mask !== 'boolean' || (!entry.source && !entry.mask)) {
      throw new Error('Agent document geometry resource plan entries must request a source or mask.');
    }
    if (typeof entry.width !== 'number' || typeof entry.height !== 'number' || !validDimension(entry.width) || !validDimension(entry.height)) {
      throw new Error('Agent document geometry resource plan dimensions must be positive integers.');
    }
    ids.add(entry.layerId);
    return Object.freeze({ layerId: entry.layerId, source: entry.source, mask: entry.mask, width: entry.width, height: entry.height });
  });
}

export function buildAgentDocumentGeometryResourcePlan(
  document: Document,
): readonly AgentDocumentGeometryResourcePlanEntry[] {
  return normalizeAgentDocumentGeometryResourcePlan(document.layers.flatMap((layer) => {
    const source = layer.type === 'raster';
    const mask = layer.hasMask;
    return source || mask ? [{
      layerId: layer.id,
      source,
      mask,
      width: layer.sourceSize.w,
      height: layer.sourceSize.h,
    }] : [];
  }));
}

function snapshotBytes(snapshot: RawTextureSnapshot, maxBytes: number): number {
  return checkedRawTextureSnapshotByteLength(snapshot.width, snapshot.height, snapshot.storage, maxBytes);
}

export function normalizeAgentDocumentGeometryResourceBundle(
  planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundle: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  const plan = normalizeAgentDocumentGeometryResourcePlan(planInput);
  const limit = validateRawSnapshotByteLimit(maxBytes);
  const bundleRecord = exactRecord(bundle, ['entries', 'byteLength'], 'Agent document geometry resource bundle');
  const inputEntries = bundleRecord.entries;
  const statedByteLength = bundleRecord.byteLength;
  if (!Array.isArray(inputEntries) || !Number.isSafeInteger(statedByteLength) || (statedByteLength as number) < 0 || inputEntries.length !== plan.length) {
    throw new Error('Agent document geometry resource bundle does not match its plan.');
  }
  let byteLength = 0;
  const entries = plan.map((planned, index) => {
    const entryRecord = exactRecord(inputEntries[index], ['layerId', 'source', 'mask'], 'Agent document geometry resource bundle entry');
    const entry = { layerId: entryRecord.layerId, source: entryRecord.source, mask: entryRecord.mask };
    if (entry.layerId !== planned.layerId) {
      throw new Error('Agent document geometry resource bundle membership does not match its plan.');
    }
    if ((planned.source && !entry.source) || (!planned.source && entry.source !== null)
      || (planned.mask && !entry.mask) || (!planned.mask && entry.mask !== null)) {
      throw new Error('Agent document geometry resource bundle components do not match their plan.');
    }
    const source = entry.source === null ? null : normalizeAgentRawTextureSnapshot(entry.source as RawTextureSnapshot, 'Agent document geometry source snapshot', limit);
    const mask = entry.mask === null ? null : normalizeAgentRawTextureSnapshot(entry.mask as RawTextureSnapshot, 'Agent document geometry mask snapshot', limit);
    if (source) {
      if (source.role !== 'resource-color' || source.width !== planned.width || source.height !== planned.height) {
        throw new Error('Agent document geometry source snapshot does not match its plan.');
      }
      byteLength += snapshotBytes(source, limit);
    }
    if (mask) {
      if (mask.role !== 'resource-mask' || mask.storage !== 'rgba8' || mask.width !== planned.width || mask.height !== planned.height) {
        throw new Error('Agent document geometry mask snapshot does not match its plan.');
      }
      byteLength += snapshotBytes(mask, limit);
    }
    if (!Number.isSafeInteger(byteLength) || byteLength > limit) throw new Error('Agent document geometry resource bundle exceeds its byte limit.');
    return Object.freeze({ layerId: planned.layerId, source, mask });
  });
  if (statedByteLength !== byteLength) throw new Error('Agent document geometry resource bundle byte accounting is invalid.');
  return Object.freeze({ entries: Object.freeze(entries), byteLength });
}

export function agentDocumentGeometryResourceBundleByteLength(
  plan: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundle: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): number {
  return normalizeAgentDocumentGeometryResourceBundle(plan, bundle, maxBytes).byteLength;
}

export function transformAgentDocumentGeometryResourceBundle(
  planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundleInput: AgentDocumentGeometryResourceBundle,
  operation: AgentResourceTransform,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  const plan = normalizeAgentDocumentGeometryResourcePlan(planInput);
  const bundle = normalizeAgentDocumentGeometryResourceBundle(plan, bundleInput, maxBytes);
  const rotated = operation === 'rotate-90-clockwise' || operation === 'rotate-90-counterclockwise';
  const transformedPlan = plan.map((entry) => rotated
    ? { ...entry, width: entry.height, height: entry.width }
    : entry);
  const entries = bundle.entries.map((entry) => Object.freeze({
    layerId: entry.layerId,
    source: entry.source ? transformRawTextureSnapshot(entry.source, operation, maxBytes) : null,
    mask: entry.mask ? transformRawTextureSnapshot(entry.mask, operation, maxBytes) : null,
  }));
  const transformed = { entries, byteLength: bundle.byteLength };
  return normalizeAgentDocumentGeometryResourceBundle(transformedPlan, transformed, maxBytes);
}

export function agentDocumentGeometryResourceBundlesEqual(
  plan: readonly AgentDocumentGeometryResourcePlanEntry[],
  leftInput: AgentDocumentGeometryResourceBundle,
  rightInput: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): boolean {
  try {
    const left = normalizeAgentDocumentGeometryResourceBundle(plan, leftInput, maxBytes);
    const right = normalizeAgentDocumentGeometryResourceBundle(plan, rightInput, maxBytes);
    return left.byteLength === right.byteLength && left.entries.every((entry, index) => {
      const other = right.entries[index]!;
      return entry.layerId === other.layerId
        && (entry.source === null ? other.source === null : other.source !== null && rawTextureSnapshotsEqual(entry.source, other.source))
        && (entry.mask === null ? other.mask === null : other.mask !== null && rawTextureSnapshotsEqual(entry.mask, other.mask));
    });
  } catch { return false; }
}

export function disposeAgentDocumentGeometryResourceBundle(bundle: AgentDocumentGeometryResourceBundle): void {
  for (const entry of bundle.entries) {
    entry.source?.data.fill(0);
    entry.mask?.data.fill(0);
  }
}
