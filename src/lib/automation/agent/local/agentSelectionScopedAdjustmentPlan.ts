import { documentSelectionToSource, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';
import type { AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

/**
 * CR7 Cut 1 (`.codex/cr7-circle-it.md` § 3.2) — the inert plan a reviewed-region
 * adjustment compiles to.
 *
 * This module builds and recognises one typed shape and nothing else. It
 * imports no executor, mints no capability, and touches no store: a plan is a
 * *routing* artifact that lets the policy tell this exact composite apart from
 * arbitrary spatial text while a preview is being prepared. It is not proof
 * that anybody approved anything, and § 3.2's `runSource` fence exists
 * precisely so that the marker below can never be the whole gate.
 *
 * The serializable half carries correlation facts and a digest — never
 * selection bytes, never Document identity, never authority. Everything that
 * could execute lives behind the one-use capability in
 * `agentReviewedRegionAdjustmentCapability.ts`.
 */

/**
 * The keyless seat, spelled out rather than imported.
 *
 * `AGENT_LOCAL_PLANNER_SOURCE` lives in `agentLocalPlanner.ts`, and this module
 * is reached from `agentExecutionPolicy.ts` — importing the planner's value
 * here would give the policy graph an edge onto the whole planner for one
 * string. The `satisfies` clause is the compile lock instead: a rename of the
 * run-source union breaks the build here.
 */
const LOCAL_PLANNER_SOURCE = 'local-planner' as const satisfies AgentRunSourceV1;

/** Where the reviewed region came from. Presentation and provenance only. */
export const REVIEWED_REGION_SOURCES_V1 = [
  'current-selection',
  'lasso',
  'wand',
  'local-subject',
  'local-background',
  'local-skin-estimate',
  'local-sky-estimate',
  'circle-raw',
] as const;

export type ReviewedRegionSourceV1 = typeof REVIEWED_REGION_SOURCES_V1[number];

export const SELECTION_SCOPED_ADJUSTMENT_STEPS_V1 = [
  'duplicate-active-raster',
  'add-mask-from-reviewed-selection',
  'add-adjustment-to-duplicate',
] as const;

export type SelectionScopedAdjustmentStepV1 = typeof SELECTION_SCOPED_ADJUSTMENT_STEPS_V1[number];

export interface SelectionScopedAdjustmentPlanV1 {
  readonly schema: 'gimpshop.selection-scoped-adjustment-plan.v1';
  readonly source: typeof LOCAL_PLANNER_SOURCE;
  readonly documentId: string;
  readonly basedOnRevision: number;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selection: {
    readonly width: number;
    readonly height: number;
    readonly digest: string;
    readonly coverageBps: number;
    readonly provenance: ReviewedRegionSourceV1;
  };
  readonly adjustment: AgentAddAdjustmentV1;
  readonly presetId?: string;
  readonly steps: readonly [
    'duplicate-active-raster',
    'add-mask-from-reviewed-selection',
    'add-adjustment-to-duplicate',
  ];
  readonly historyCost: 3;
}

export const SELECTION_SCOPED_ADJUSTMENT_PLAN_SCHEMA_V1 = 'gimpshop.selection-scoped-adjustment-plan.v1';

/** Three native commands, counted with no discount. */
export const SELECTION_SCOPED_ADJUSTMENT_HISTORY_COST_V1 = 3;

/**
 * The routing marker.
 *
 * Module-private, non-enumerable, and keyed by object identity: a plan cannot
 * be reconstructed from JSON, cannot arrive from a provider, and cannot be
 * forged by a caller that merely knows the shape. It says "this object came
 * out of the keyless parser in this process", which is a fact about
 * provenance, never a permission.
 */
const mintedPlans = new WeakSet<SelectionScopedAdjustmentPlanV1>();

export interface BuildSelectionScopedAdjustmentPlanInputV1 {
  readonly documentId: string;
  readonly basedOnRevision: number;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selection: {
    readonly width: number;
    readonly height: number;
    readonly digest: string;
    readonly coverageBps: number;
    readonly provenance: ReviewedRegionSourceV1;
  };
  readonly adjustment: AgentAddAdjustmentV1;
  readonly presetId?: string;
}

const SOURCES = new Set<string>(REVIEWED_REGION_SOURCES_V1);

function safeInteger(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/**
 * Builds one inert plan and marks it, or refuses.
 *
 * Coverage is required to be non-zero *and* non-full: a plan over the whole
 * layer is not a reviewed region, it is an ordinary adjustment that already
 * has a path, and a plan over nothing has no region at all. Both refuse here
 * rather than surviving to a preview nobody could read.
 */
export function buildSelectionScopedAdjustmentPlanV1(
  input: BuildSelectionScopedAdjustmentPlanInputV1,
): SelectionScopedAdjustmentPlanV1 | null {
  try {
    if (typeof input.documentId !== 'string' || input.documentId.length === 0) return null;
    if (!safeInteger(input.basedOnRevision, 0, Number.MAX_SAFE_INTEGER)) return null;
    if (!safeInteger(input.canvasGeneration, 0, Number.MAX_SAFE_INTEGER)) return null;
    if (typeof input.activeLayerHandle !== 'string' || input.activeLayerHandle.length === 0) return null;
    const selection = input.selection;
    if (!selection) return null;
    if (!safeInteger(selection.width, 1, 1_000_000) || !safeInteger(selection.height, 1, 1_000_000)) return null;
    if (typeof selection.digest !== 'string' || selection.digest.length === 0) return null;
    // Non-zero and non-full: neither end of the range is a reviewed region.
    if (!safeInteger(selection.coverageBps, 1, 9_999)) return null;
    if (!SOURCES.has(selection.provenance)) return null;
    const adjustment = input.adjustment;
    if (!adjustment || adjustment.action !== 'add') return null;
    // Cut 1's envelope is the active raster only. A document-target adjustment
    // has nothing to mask, and a group target has unproven composite semantics.
    if (adjustment.target !== 'layer') return null;
    if (input.presetId !== undefined && (typeof input.presetId !== 'string' || input.presetId.length === 0)) return null;

    const plan: SelectionScopedAdjustmentPlanV1 = Object.freeze({
      schema: SELECTION_SCOPED_ADJUSTMENT_PLAN_SCHEMA_V1,
      source: LOCAL_PLANNER_SOURCE,
      documentId: input.documentId,
      basedOnRevision: input.basedOnRevision,
      canvasGeneration: input.canvasGeneration,
      activeLayerHandle: input.activeLayerHandle,
      selection: Object.freeze({
        width: selection.width,
        height: selection.height,
        digest: selection.digest,
        coverageBps: selection.coverageBps,
        provenance: selection.provenance,
      }),
      adjustment,
      ...(input.presetId === undefined ? {} : { presetId: input.presetId }),
      steps: SELECTION_SCOPED_ADJUSTMENT_STEPS_V1,
      historyCost: SELECTION_SCOPED_ADJUSTMENT_HISTORY_COST_V1,
    });
    mintedPlans.add(plan);
    return plan;
  } catch {
    return null;
  }
}

/**
 * True only for a plan object this module minted in this process.
 *
 * A structurally identical literal is false, and so is a `JSON.parse` round
 * trip of a real plan — which is the property that stops a provider payload,
 * a persisted record, or a `structuredClone` from ever reaching the
 * conditioned policy branch.
 */
export function isMintedSelectionScopedAdjustmentPlanV1(
  value: unknown,
): value is SelectionScopedAdjustmentPlanV1 {
  return typeof value === 'object' && value !== null && mintedPlans.has(value as SelectionScopedAdjustmentPlanV1);
}

/**
 * Exact parameter equality for an approved adjustment.
 *
 * Compared field by field rather than by JSON, so an extra own property, a
 * different key order, or a `-0` cannot pass as the approved value. Shared by
 * the policy fence (does this plan admit this call?) and the capability
 * (is this still the value that was approved?), because a second copy of this
 * comparison is a second place for the two answers to drift apart.
 */
export function selectionScopedAdjustmentValuesMatchV1(
  approved: AgentAddAdjustmentV1,
  candidate: AgentAddAdjustmentV1,
): boolean {
  if (!approved || !candidate) return false;
  if (approved.action !== candidate.action || approved.op !== candidate.op) return false;
  if (approved.target !== candidate.target || approved.layer !== candidate.layer) return false;
  if (approved.opacityBps !== candidate.opacityBps) return false;
  const approvedKeys = Object.keys(approved.params).sort();
  const candidateKeys = Object.keys(candidate.params).sort();
  if (approvedKeys.length !== candidateKeys.length) return false;
  for (let index = 0; index < approvedKeys.length; index += 1) {
    const key = approvedKeys[index]!;
    if (key !== candidateKeys[index]) return false;
    if (!Object.is(approved.params[key], candidate.params[key])) return false;
  }
  return true;
}

/**
 * True when a minted plan admits this exact call.
 *
 * A plan compiled for one operation must never unblock another: this is the
 * difference between "the person approved an exposure change inside their
 * selection" and "a plan exists, so anything goes".
 */
export function selectionScopedAdjustmentPlanAdmitsCallV1(
  plan: SelectionScopedAdjustmentPlanV1,
  adjustment: AgentAddAdjustmentV1,
): boolean {
  return selectionScopedAdjustmentValuesMatchV1(plan.adjustment, adjustment);
}

/**
 * The digest's wire text. The synchronous and the yielding digest both format
 * through here, so the two can never disagree on a byte of it.
 */
function alpha8DigestText(
  width: number,
  height: number,
  length: number,
  first: number,
  second: number,
): string {
  return `a8:${width}x${height}:${length}:${first >>> 0}:${second >>> 0}`;
}

/**
 * A deterministic, synchronous digest over the exact alpha8 the reviewed
 * selection quantizes to.
 *
 * Synchronous on purpose: it is compared inside `executeExactAgentDocumentCommand`'s
 * pure `build` callback and inside the mask stage's resource hook, neither of
 * which may await. Two independent 32-bit rolling hashes plus the length keep
 * it fixed-size; this is a same-process equality witness for bytes that never
 * leave the device, not a cryptographic commitment, and it is never persisted,
 * transmitted, or shown.
 */
export function reviewedSelectionAlpha8DigestV1(
  width: number,
  height: number,
  alpha8: Uint8Array,
): string | null {
  if (!safeInteger(width, 1, 1_000_000) || !safeInteger(height, 1, 1_000_000)) return null;
  if (!(alpha8 instanceof Uint8Array) || alpha8.length !== width * height) return null;
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < alpha8.length; index += 1) {
    const byte = alpha8[index]!;
    first = Math.imul(first ^ byte, 0x01000193);
    second = Math.imul(second ^ byte, 0x85ebca6b);
  }
  return alpha8DigestText(width, height, alpha8.length, first, second);
}

export async function reviewedSelectionAlpha8DigestAsyncV1(
  width: number,
  height: number,
  alpha8: Uint8Array,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!safeInteger(width, 1, 1_000_000) || !safeInteger(height, 1, 1_000_000)) return null;
  if (!(alpha8 instanceof Uint8Array) || alpha8.length !== width * height) return null;
  let first = 0x811c9dc5, second = 0x9e3779b9, sliceStart = performance.now();
  for (let index = 0; index < alpha8.length; index += 1) {
    const byte = alpha8[index]!;
    first = Math.imul(first ^ byte, 0x01000193);
    second = Math.imul(second ^ byte, 0x85ebca6b);
    if ((index & 0x1fffff) === 0x1fffff && performance.now() - sliceStart >= 8) {
      if (signal?.aborted) return null;
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (signal?.aborted) return null;
      sliceStart = performance.now();
    }
  }
  return alpha8DigestText(width, height, alpha8.length, first, second);
}

/** Basis points of the grid whose alpha8 is above zero. */
export function reviewedSelectionCoverageBpsV1(alpha8: Uint8Array): number {
  if (!(alpha8 instanceof Uint8Array) || alpha8.length === 0) return 0;
  let covered = 0;
  for (let index = 0; index < alpha8.length; index += 1) if (alpha8[index]! > 0) covered += 1;
  return Math.round((covered / alpha8.length) * 10_000);
}

/**
 * The reviewed region, captured once, on the grid the mask will actually use.
 *
 * Every later fence compares against these exact bytes, so there is exactly
 * one capture and one quantization in the whole composite: the document
 * selection is resampled onto the target layer's source grid by the same
 * `documentSelectionToSource` the shipped Add-mask-from-selection path uses,
 * then quantized to alpha8 once. Quantizing here rather than at upload time is
 * what makes the readback digest a real proof — the GPU stores 8 bits, so a
 * float the caller kept would never equal what comes back.
 *
 * Returns `null` for anything that is not a reviewed region: no selection, an
 * empty grid, or coverage at either end of the range (nothing selected, or the
 * whole layer, which is an ordinary adjustment that already has a path).
 */
export interface ReviewedSelectionCaptureV1 {
  readonly width: number;
  readonly height: number;
  readonly alpha8: Uint8Array;
  readonly digest: string;
  readonly coverageBps: number;
}

export function captureReviewedSelectionAlpha8V1(
  selection: Selection | null | undefined,
  layer: RasterLayerGeometry,
): ReviewedSelectionCaptureV1 | null {
  if (!selection || !selection.bounds) return null;
  let source: Selection;
  try {
    source = documentSelectionToSource(selection, layer);
  } catch {
    return null;
  }
  const width = source.width;
  const height = source.height;
  if (!safeInteger(width, 1, 1_000_000) || !safeInteger(height, 1, 1_000_000)) return null;
  if (source.data.length !== width * height) return null;
  const alpha8 = new Uint8Array(source.data.length);
  for (let index = 0; index < source.data.length; index += 1) {
    const value = source.data[index]!;
    alpha8[index] = value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);
  }
  const digest = reviewedSelectionAlpha8DigestV1(width, height, alpha8);
  if (digest === null) return null;
  const coverageBps = reviewedSelectionCoverageBpsV1(alpha8);
  // Non-zero and non-full, the same envelope `buildSelectionScopedAdjustmentPlanV1`
  // enforces — checked here too so a caller never builds a preview it could
  // not then compile.
  if (coverageBps < 1 || coverageBps > 9_999) return null;
  return Object.freeze({ width, height, alpha8, digest, coverageBps });
}
