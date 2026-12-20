import { layerHasLockedAncestry, layerHasVisibleAncestry, layerMoveCarriesLock } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { toolsInFamily, type ToolId } from '@/model/toolRegistry';
import type { ActiveEditTarget } from '@/state/editorStore';

import { ALT_EYEDROPPER_TOOLS } from './toolCursor';
import { toolPressBlockCopy } from './toolPressBlockCopy';

export type ToolPressBlockKind =
  | 'quick-mask' | 'hidden' | 'smart-object' | 'text' | 'shape' | 'locked' | 'not-pixels' | 'mask'
  | 'move-locked' | 'transform-locked' | 'transform-not-pixels' | 'clone-source';

export interface ToolPressBlockInput {
  readonly activeTool: ToolId;
  readonly document: Document | null;
  readonly activeEditTarget: ActiveEditTarget | null;
  readonly quickMaskActive: boolean;
  /** Alt held or the options-bar "Set source" armed: a Clone/Heal press then sets the source. */
  readonly settingSource: boolean;
  /** Alt held on the canvas (distinct from Clone's options-bar "Set source" arm). */
  readonly altKey?: boolean;
  /** Picker's merged-sample option: when true, Alt+Click on paint/fill tools reads the composite regardless of layer state. */
  readonly pickerSampleMerged?: boolean;
  /**
   * Ask is waiting for a spot to be marked: a Healing Brush press then marks it
   * instead of healing. Read from `askSpotPointActive`; absent means not armed.
   */
  readonly spotPointArmed?: boolean;
  /**
   * The Move tool's Auto-select mode. Only 'off' makes the press target the
   * active layer for certain; absent means unknown, and a move press is not blocked.
   */
  readonly moveAutoSelect?: 'off' | 'layer' | 'group';
  /** Guides are on screen: a Move press on one drags it whatever the layer, so move never blocks. */
  readonly guidesShown?: boolean;
  /** This document has a Clone source point. Absent means unknown, and Clone is not blocked. */
  readonly cloneSourceSet?: boolean;
}

export interface ToolPressBlock {
  readonly kind: ToolPressBlockKind;
  readonly reason: string;
}

/** Brush, pencil and eraser: quick mask reroutes them to the selection instead of pausing them. */
const QUICK_MASK_PAINT: ReadonlySet<ToolId> = new Set(toolsInFamily('basic-paint'));
/** Mirrors `isProtectedLayerRasterMutationTool`; `toolPressBlock.test.ts` pins the two together. */
const RASTER_PRESS_TOOLS: ReadonlySet<ToolId> = new Set([...toolsInFamily('quick-mask-paused'), ...QUICK_MASK_PAINT]);
/**
 * Their begin step refuses a mask target (`target.kind !== 'layer'` in the
 * clone, effect-brush, smudge, blur/sharpen and liquify sessions; Healing's spot-heal apply).
 */
const MASK_REFUSING_TOOLS: ReadonlySet<ToolId> = new Set(toolsInFamily('layer-pixels-only'));

/**
 * What the canvas press handler would refuse before it starts, read ahead of the
 * press so the cursor can say so. It answers only the refusals the press makes
 * for the whole canvas (quick mask, a hidden drawable, live content, a locked or
 * non-pixel layer) in the press handler's order, and returns null for anything
 * it cannot be sure of: a false "not allowed" is worse than none. Adding a
 * refusal here without the matching press refusal makes the cursor lie.
 */
export function toolPressBlock(input: ToolPressBlockInput): ToolPressBlock | null {
  const { activeTool, document, activeEditTarget, quickMaskActive, settingSource, spotPointArmed = false } = input;
  if (!document) return null;
  const block = (kind: ToolPressBlockKind): ToolPressBlock => ({ kind, reason: toolPressBlockCopy[kind] });
  if (activeTool === 'move' || activeTool === 'transform') return layerToolBlock(input, document, block);
  if (!RASTER_PRESS_TOOLS.has(activeTool)) return null;
  if (quickMaskActive) return QUICK_MASK_PAINT.has(activeTool) ? null : block('quick-mask');
  // Alt+Click on Brush/Pencil/Bucket/Gradient samples the composite when Sample Merged is on,
  // matching Clone/Heal sourcePress by bypassing raster-mutation layer blocks.
  const altSampling = (input.altKey ?? settingSource)
    && ALT_EYEDROPPER_TOOLS.has(activeTool)
    && input.pickerSampleMerged === true;
  if (altSampling) return null;
  const sourcePress = settingSource && (activeTool === 'clone' || activeTool === 'heal');
  const layer = activeLayerOf(document);
  if (!layer) return null;
  if (!sourcePress && !layerHasVisibleAncestry(document, layer)) return block('hidden');
  if (layerHasLockedAncestry(document, layer)) return sourcePress ? null : block('locked');
  const maskTarget = activeEditTarget?.layerId === layer.id && activeEditTarget.kind === 'mask' && layer.hasMask;
  if (maskTarget) {
    // A Clone or Healing press that sets the source, or a Healing press that marks Ask's spot, never paints the mask.
    if (sourcePress || (activeTool === 'heal' && spotPointArmed)) return null;
    return MASK_REFUSING_TOOLS.has(activeTool) ? block('mask') : null;
  }
  if (layer.type !== 'raster') return sourcePress ? null : block('not-pixels');
  if (layer.smartObject) return block('smart-object');
  if (layer.text) return block('text');
  if (layer.vector) return block('shape');
  // The clone session refuses a press without a source only once the stroke
  // begins (`cloneSessionMachine.prepareBegin`); a source press sets one instead.
  if (activeTool === 'clone' && !sourcePress && input.cloneSourceSet === false) return block('clone-source');
  return null;
}

/**
 * Move and Transform refuse a locked or non-pixel active layer in their own
 * press branches, outside the raster-mutation set: Move drops a press on a
 * locked target (`if (!layer || layer.locked)`), and Transform draws no handles
 * and drops the press when `activeRasterLayer` (an unlocked pixel layer) is null.
 */
function layerToolBlock(
  input: ToolPressBlockInput,
  document: Document,
  block: (kind: ToolPressBlockKind) => ToolPressBlock,
): ToolPressBlock | null {
  const layer = activeLayerOf(document);
  if (!layer || input.quickMaskActive) return null;
  if (input.activeTool === 'transform') {
    if (layer.locked) return block('transform-locked');
    return layer.type === 'raster' ? null : block('transform-not-pixels');
  }
  // Transform's press reads `layer.locked` alone (CanvasView `activeRasterLayer`), so
  // its branch above stays on it: a refusal the press does not make would lie.
  // Move carries nothing when a locked layer would come along (`moveTargetOffsets`).
  if (!layerMoveCarriesLock(document, layer)) return null;
  // A guide under the pointer still drags; the press position is unknown here.
  if (input.guidesShown && document.guides.length > 0) return null;
  const maskTarget = input.activeEditTarget?.layerId === layer.id && input.activeEditTarget.kind === 'mask';
  return maskTarget || input.moveAutoSelect === 'off' ? block('move-locked') : null;
}

export interface ToolPressRefusalState {
  readonly document: Document | null;
  readonly activeEditTarget: ActiveEditTarget | null;
  readonly quickMaskActive: boolean;
  /** "Set source" armed in the options bar; a held Alt is the cursor's business only. */
  readonly cloneSourceArmed: boolean;
}

/**
 * The per-tool form the hint and tool tooltips read (`ToolHintContext.pressRefusal`),
 * so the status bar says the same refusal the cursor shows.
 */
export function toolPressRefusal(state: ToolPressRefusalState): (tool: ToolId) => string | null {
  return (activeTool) => toolPressBlock({
    activeTool,
    document: state.document,
    activeEditTarget: state.activeEditTarget,
    quickMaskActive: state.quickMaskActive,
    settingSource: state.cloneSourceArmed,
  })?.reason ?? null;
}
