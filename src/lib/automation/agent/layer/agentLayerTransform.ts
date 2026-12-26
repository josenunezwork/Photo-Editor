import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import {
  alignedLayerOffset,
  centeredLayerOffset,
  filledLayerRect,
  fittedLayerRect,
  layerAlignTargetBounds,
  anchoredLayerOffset,
  type LayerAlignKind,
  type LayerAlignTarget,
  type LayerAnchor,
} from '@/lib/layer/layerAlign';
import { layerMovedToOffset } from '@/lib/layer/layerQuad';

import {
  resolveAgentLayerHandleV1,
  type AgentLayerBindingV1,
  type AgentLayerHandleResolutionV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import { AGENT_DOCUMENT_GRAPH_MAX_EDGE, AGENT_DOCUMENT_GRAPH_MAX_OFFSET, AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES } from '@/lib/automation/agent/agentDocumentGraphLimits';

const OWN = Object.prototype.hasOwnProperty;
const HANDLE = /^layer-[1-9][0-9]{0,3}$/;
const MAX_POSITION = 1_000_000;
const MAX_ROTATION_MILLI_DEGREES = 360_000_000;

export const AGENT_LAYER_TRANSFORM_OPERATIONS_V1 = [
  'set-position', 'rotate', 'center', 'align', 'anchor', 'fit', 'fill',
] as const;
export type AgentLayerTransformOperationIdV1 = typeof AGENT_LAYER_TRANSFORM_OPERATIONS_V1[number];

/** Center remains the existing dedicated operation; anchors complete its eight non-center siblings. */
export const AGENT_LAYER_TRANSFORM_ANCHORS_V1 = [
  'top-left', 'top-center', 'top-right', 'center-left', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right',
] as const satisfies readonly Exclude<LayerAnchor, 'center'>[];
export type AgentLayerTransformAnchorV1 = typeof AGENT_LAYER_TRANSFORM_ANCHORS_V1[number];

export type AgentLayerTransformV1 =
  | Readonly<{ layer: string; operation: 'set-position'; x: number; y: number }>
  | Readonly<{ layer: string; operation: 'rotate'; milliDegrees: number }>
  | Readonly<{ layer: string; operation: 'center'; target: LayerAlignTarget }>
  | Readonly<{ layer: string; operation: 'align'; edge: LayerAlignKind; target: LayerAlignTarget }>
  | Readonly<{ layer: string; operation: 'anchor'; anchor: AgentLayerTransformAnchorV1; target: LayerAlignTarget }>
  | Readonly<{ layer: string; operation: 'fit' | 'fill'; target: LayerAlignTarget }>;

/** Local-only resolved action. A provider must never receive layerId. */
export interface AgentLayerTransformMutationPlanV1 {
  readonly layerId: string;
  readonly operation: AgentLayerTransformOperationIdV1;
  readonly transform: AgentLayerTransformV1;
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

/** Read an own data property only: DTO validation never invokes provider getters. */
function ownValue(value: unknown, key: string): unknown {
  const record = plainRecord(value);
  if (!record || !OWN.call(record, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && OWN.call(descriptor, 'value') ? descriptor.value : undefined;
}

function exactKeys(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  const record = plainRecord(value);
  if (!record || Object.getOwnPropertySymbols(record).length !== 0) return null;
  const actual = Object.keys(record);
  if (actual.length !== keys.length || !actual.every((key) => keys.includes(key))) return null;
  for (const key of actual) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (!descriptor || !descriptor.enumerable || !OWN.call(descriptor, 'value')) return null;
  }
  return record;
}

function safeInteger(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

function target(value: unknown): LayerAlignTarget | null {
  return value === 'canvas' || value === 'selection' ? value : null;
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

/** Strict DTO for the closed, non-destructive active-raster geometry surface. */
export function parseAgentLayerTransformV1(value: unknown): AgentLayerTransformV1 | null {
  try {
    const operation = ownValue(value, 'operation');
    const layer = ownValue(value, 'layer');
    if (typeof layer !== 'string' || !HANDLE.test(layer) || typeof operation !== 'string') return null;
    if (operation === 'set-position') {
      const parsed = exactKeys(value, ['layer', 'operation', 'x', 'y']);
      const x = safeInteger(ownValue(parsed, 'x'), -MAX_POSITION, MAX_POSITION);
      const y = safeInteger(ownValue(parsed, 'y'), -MAX_POSITION, MAX_POSITION);
      return parsed && x !== null && y !== null ? freeze({ layer, operation, x, y }) : null;
    }
    if (operation === 'rotate') {
      const parsed = exactKeys(value, ['layer', 'operation', 'milliDegrees']);
      const milliDegrees = safeInteger(ownValue(parsed, 'milliDegrees'), -MAX_ROTATION_MILLI_DEGREES, MAX_ROTATION_MILLI_DEGREES);
      return parsed && milliDegrees !== null ? freeze({ layer, operation, milliDegrees }) : null;
    }
    if (operation === 'center' || operation === 'fit' || operation === 'fill') {
      const parsed = exactKeys(value, ['layer', 'operation', 'target']);
      const parsedTarget = target(ownValue(parsed, 'target'));
      return parsed && parsedTarget ? freeze({ layer, operation, target: parsedTarget }) : null;
    }
    if (operation === 'align') {
      const parsed = exactKeys(value, ['layer', 'operation', 'edge', 'target']);
      const edge = ownValue(parsed, 'edge');
      const parsedTarget = target(ownValue(parsed, 'target'));
      const validEdge = edge === 'left' || edge === 'horizontal-center' || edge === 'right' || edge === 'top' || edge === 'vertical-center' || edge === 'bottom';
      return parsed && validEdge && parsedTarget ? freeze({ layer, operation, edge: edge as LayerAlignKind, target: parsedTarget }) : null;
    }
    if (operation === 'anchor') {
      const parsed = exactKeys(value, ['layer', 'operation', 'anchor', 'target']);
      const anchor = ownValue(parsed, 'anchor');
      const parsedTarget = target(ownValue(parsed, 'target'));
      return parsed && AGENT_LAYER_TRANSFORM_ANCHORS_V1.includes(anchor as AgentLayerTransformAnchorV1) && parsedTarget
        ? freeze({ layer, operation, anchor: anchor as AgentLayerTransformAnchorV1, target: parsedTarget })
        : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The quad refusal rule (ADR 0012), stated once so the planner and the applier
 * cannot drift: `set-position` is admitted on a quad layer, every other operation
 * in the closed six is refused. A layer without a quad is unaffected.
 */
export function agentLayerTransformAllowedOnQuadV1(
  layer: Pick<Layer, 'quad'>,
  operation: AgentLayerTransformOperationIdV1,
): boolean {
  return !layer.quad || operation === 'set-position';
}

function transformableActiveRaster(document: Document, layerId: string): Layer | null {
  const layer = findLayerById(document.layers, layerId) ?? null;
  if (!layer || document.activeLayerId !== layerId || layer.type !== 'raster' || layer.text || layer.locked) return null;
  if (!Number.isFinite(layer.offset.x) || !Number.isFinite(layer.offset.y) || !Number.isFinite(layer.rotation)
    || !Number.isFinite(layer.size.w) || !Number.isFinite(layer.size.h) || layer.size.w <= 0 || layer.size.h <= 0) return null;
  return layer;
}

/** Do not commit a result that the next provider turn could not observe. */
function graphRepresentableTransform(document: Document, layer: Layer): boolean {
  return Number.isFinite(document.width) && Number.isFinite(document.height)
    && document.width >= 1 && document.width <= AGENT_DOCUMENT_GRAPH_MAX_EDGE
    && document.height >= 1 && document.height <= AGENT_DOCUMENT_GRAPH_MAX_EDGE
    && Number.isFinite(layer.offset.x) && Number.isFinite(layer.offset.y)
    && layer.offset.x >= -AGENT_DOCUMENT_GRAPH_MAX_OFFSET && layer.offset.x <= AGENT_DOCUMENT_GRAPH_MAX_OFFSET
    && layer.offset.y >= -AGENT_DOCUMENT_GRAPH_MAX_OFFSET && layer.offset.y <= AGENT_DOCUMENT_GRAPH_MAX_OFFSET
    && Number.isFinite(layer.size.w) && Number.isFinite(layer.size.h)
    && layer.size.w > 0 && layer.size.w <= AGENT_DOCUMENT_GRAPH_MAX_EDGE
    && layer.size.h > 0 && layer.size.h <= AGENT_DOCUMENT_GRAPH_MAX_EDGE
    && Number.isFinite(layer.rotation)
    && layer.rotation >= -AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES * Math.PI / 180
    && layer.rotation <= AGENT_DOCUMENT_GRAPH_MAX_ROTATION_DEGREES * Math.PI / 180;
}

/**
 * Validates a DTO and resolves it to exactly the currently active opaque handle.
 * This is pure and deliberately carries only requested arguments; no goal text or
 * provider-controlled proof crosses into the history mutation.
 */
export function buildAgentLayerTransformMutationPlanV1(
  document: Document | null | undefined,
  binding: AgentLayerBindingV1 | unknown,
  input: unknown,
): AgentLayerTransformMutationPlanV1 | AgentLayerHandleResolutionV1 | null {
  const transform = parseAgentLayerTransformV1(input);
  if (!document || !transform) return transform ? freeze({ ok: false as const, reason: 'document-missing' as const }) : null;
  const bindingHandle = ownValue(binding, 'handle');
  if (bindingHandle !== transform.layer) return freeze({ ok: false as const, reason: 'handle-invalid' as const });
  const resolution = resolveAgentLayerHandleV1(document, binding);
  if (!resolution.ok) return resolution;
  const layer = transformableActiveRaster(document, resolution.layerId);
  if (!layer) return freeze({ ok: false as const, reason: 'handle-invalid' as const });
  // ADR 0012: the agent geometry surface is not extended to perspective. On a
  // layer that already carries a quad, only set-position stays honest (translation
  // commutes with the homography); rotate/center/align/fit/fill would either be
  // ignored or would silently destroy a transform the operator built by hand, so
  // they refuse through the closed vocabulary rather than growing a new reason code.
  if (!agentLayerTransformAllowedOnQuadV1(layer, transform.operation)) return freeze({ ok: false as const, reason: 'handle-invalid' as const });
  if ('target' in transform && transform.target === 'selection' && !document.selection?.bounds) return freeze({ ok: false as const, reason: 'handle-invalid' as const });
  return freeze({ layerId: resolution.layerId, operation: transform.operation, transform });
}

export function agentLayerTransformAfterDocumentV1(before: Document, plan: AgentLayerTransformMutationPlanV1): Document | null {
  const layer = transformableActiveRaster(before, plan.layerId);
  if (!layer) return null;
  // Re-checked at apply time: the document may have gained a quad since planning.
  if (!agentLayerTransformAllowedOnQuadV1(layer, plan.operation)) return null;
  const transform = plan.transform;
  const bounds = transform.operation === 'set-position' || transform.operation === 'rotate'
    ? null
    : layerAlignTargetBounds(before, transform.target);
  if ((transform.operation !== 'set-position' && transform.operation !== 'rotate') && !bounds) return null;
  let next: Layer;
  if (transform.operation === 'set-position') {
    // The quad rides along, so the observed position changes exactly as requested.
    next = layerMovedToOffset(layer, { x: transform.x, y: transform.y });
  } else if (transform.operation === 'rotate') {
    next = { ...layer, rotation: transform.milliDegrees * Math.PI / 180_000 };
  } else if (transform.operation === 'center') {
    next = { ...layer, offset: centeredLayerOffset(layer, bounds!) };
  } else if (transform.operation === 'align') {
    next = { ...layer, offset: alignedLayerOffset(layer, bounds!, transform.edge) };
  } else if (transform.operation === 'anchor') {
    next = { ...layer, offset: anchoredLayerOffset(layer, bounds!, transform.anchor) };
  } else {
    const rect = transform.operation === 'fit' ? fittedLayerRect(layer, bounds!) : filledLayerRect(layer, bounds!);
    if (!rect) return null;
    next = { ...layer, offset: rect.offset, size: rect.size };
  }
  if (!graphRepresentableTransform(before, next)) return null;
  if (next.offset.x === layer.offset.x && next.offset.y === layer.offset.y && next.rotation === layer.rotation
    && next.size.w === layer.size.w && next.size.h === layer.size.h) return before;
  // Do not call updateLayer: commitDocumentChange is the sole revision bump.
  return { ...before, layers: before.layers.map((candidate) => candidate.id === layer.id ? next : candidate) };
}

export function agentLayerTransformHistoryLabelV1(input: AgentLayerTransformV1): string {
  if (input.operation === 'set-position') return 'Move Layer';
  if (input.operation === 'rotate') return 'Rotate Layer';
  if (input.operation === 'center') return input.target === 'canvas' ? 'Center Layer in Canvas' : 'Center Layer in Selection';
  if (input.operation === 'align') return input.target === 'canvas' ? 'Align Layer' : 'Align Layer to Selection';
  if (input.operation === 'anchor') return input.target === 'canvas' ? 'Snap Layer to Canvas' : 'Snap Layer to Selection';
  return input.operation === 'fit'
    ? input.target === 'canvas' ? 'Fit Layer to Canvas' : 'Fit Layer to Selection'
    : input.target === 'canvas' ? 'Fill Layer to Canvas' : 'Fill Layer to Selection';
}
