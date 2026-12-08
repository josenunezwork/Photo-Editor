import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { toolsInFamily, type ToolId } from '@/model/toolRegistry';
import type { ActiveEditTarget } from '@/state/editorStore';

import { toolPressBlockCopy } from './toolPressBlockCopy';

export type ToolPressBlockKind = 'quick-mask' | 'hidden' | 'smart-object' | 'text' | 'shape' | 'locked' | 'not-pixels';

export interface ToolPressBlockInput {
  readonly activeTool: ToolId;
  readonly document: Document | null;
  readonly activeEditTarget: ActiveEditTarget | null;
  readonly quickMaskActive: boolean;
  /** Alt held or the options-bar "Set source" armed: a Clone/Heal press then sets the source. */
  readonly settingSource: boolean;
}

export interface ToolPressBlock {
  readonly kind: ToolPressBlockKind;
  readonly reason: string;
}

const QUICK_MASK_PAINT = new Set<ToolId>(['brush', 'pencil', 'eraser']);
/** Mirrors `isProtectedLayerRasterMutationTool`; `toolPressBlock.test.ts` pins the two together. */
const RASTER_PRESS_TOOLS: ReadonlySet<ToolId> = new Set([...toolsInFamily('quick-mask-paused'), ...QUICK_MASK_PAINT]);

/**
 * What the canvas press handler would refuse before it starts, read ahead of the
 * press so the cursor can say so. It answers only the refusals the press makes
 * for the whole canvas (quick mask, a hidden drawable, live content, a locked or
 * non-pixel layer) in the press handler's order, and returns null for anything
 * it cannot be sure of: a false "not allowed" is worse than none. Adding a
 * refusal here without the matching press refusal makes the cursor lie.
 */
export function toolPressBlock(input: ToolPressBlockInput): ToolPressBlock | null {
  const { activeTool, document, activeEditTarget, quickMaskActive, settingSource } = input;
  if (!document || !RASTER_PRESS_TOOLS.has(activeTool)) return null;
  const block = (kind: ToolPressBlockKind): ToolPressBlock => ({ kind, reason: toolPressBlockCopy[kind] });
  if (quickMaskActive) return QUICK_MASK_PAINT.has(activeTool) ? null : block('quick-mask');
  const sourcePress = settingSource && (activeTool === 'clone' || activeTool === 'heal');
  const layer = activeLayerOf(document);
  if (!layer) return null;
  if (!sourcePress && !layerHasVisibleAncestry(document, layer)) return block('hidden');
  if (layer.locked) return sourcePress ? null : block('locked');
  const maskTarget = activeEditTarget?.layerId === layer.id && activeEditTarget.kind === 'mask' && layer.hasMask;
  if (maskTarget) return null;
  if (layer.type !== 'raster') return sourcePress ? null : block('not-pixels');
  if (layer.smartObject) return block('smart-object');
  if (layer.text) return block('text');
  if (layer.vector) return block('shape');
  return null;
}
