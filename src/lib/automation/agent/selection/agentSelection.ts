import type { SelectionCombineMode } from '@/model/Selection';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT } from '@/model/SavedSelection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import { parseAgentColorRangeSelectionV1, type AgentColorRangeReferenceV1 } from './agentColorRangeSelectionContract';

/**
 * Strict, non-spatial wire contract for the Agent selection algebra tool.
 *
 * `load-saved-selection` re-applies coverage the *person* already parked with
 * Select ▸ Save Selection. It is addressed by ordinal slot, never by name or
 * id: a name is user-authored text, and no user-authored text may travel
 * provider-ward. The model cannot author a region through it — it can only
 * repeat one the human made and then named in the run goal.
 */
export const AGENT_SELECTION_OPERATIONS_V1 = [
  'select-all', 'clear', 'invert', 'feather', 'grow', 'shrink', 'border', 'load-saved-selection', 'color-range', 'selection-from-geometry',
] as const;

export type AgentSelectionOperationV1 = typeof AGENT_SELECTION_OPERATIONS_V1[number];

/** Saved-selection slots are 1-based ordinals into the document's parking lot. */
export const AGENT_SAVED_SELECTION_MIN_SLOT_V1 = 1;
export const AGENT_SAVED_SELECTION_MAX_SLOT_V1 = MAX_SAVED_SELECTIONS_PER_DOCUMENT;

export const AGENT_SELECTION_COMBINE_MODES_V1 = [
  'replace', 'add', 'subtract', 'intersect',
] as const satisfies readonly SelectionCombineMode[];
export type AgentSelectionCombineModeV1 = typeof AGENT_SELECTION_COMBINE_MODES_V1[number];
/** Closed editor-owned geometry; the provider never names a layer or coordinates. */
export const AGENT_SELECTION_GEOMETRY_SOURCES_V1 = ['layer-bounds', 'text-outline'] as const;
export type AgentSelectionGeometrySourceV1 = typeof AGENT_SELECTION_GEOMETRY_SOURCES_V1[number];

export interface AgentSelectionDocumentBindingV1 {
  readonly documentId: string;
  readonly revision: number;
}

export interface AgentManageSelectionV1 {
  readonly operation: AgentSelectionOperationV1;
  readonly radius?: number;
  /** `load-saved-selection` only. 1-based ordinal, never a name or an id. */
  readonly slot?: number;
  /** `load-saved-selection` only. */
  readonly invert?: boolean;
  /** `load-saved-selection` only. */
  readonly mode?: AgentSelectionCombineModeV1;
  /** `color-range` only: a human-established source, never a provider colour. */
  readonly reference?: AgentColorRangeReferenceV1;
  readonly threshold?: number;
  readonly feather?: number;
  readonly criterion?: SelectCriterion;
  readonly combine?: AgentSelectionCombineModeV1;
  /** `selection-from-geometry` only. */
  readonly source?: AgentSelectionGeometrySourceV1;
}

const own = Object.prototype.hasOwnProperty;
const radiusOperations = new Set<AgentSelectionOperationV1>(['feather', 'grow', 'shrink', 'border']);
const operations = new Set<string>(AGENT_SELECTION_OPERATIONS_V1);
const combineModes = new Set<string>(AGENT_SELECTION_COMBINE_MODES_V1);
const geometrySources = new Set<string>(AGENT_SELECTION_GEOMETRY_SOURCES_V1);
type UnknownRecord = Record<string, unknown>;

function exactRecord(source: unknown, allowed: readonly string[], min: number, max: number): UnknownRecord | null {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null;
  if (Object.getPrototypeOf(source) !== Object.prototype && Object.getPrototypeOf(source) !== null) return null;
  if (Object.getOwnPropertySymbols(source).length !== 0) return null;
  const keys = Object.keys(source);
  if (keys.length < min || keys.length > max || !keys.every((key) => allowed.includes(key))) return null;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor || !own.call(descriptor, 'value') || !descriptor.enumerable) return null;
  }
  return source as UnknownRecord;
}

function data(source: UnknownRecord, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  return descriptor && own.call(descriptor, 'value') && descriptor.enumerable ? descriptor.value : undefined;
}

/** Parses only own enumerable data properties, never getters or inherited input. */
export function parseAgentManageSelectionV1(source: unknown): AgentManageSelectionV1 | null {
  try {
    // Max keys must admit the parser's own canonical color-range output
    // (operation + reference + threshold + feather + criterion + combine = 6):
    // the companion wire carries the canonical form and admission re-parses it.
    const candidate = exactRecord(source, ['operation', 'radius', 'slot', 'invert', 'mode', 'reference', 'threshold', 'feather', 'criterion', 'combine', 'source'], 1, 6);
    if (!candidate) return null;
    const rawOperation = data(candidate, 'operation');
    if (typeof rawOperation !== 'string' || !operations.has(rawOperation)) return null;
    const operation = rawOperation as AgentSelectionOperationV1;
    const rawRadius = data(candidate, 'radius');
    const rawSlot = data(candidate, 'slot');
    const rawInvert = data(candidate, 'invert');
    const rawMode = data(candidate, 'mode');
    const rawSource = data(candidate, 'source');
    if (operation === 'color-range') {
      if (rawRadius !== undefined || rawSlot !== undefined || rawInvert !== undefined || rawMode !== undefined || rawSource !== undefined) return null;
      const parsed = parseAgentColorRangeSelectionV1(Object.assign(Object.create(null), {
        reference: data(candidate, 'reference'), threshold: data(candidate, 'threshold'), feather: data(candidate, 'feather'), criterion: data(candidate, 'criterion'), combine: data(candidate, 'combine'),
      }));
      return parsed ? Object.freeze(Object.assign(Object.create(null), { operation, ...parsed })) : null;
    }
    if (operation === 'selection-from-geometry') {
      if (rawRadius !== undefined || rawSlot !== undefined || rawInvert !== undefined || rawMode !== undefined
        || data(candidate, 'reference') !== undefined || data(candidate, 'threshold') !== undefined || data(candidate, 'feather') !== undefined || data(candidate, 'criterion') !== undefined) return null;
      if (typeof rawSource !== 'string' || !geometrySources.has(rawSource)) return null;
      if (data(candidate, 'combine') !== undefined && (typeof data(candidate, 'combine') !== 'string' || !combineModes.has(data(candidate, 'combine') as string))) return null;
      return Object.freeze(Object.assign(Object.create(null), { operation, source: rawSource as AgentSelectionGeometrySourceV1, ...(data(candidate, 'combine') === undefined ? {} : { combine: data(candidate, 'combine') as AgentSelectionCombineModeV1 }) }));
    }
    if (operation === 'load-saved-selection') {
      // Ordinal only. The slot the model may name is the slot the person named
      // in the goal; nothing about the stored entry is readable from here.
      if (rawRadius !== undefined) return null;
      if (typeof rawSlot !== 'number' || !Number.isSafeInteger(rawSlot)
        || rawSlot < AGENT_SAVED_SELECTION_MIN_SLOT_V1 || rawSlot > AGENT_SAVED_SELECTION_MAX_SLOT_V1) return null;
      if (rawInvert !== undefined && typeof rawInvert !== 'boolean') return null;
      if (rawMode !== undefined && (typeof rawMode !== 'string' || !combineModes.has(rawMode))) return null;
      return Object.freeze(Object.assign(Object.create(null), {
        operation,
        slot: rawSlot,
        ...(rawInvert === undefined ? {} : { invert: rawInvert }),
        ...(rawMode === undefined ? {} : { mode: rawMode as AgentSelectionCombineModeV1 }),
      }));
    }
    if (rawSlot !== undefined || rawInvert !== undefined || rawMode !== undefined || rawSource !== undefined || data(candidate, 'combine') !== undefined || data(candidate, 'reference') !== undefined || data(candidate, 'threshold') !== undefined || data(candidate, 'feather') !== undefined || data(candidate, 'criterion') !== undefined) return null;
    if (radiusOperations.has(operation)) {
      // The browser Selection implementation is deliberately CPU-only today;
      // this keeps even accepted requests within a Photoshop-useful, bounded
      // radius range before execution applies its image-size work budget.
      if (typeof rawRadius !== 'number' || !Number.isSafeInteger(rawRadius) || rawRadius < 1 || rawRadius > 512) return null;
      return Object.freeze(Object.assign(Object.create(null), { operation, radius: rawRadius }));
    }
    if (rawRadius !== undefined) return null;
    return Object.freeze(Object.assign(Object.create(null), { operation }));
  } catch {
    return null;
  }
}
