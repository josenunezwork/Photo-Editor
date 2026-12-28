import type { OpPresetNode } from '@/engine/ops/presets';
import { hasOp, opDisplayLabel } from '@/engine/ops/registry';
import { countNoun } from '@/lib/shell/copyFormat';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';

import { defaultsForOp, lookNodesEqual, lookPresetNodesEquivalent, normalizeLookPresetNode } from './lookNodeCompare';
import { captureLayerLook, type CapturedLayerLook } from './lookOnLayer';

const NUMBER_TOLERANCE = 1e-4;
const MAX_NAMED_TRAITS = 3;

export interface LookUpdateOption {
  /** True when updating the saved look from this photo would save a real change. */
  readonly enabled: boolean;
  /** Plain one-line summary of what will change, or why updating is unavailable. */
  readonly line: string;
}

/** Portable whole-photo adjustments seen on this layer; masked or selection-scoped adjustments are never widened silently. */
export function captureLookUpdateNodes(document: Document, layerId: string): OpPresetNode[] {
  return captureLayerLook(document, layerId).wholePortable.map((row) => row.node!);
}

const PLAIN_OP_TRAIT: Partial<Record<AdjustmentOpType, string>> = {
  'black-white': 'black & white',
  'color-balance': 'color balance',
  'film-grain': 'grain',
  'gradient-map': 'gradient map',
  'hue-saturation': 'color',
  'selective-color': 'selective color',
  'split-toning': 'split toning',
  clarity: 'clarity',
  curves: 'curves',
  exposure: 'exposure',
  glow: 'glow',
  levels: 'levels',
  sharpen: 'sharpness',
  vignette: 'vignette',
};

function numericParam(params: Record<string, unknown>, key: string): number {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function traitLabel(next: OpPresetNode, previous: OpPresetNode | null): string {
  const nextNorm = normalizeLookPresetNode(next);
  const prevParams = previous ? normalizeLookPresetNode(previous).params : defaultsForOp(next.type);
  if (next.type === 'color-temperature') {
    const tempChanged = Math.abs(numericParam(nextNorm.params, 'temperature') - numericParam(prevParams, 'temperature')) > NUMBER_TOLERANCE;
    const tintChanged = Math.abs(numericParam(nextNorm.params, 'tint') - numericParam(prevParams, 'tint')) > NUMBER_TOLERANCE;
    return !tempChanged && tintChanged ? 'tint' : 'warmth';
  }
  if (next.type === 'brightness-contrast') {
    const brightnessChanged = Math.abs(numericParam(nextNorm.params, 'brightness') - numericParam(prevParams, 'brightness')) > NUMBER_TOLERANCE;
    const contrastChanged = Math.abs(numericParam(nextNorm.params, 'contrast') - numericParam(prevParams, 'contrast')) > NUMBER_TOLERANCE;
    if (contrastChanged && !brightnessChanged) return 'contrast';
    if (brightnessChanged && !contrastChanged) return 'brightness';
    return 'brightness and contrast';
  }
  if (next.type === 'vibrance') {
    const vibChanged = Math.abs(numericParam(nextNorm.params, 'vibrance') - numericParam(prevParams, 'vibrance')) > NUMBER_TOLERANCE;
    const satChanged = Math.abs(numericParam(nextNorm.params, 'saturation') - numericParam(prevParams, 'saturation')) > NUMBER_TOLERANCE;
    return !vibChanged && satChanged ? 'saturation' : 'vibrance';
  }
  if (next.type === 'shadows-highlights') {
    const shadowsChanged = Math.abs(numericParam(nextNorm.params, 'shadows') - numericParam(prevParams, 'shadows')) > NUMBER_TOLERANCE;
    const highlightsChanged = Math.abs(numericParam(nextNorm.params, 'highlights') - numericParam(prevParams, 'highlights')) > NUMBER_TOLERANCE;
    if (shadowsChanged && !highlightsChanged) return 'shadows';
    if (highlightsChanged && !shadowsChanged) return 'highlights';
    return 'shadows and highlights';
  }
  return PLAIN_OP_TRAIT[next.type] ?? (hasOp(next.type) ? opDisplayLabel(next.type).toLowerCase() : next.type);
}

function joinTraits(labels: readonly string[]): string {
  const unique = Array.from(new Set(labels));
  if (unique.length <= 1) return unique[0] ?? '';
  if (unique.length <= MAX_NAMED_TRAITS) {
    return `${unique.slice(0, -1).join(', ')} and ${unique.at(-1)}`;
  }
  const rest = unique.length - MAX_NAMED_TRAITS;
  return `${unique.slice(0, MAX_NAMED_TRAITS).join(', ')} and ${rest.toString()} more`;
}

function sentenceCase(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function skippedPartsFor(capture: CapturedLayerLook): string[] {
  const parts: string[] = [];
  if (capture.excluded.length === 1) {
    parts.push(capture.excluded[0]!.name);
  } else if (capture.excluded.length > 1) {
    parts.push(
      capture.excluded.every((row) => row.exclusion === 'lut')
        ? 'LUTs'
        : `${countNoun(capture.excluded.length, 'effect')} a look cannot hold`,
    );
  }
  if (capture.partOnlyPortable.length === 1) {
    parts.push(`${capture.partOnlyPortable[0]!.name} (part only)`);
  } else if (capture.partOnlyPortable.length > 1) {
    parts.push(countNoun(capture.partOnlyPortable.length, 'part-only effect'));
  }
  return parts;
}

/** One plain line saying what Update with This Photo will change, or why it cannot run now. */
export function describeLookUpdate(
  currentNodes: readonly OpPresetNode[],
  source: readonly OpPresetNode[] | CapturedLayerLook,
  canAddToLayer: boolean,
): LookUpdateOption {
  if (!canAddToLayer) return { enabled: false, line: 'Select a photo or adjustment layer.' };

  const capture = Array.isArray(source) ? null : (source as CapturedLayerLook);
  const nextNodes = capture ? capture.wholePortable.map((row) => row.node!) : (source as readonly OpPresetNode[]);

  if (nextNodes.length === 0) {
    if (!capture || capture.rows.length === 0) {
      return { enabled: false, line: 'Adjust this photo first.' };
    }
    if (capture.partOnlyPortable.length > 0 && capture.excluded.length === 0) {
      return { enabled: false, line: 'Adjustments cover only part of this photo.' };
    }
    if (capture.partOnlyPortable.length > 0 && capture.excluded.length > 0) {
      return { enabled: false, line: 'No whole-photo adjustments can be saved in a look.' };
    }
    if (capture.excluded.length === 1) {
      return { enabled: false, line: `${capture.excluded[0]!.name} cannot be saved in a look.` };
    }
    return { enabled: false, line: 'These adjustments cannot be saved in a look.' };
  }

  const skipped = capture ? skippedPartsFor(capture) : [];
  const skippedSuffix = skipped.length > 0 ? `; leaves out ${joinTraits(skipped)}` : '';

  if (lookNodesEqual(currentNodes, nextNodes)) {
    return { enabled: false, line: `Already matches this photo${skippedSuffix}.` };
  }

  const prevQueues = new Map<AdjustmentOpType, OpPresetNode[]>();
  for (const node of currentNodes) {
    const queue = prevQueues.get(node.type);
    if (queue) queue.push(node);
    else prevQueues.set(node.type, [node]);
  }

  let matchedCount = 0;
  const changed: string[] = [];
  for (const node of nextNodes) {
    const prev = prevQueues.get(node.type)?.shift() ?? null;
    if (prev) matchedCount += 1;
    if (!prev || !lookPresetNodesEquivalent(prev, node)) changed.push(traitLabel(node, prev));
  }

  const removed: string[] = [];
  for (const leftovers of prevQueues.values()) {
    for (const node of leftovers) removed.push(traitLabel(node, null));
  }

  let summary: string;
  if (changed.length > 0 && removed.length > 0) {
    summary = currentNodes.length > 0 && matchedCount === 0
      ? `Replaces look with ${joinTraits(changed)}`
      : `${sentenceCase(joinTraits(changed))}; removes ${joinTraits(removed)}`;
  } else if (changed.length > 0) {
    summary = `${sentenceCase(joinTraits(changed))} from this photo`;
  } else if (removed.length > 0) {
    summary = `Removes ${joinTraits(removed)}`;
  } else {
    summary = 'Adjustment order from this photo';
  }

  return { enabled: true, line: `${summary}${skippedSuffix}` };
}

/** Lazy per-menu evaluation helper so closed menus never clone or diff layer adjustments during render. */
export function describeLookUpdateForLayer(
  currentNodes: readonly OpPresetNode[],
  document: Document | null,
  layerId: string | null,
  canAddToLayer: boolean,
): LookUpdateOption {
  if (!canAddToLayer || !document || !layerId) {
    return describeLookUpdate(currentNodes, [], false);
  }
  return describeLookUpdate(currentNodes, captureLayerLook(document, layerId), true);
}
