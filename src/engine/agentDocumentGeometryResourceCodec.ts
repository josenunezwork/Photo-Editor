import { isRecord } from '@/lib/guards';

import {
  exactOwnDataRecord,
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
import type {
  AgentDocumentGeometryResourceBundle,
  AgentDocumentGeometryResourcePlanEntry,
} from './agentDocumentGeometryResources';

/**
 * Private, state-free validation capability. ResourceManager binds a fresh
 * instance after loading this module through its fixed first-use boundary.
 */
export interface AgentDocumentGeometryResourceCodec {
  readonly normalizePlan: (
    input: readonly AgentDocumentGeometryResourcePlanEntry[],
  ) => readonly AgentDocumentGeometryResourcePlanEntry[];
  readonly normalizeBundle: (
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    bundle: AgentDocumentGeometryResourceBundle,
    maxBytes: number,
  ) => AgentDocumentGeometryResourceBundle;
  readonly bundleByteLength: (
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    bundle: AgentDocumentGeometryResourceBundle,
    maxBytes: number,
  ) => number;
  readonly transformBundle: (
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    bundle: AgentDocumentGeometryResourceBundle,
    operation: AgentResourceTransform,
    maxBytes: number,
  ) => AgentDocumentGeometryResourceBundle;
  readonly bundlesEqual: (
    plan: readonly AgentDocumentGeometryResourcePlanEntry[],
    left: AgentDocumentGeometryResourceBundle,
    right: AgentDocumentGeometryResourceBundle,
    maxBytes: number,
  ) => boolean;
  readonly disposeBundle: (bundle: unknown) => void;
}

function validDimension(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function normalizePlan(
  input: readonly AgentDocumentGeometryResourcePlanEntry[],
): readonly AgentDocumentGeometryResourcePlanEntry[] {
  if (!Array.isArray(input)) throw new Error('Agent document geometry resource plan must be an array.');
  const ids = new Set<string>();
  return input.map((inputEntry) => {
    const record = exactOwnDataRecord(inputEntry, ['layerId', 'source', 'mask', 'width', 'height'], 'Agent document geometry resource plan entry');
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

function snapshotBytes(snapshot: RawTextureSnapshot, maxBytes: number): number {
  return checkedRawTextureSnapshotByteLength(snapshot.width, snapshot.height, snapshot.storage, maxBytes);
}

function normalizeBundle(
  planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundle: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  const plan = normalizePlan(planInput);
  const limit = validateRawSnapshotByteLimit(maxBytes);
  const bundleRecord = exactOwnDataRecord(bundle, ['entries', 'byteLength'], 'Agent document geometry resource bundle');
  const inputEntries = bundleRecord.entries;
  const statedByteLength = bundleRecord.byteLength;
  if (!Array.isArray(inputEntries) || !Number.isSafeInteger(statedByteLength) || (statedByteLength as number) < 0 || inputEntries.length !== plan.length) {
    throw new Error('Agent document geometry resource bundle does not match its plan.');
  }
  let byteLength = 0;
  const entries = plan.map((planned, index) => {
    const entryRecord = exactOwnDataRecord(inputEntries[index], ['layerId', 'source', 'mask'], 'Agent document geometry resource bundle entry');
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

function bundleByteLength(
  plan: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundle: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): number {
  return normalizeBundle(plan, bundle, maxBytes).byteLength;
}

function transformBundle(
  planInput: readonly AgentDocumentGeometryResourcePlanEntry[],
  bundleInput: AgentDocumentGeometryResourceBundle,
  operation: AgentResourceTransform,
  maxBytes: number,
): AgentDocumentGeometryResourceBundle {
  const plan = normalizePlan(planInput);
  const bundle = normalizeBundle(plan, bundleInput, maxBytes);
  const rotated = operation === 'rotate-90-clockwise' || operation === 'rotate-90-counterclockwise';
  const transformedPlan = plan.map((entry) => rotated
    ? { ...entry, width: entry.height, height: entry.width }
    : entry);
  const entries = bundle.entries.map((entry) => Object.freeze({
    layerId: entry.layerId,
    source: entry.source ? transformRawTextureSnapshot(entry.source, operation, maxBytes) : null,
    mask: entry.mask ? transformRawTextureSnapshot(entry.mask, operation, maxBytes) : null,
  }));
  return normalizeBundle(transformedPlan, { entries, byteLength: bundle.byteLength }, maxBytes);
}

/**
 * A mask is its red channel; nothing drawn or painted from it reads the others. Its alpha depends on who wrote it last: the new
 * room of a larger canvas has 0 and an upload 255, so comparing it would refuse an Undo of the very same mask.
 */
function maskValuesEqual(left: RawTextureSnapshot, right: RawTextureSnapshot): boolean {
  if (left.storage !== right.storage || left.data.length !== right.data.length) return false;
  for (let index = 0; index < left.data.length; index += 4) if (left.data[index] !== right.data[index]) return false;
  return true;
}

function bundlesEqual(
  plan: readonly AgentDocumentGeometryResourcePlanEntry[],
  leftInput: AgentDocumentGeometryResourceBundle,
  rightInput: AgentDocumentGeometryResourceBundle,
  maxBytes: number,
): boolean {
  try {
    const left = normalizeBundle(plan, leftInput, maxBytes);
    const right = normalizeBundle(plan, rightInput, maxBytes);
    return left.byteLength === right.byteLength && left.entries.every((entry, index) => {
      const other = right.entries[index]!;
      return entry.layerId === other.layerId
        && (entry.source === null ? other.source === null : other.source !== null && rawTextureSnapshotsEqual(entry.source, other.source))
        && (entry.mask === null ? other.mask === null : other.mask !== null && maskValuesEqual(entry.mask, other.mask));
    });
  } catch { return false; }
}

function ownDataValue(input: unknown, key: string): unknown {
  try {
    if (!isRecord(input)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  } catch { return undefined; }
}

function zeroOwnedSnapshotData(snapshot: unknown): void {
  const data = ownDataValue(snapshot, 'data');
  try {
    if (data instanceof Uint8Array || data instanceof Uint16Array || data instanceof Float32Array) data.fill(0);
  } catch { /* A detached or hostile runtime buffer has no safely writable bytes. */ }
}

function disposeBundle(bundle: unknown): void {
  const entries = ownDataValue(bundle, 'entries');
  let entryCount: number;
  try {
    if (!Array.isArray(entries)) return;
    entryCount = entries.length;
  } catch { return; }
  for (let index = 0; index < entryCount; index += 1) {
    let entry: unknown;
    try { entry = entries[index]; } catch { continue; }
    zeroOwnedSnapshotData(ownDataValue(entry, 'source'));
    zeroOwnedSnapshotData(ownDataValue(entry, 'mask'));
  }
}

/** Fixed module factory; each ResourceManager owns the returned capability. */
export function createAgentDocumentGeometryResourceCodec(): AgentDocumentGeometryResourceCodec {
  return Object.freeze({
    normalizePlan,
    normalizeBundle,
    bundleByteLength,
    transformBundle,
    bundlesEqual,
    disposeBundle,
  });
}
