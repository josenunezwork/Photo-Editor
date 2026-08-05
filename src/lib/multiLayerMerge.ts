/**
 * Document-level rules for the multi-layer photographic merges (Exposure Fusion and Focus
 * Stacking): which selected layers are eligible, what the menu item's disabled reason says,
 * where the result lands, and what it is called.
 *
 * Deliberately pure and image-free — the heavy pixel algorithms live in `exposureFusion.ts`
 * / `focusStack.ts` / `imagePyramid.ts`, which are dynamically imported at the call site.
 * This module is small enough to sit on the eager path with the menu that consumes it.
 */

import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

export type MultiLayerMergeKind = 'exposure-fusion' | 'focus-stack';

/**
 * Input bounds. The lower bound is what makes the operation a *merge*; the upper bound is a
 * memory fence — every input is one document-sized RGBA readback plus float pyramids, and
 * there is no mid-flight cancel to escape a merge that was started too large.
 */
export const MULTI_LAYER_MERGE_MIN_INPUTS = 2;
export const MULTI_LAYER_MERGE_MAX_INPUTS = 8;

/**
 * Ceiling on the merge's estimated peak working set.
 *
 * The input-count bound alone does not fence memory: eight readbacks of a 16k document are
 * already gigabytes before a single float pyramid exists. This is the second fence, and it
 * is deliberately generous rather than tight — it exists to refuse the merges that would
 * take the tab down, not to second-guess a large-but-workable one.
 *
 * Calibrated against a measured run (Node 24, three 4000x3000 inputs): the model below
 * predicts 660 MB and the process peaked at 870 MB RSS including the harness itself. At the
 * eight-input cap on the same document the model predicts ~1.1 GB, which is the largest
 * working set this fence still admits.
 */
export const MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES = 1536 * 1024 * 1024;

/**
 * Estimated peak bytes for a merge, per pixel of the document:
 *
 * - `4N` — one RGBA8 readback per input, all resident at once
 * - `4N` — one float32 weight map per input
 * - `16` — three float32 accumulator pyramids (3 x 4 bytes x 4/3 for the pyramid tail)
 * - `11` — the one input pyramid + weight pyramid alive during a single image's pass
 * - `4`  — the RGBA8 output
 */
export function estimateMultiLayerMergeBytes(inputCount: number, width: number, height: number): number {
  return width * height * (8 * inputCount + 31);
}

interface MergeKindDefinition {
  readonly label: string;
  readonly baseLayerName: string;
  readonly historyLabel: string;
  readonly busyLabel: string;
}

const MERGE_KINDS: Record<MultiLayerMergeKind, MergeKindDefinition> = {
  'exposure-fusion': {
    label: 'Merge Selected as HDR (Exposure Fusion)',
    baseLayerName: 'HDR Merge',
    historyLabel: 'Exposure fusion merge',
    busyLabel: 'Exposure fusion',
  },
  'focus-stack': {
    label: 'Focus Stack Selected Layers',
    baseLayerName: 'Focus Stack',
    historyLabel: 'Focus stack merge',
    busyLabel: 'Focus stack',
  },
};

export function multiLayerMergeLabel(kind: MultiLayerMergeKind): string {
  return MERGE_KINDS[kind].label;
}

export interface MultiLayerMergeActionMeta {
  disabled: boolean;
  disabledReason?: string;
  label: string;
}

export interface MultiLayerMergeSummary {
  /** Input layers, bottom-to-top in stack order. */
  layerIds: string[];
  /** Index in `document.layers` where the result is inserted (directly above the topmost input). */
  insertIndex: number;
  layerName: string;
  parentId: string | null;
  historyLabel: string;
  busyLabel: string;
}

/**
 * Eligible inputs, bottom-to-top. A merge reads each layer as it is *rendered*, so a hidden
 * layer would contribute an empty frame — hidden layers are excluded rather than silently
 * fused as transparency. Groups, adjustment layers, and unknown ids drop out too.
 */
export function multiLayerMergeInputs(document: Document | null, layerIds: readonly string[]): Layer[] {
  if (!document) {
    return [];
  }

  const selected = new Set(layerIds);
  return document.layers.filter((layer) => selected.has(layer.id) && layer.type === 'raster' && layer.visible);
}

function uniqueLayerName(document: Document, base: string): string {
  const names = new Set(document.layers.map((layer) => layer.name));

  if (!names.has(base)) {
    return base;
  }

  let index = 2;
  let name = base + ' ' + index.toString();

  while (names.has(name)) {
    index += 1;
    name = base + ' ' + index.toString();
  }

  return name;
}

export function multiLayerMergeActionMeta(
  document: Document | null,
  layerIds: readonly string[],
  kind: MultiLayerMergeKind,
): MultiLayerMergeActionMeta {
  const label = MERGE_KINDS[kind].label;

  if (!document) {
    return { disabled: true, disabledReason: 'Open or create a document before merging layers', label };
  }

  const inputs = multiLayerMergeInputs(document, layerIds);
  const bounds = MULTI_LAYER_MERGE_MIN_INPUTS.toString() + ' to ' + MULTI_LAYER_MERGE_MAX_INPUTS.toString();

  if (inputs.length < MULTI_LAYER_MERGE_MIN_INPUTS) {
    return {
      disabled: true,
      disabledReason: 'Select ' + bounds + ' visible raster layers to merge ('
        + inputs.length.toString() + ' selected)',
      label,
    };
  }

  if (inputs.length > MULTI_LAYER_MERGE_MAX_INPUTS) {
    return {
      disabled: true,
      disabledReason: 'Select ' + bounds + ' visible raster layers to merge ('
        + inputs.length.toString() + ' selected)',
      label,
    };
  }

  return { disabled: false, label };
}

export function multiLayerMergeSummary(
  document: Document | null,
  layerIds: readonly string[],
  kind: MultiLayerMergeKind,
): MultiLayerMergeSummary | null {
  if (!document || multiLayerMergeActionMeta(document, layerIds, kind).disabled) {
    return null;
  }

  const inputs = multiLayerMergeInputs(document, layerIds);
  const topmost = inputs[inputs.length - 1];

  if (!topmost) {
    return null;
  }

  const definition = MERGE_KINDS[kind];

  return {
    layerIds: inputs.map((layer) => layer.id),
    insertIndex: document.layers.findIndex((layer) => layer.id === topmost.id) + 1,
    layerName: uniqueLayerName(document, definition.baseLayerName),
    parentId: topmost.parentId ?? null,
    historyLabel: definition.historyLabel,
    busyLabel: definition.busyLabel,
  };
}
