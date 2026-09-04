import type { ReadbackPixels } from '@/engine/Compositor';
import { createSelectionFromMask, invertSelection, type Selection } from '@/model/Selection';

import {
  agentImageInspectionReadbackIsBounded,
  maskAgentImageInspectionSelectionSample,
} from './agentImageInspectionSample';

/**
 * CR7 Cut 1 — the inverted twin, from one bounded read.
 *
 * The provider schema names an ordinary `selection` scope and has no inverted
 * one, and CR7 adds none: a masked adjustment's honest evidence is "the region
 * changed the way the preview said, and everything outside it did not", which
 * needs both halves and must not cost a second provider call, a second
 * readback, or a new enum anybody could ask for.
 *
 * So both halves come from the **same** already-bounded readback buffer,
 * through the **same** shipped sampling function, differing only in the
 * `Selection` handed to it. The complement is `invertSelection` of the one
 * approved selection — never a hand-rolled `255 - alpha` loop — so the two
 * arms provably share one sampling path, one bounds check, and one grid.
 *
 * Nothing here is persisted, transmitted, or shown: it is byte-ephemeral
 * evidence for one acceptance decision.
 */

export interface AgentSelectionScopeSummaryV1 {
  /** Cells whose selection coverage is above zero at the readback grid. */
  readonly sampleCount: number;
  /** Mean 0..255 luminance over covered cells, alpha-weighted. */
  readonly meanLuma: number;
  /** Mean 0..255 alpha over covered cells. */
  readonly meanAlpha: number;
}

export interface AgentSelectionInspectionPairV1 {
  readonly grid: Readonly<{ width: number; height: number }>;
  readonly selected: AgentSelectionScopeSummaryV1;
  readonly complement: AgentSelectionScopeSummaryV1;
}

/** ITU-R BT.601 luma, the same weighting the shipped inspectors use. */
function luma(red: number, green: number, blue: number): number {
  return 0.299 * red + 0.587 * green + 0.114 * blue;
}

/**
 * Summarises one masked sample.
 *
 * `maskAgentImageInspectionSelectionSample` zeroes RGB outside the selection
 * and carries coverage in alpha, so a cell with zero alpha is a cell this
 * scope does not contain — which is what makes one function serve both arms.
 */
function summarize(sample: ReadbackPixels): AgentSelectionScopeSummaryV1 {
  let count = 0;
  let lumaTotal = 0;
  let alphaTotal = 0;
  for (let offset = 0; offset + 3 < sample.data.length; offset += 4) {
    const alpha = sample.data[offset + 3] ?? 0;
    if (alpha <= 0) continue;
    count += 1;
    alphaTotal += alpha;
    lumaTotal += luma(sample.data[offset] ?? 0, sample.data[offset + 1] ?? 0, sample.data[offset + 2] ?? 0);
  }
  const mean = (total: number): number => (count === 0 ? 0 : Math.round((total / count) * 100) / 100);
  return Object.freeze({ sampleCount: count, meanLuma: mean(lumaTotal), meanAlpha: mean(alphaTotal) });
}

/**
 * Builds the reviewed selection object from the approved alpha8.
 *
 * Exported because the complement arm must be built from the *same* value, and
 * because a caller that built its own would be free to build a different one.
 */
export function reviewedSelectionFromAlpha8V1(
  width: number,
  height: number,
  alpha8: Uint8Array,
): Selection | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  if (!(alpha8 instanceof Uint8Array) || alpha8.length !== width * height) return null;
  const data = new Float32Array(alpha8.length);
  for (let index = 0; index < alpha8.length; index += 1) data[index] = alpha8[index]! / 255;
  return createSelectionFromMask(width, height, data, 0);
}

export interface AgentSelectionInspectionPairInputV1 {
  /** The one already-bounded readback the canvas produced. */
  readonly pixels: ReadbackPixels;
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** The exact region the person approved, at its own grid. */
  readonly selectionWidth: number;
  readonly selectionHeight: number;
  readonly approvedAlpha8: Uint8Array;
}

/**
 * Derives the selected and complement summaries, or refuses.
 *
 * Refuses rather than degrading when the readback is not bounded: an unbounded
 * buffer is the one thing this module must never quietly accept, because the
 * whole point of routing through the shipped sampler is that the 65,536-pixel
 * ceiling is checked once, in the place that owns it.
 */
export function computeAgentSelectionInspectionPairV1(
  input: AgentSelectionInspectionPairInputV1,
): AgentSelectionInspectionPairV1 | null {
  const pixels = input.pixels;
  if (!pixels || !agentImageInspectionReadbackIsBounded(pixels)) return null;
  const selection = reviewedSelectionFromAlpha8V1(input.selectionWidth, input.selectionHeight, input.approvedAlpha8);
  if (!selection) return null;
  const complement = invertSelection(selection, selection.width, selection.height);

  const selectedSample = maskAgentImageInspectionSelectionSample(pixels, input.documentWidth, input.documentHeight, selection);
  const complementSample = maskAgentImageInspectionSelectionSample(pixels, input.documentWidth, input.documentHeight, complement);
  if (!selectedSample || !complementSample) return null;

  return Object.freeze({
    grid: Object.freeze({ width: pixels.width, height: pixels.height }),
    selected: summarize(selectedSample),
    complement: summarize(complementSample),
  });
}

/**
 * The acceptance question, as a predicate.
 *
 * "Did the reviewed region change, and did everything outside it stay put?"
 * Both halves are required: a preview that moved nothing is not the adjustment
 * the person approved, and a preview that moved the outside is not masked.
 * `toleranceLuma` is the caller's existing adjustment-verdict tolerance, not a
 * new constant this module invents.
 */
export function agentSelectionInspectionPairAgreesV1(
  before: AgentSelectionInspectionPairV1,
  after: AgentSelectionInspectionPairV1,
  toleranceLuma: number,
): boolean {
  if (before.grid.width !== after.grid.width || before.grid.height !== after.grid.height) return false;
  if (before.selected.sampleCount !== after.selected.sampleCount) return false;
  if (before.complement.sampleCount !== after.complement.sampleCount) return false;
  const selectedMoved = Math.abs(after.selected.meanLuma - before.selected.meanLuma) > toleranceLuma;
  const complementHeld = Math.abs(after.complement.meanLuma - before.complement.meanLuma) <= toleranceLuma;
  return selectedMoved && complementHeld;
}
