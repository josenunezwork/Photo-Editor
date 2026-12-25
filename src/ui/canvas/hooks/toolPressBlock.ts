import { layerSetFrame, layerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerHasLockedAncestry, layerHasVisibleAncestry, layerMoveCarriesLock } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { toolsInFamily, type ToolId } from '@/model/toolRegistry';
import type { ActiveEditTarget } from '@/state/editorStore';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

import { toolPressBlockCopy } from './toolPressBlockCopy';

export type ToolPressBlockKind =
  | 'quick-mask' | 'hidden' | 'smart-object' | 'text' | 'shape' | 'locked' | 'not-pixels' | 'mask' | 'transparency-locked'
  | 'move-locked' | 'transform-locked' | 'transform-not-pixels' | 'transform-set-fixed' | 'transform-set-empty' | 'clone-source'
  | 'history-source';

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
  /** This document has a Clone and Healing source. Absent means unknown, or a tool that needs none (Spot Healing), and nothing is blocked. */
  readonly cloneSourceSet?: boolean;
  /** Healing is on Sampled rather than Spot Healing. */
  readonly healSampled?: boolean;
  /** The Layers panel selection: a Move press carries all of it when it holds the target. */
  readonly selectedLayerIds?: readonly string[];
  /** Why the History Brush has no earlier pixels for this layer (`useHistoryBrushRefusal`). */
  readonly historyRefusal?: string | null;
}

export interface ToolPressBlock {
  readonly kind: ToolPressBlockKind;
  readonly reason: string;
}

/** Brush, pencil and eraser: quick mask reroutes them to the selection instead of pausing them. */
const QUICK_MASK_PAINT: ReadonlySet<ToolId> = new Set(toolsInFamily('basic-paint'));
/**
 * Their begin step refuses a mask target (`target.kind !== 'layer'` in the
 * clone, effect-brush, smudge, blur/sharpen and liquify sessions; Healing's spot-heal apply).
 */
const MASK_REFUSING_TOOLS: ReadonlySet<ToolId> = new Set(toolsInFamily('layer-pixels-only'));

/** These write whole pixels, so they cannot leave a locked transparency alone. */
const TRANSPARENCY_WRITING_TOOLS: ReadonlySet<ToolId> = new Set(['gradient', 'heal', 'blurSharpen', 'smudge', 'liquify']);

/** A press of `tool` on `layer`'s pixels that its locked transparent pixels refuse. */
export function transparencyLockRefuses(tool: ToolId, layer: Layer): boolean {
  return layer.transparencyLocked === true && TRANSPARENCY_WRITING_TOOLS.has(tool);
}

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
  const block = (kind: keyof typeof toolPressBlockCopy): ToolPressBlock => ({ kind, reason: toolPressBlockCopy[kind] });
  if (activeTool === 'move' || activeTool === 'transform') return layerToolBlock(input, document, block);
  if (!TOOL_CANVAS[activeTool].changesPixels) return null;
  if (quickMaskActive) return QUICK_MASK_PAINT.has(activeTool) ? null : block('quick-mask');
  // Alt+Click on Brush/Pencil/Bucket/Gradient samples the composite when Sample Merged is on,
  // matching Clone/Heal sourcePress by bypassing raster-mutation layer blocks.
  const altSampling = (input.altKey ?? settingSource)
    && TOOL_CANVAS[activeTool].altPicksColor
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
  if (!sourcePress && !(activeTool === 'heal' && spotPointArmed) && transparencyLockRefuses(activeTool, layer)) return block('transparency-locked');
  // The clone session refuses a press without a source only once the stroke
  // begins (`cloneSessionMachine.prepareBegin`); a source press sets one instead.
  // Sampled healing refuses the same way; a press that marks Ask's spot is not a stroke.
  const needsSource = activeTool === 'clone' || (activeTool === 'heal' && input.healSampled === true && !spotPointArmed);
  if (needsSource && !sourcePress && input.cloneSourceSet === false) return block('clone-source');
  if (activeTool === 'historyBrush' && input.historyRefusal) return { kind: 'history-source', reason: input.historyRefusal };
  return null;
}

/**
 * Move and Transform refuse a locked or non-pixel active layer in their own
 * press branches, outside the raster-mutation set: Move refuses a press that
 * would carry a locked layer (`moveRefusedByLock`), and Transform draws no
 * handles and drops the press when `activeUnlockedRasterLayer` is null, or when
 * no layer of a group or multi-selection can move (`layerSetFrame`).
 */
function layerToolBlock(
  input: ToolPressBlockInput,
  document: Document,
  block: (kind: keyof typeof toolPressBlockCopy) => ToolPressBlock,
): ToolPressBlock | null {
  const layer = activeLayerOf(document);
  if (!layer || input.quickMaskActive) return null;
  if (input.activeTool === 'transform') {
    const set = layerSetTarget(document, layer.id, input.selectedLayerIds);
    if (set) return layerSetFrame(set) ? null : block(set.locked + set.hidden > 0 ? 'transform-set-fixed' : 'transform-set-empty');
    // The same rule as the press (CanvasView `activeRasterLayer`).
    if (layerHasLockedAncestry(document, layer)) return block('transform-locked');
    return layer.type === 'raster' ? null : block('transform-not-pixels');
  }
  const maskTarget = input.activeEditTarget?.layerId === layer.id && input.activeEditTarget.kind === 'mask';
  if (!moveRefusedByLock(document, layer, maskTarget ? layer.id : undefined, maskTarget ? undefined : input.selectedLayerIds)) return null;
  // A guide under the pointer still drags; the press position is unknown here.
  if (input.guidesShown && document.guides.length > 0) return null;
  return maskTarget || input.moveAutoSelect === 'off' ? block('move-locked') : null;
}

/**
 * The active pixel layer a canvas command (Transform, Cut, Fill and the other
 * pixel commands) may change: null when it is locked or sits in a locked group.
 */
export function activeUnlockedRasterLayer(document: Document | null): Layer | null {
  const layer = activeLayerOf(document);
  return document && layer?.type === 'raster' && !layerHasLockedAncestry(document, layer) ? layer : null;
}

/**
 * True when a Move drag or nudge of `target` is refused because it would carry
 * a locked layer: the press and the nudge show the locked hint instead of
 * doing nothing. It mirrors the refusal in `moveTargetOffsets` (an unlinked
 * mask moves alone; otherwise every selected layer counts), and
 * `toolPressBlock.test.ts` pins the two together.
 */
export function moveRefusedByLock(
  document: Document,
  target: Layer,
  maskTargetId?: string,
  selectedLayerIds?: readonly string[],
): boolean {
  if (moveCarriesMaskAlone(target, maskTargetId)) return layerHasLockedAncestry(document, target);
  return layersMovedWith(document, target, selectedLayerIds).some((layer) => layerMoveCarriesLock(document, layer));
}

export function moveCarriesMaskAlone(target: Layer, maskTargetId?: string): boolean {
  return target.id === maskTargetId && target.hasMask && !target.maskLinked;
}

/** What a drag or nudge of `target` moves: every selected layer when it is one of them, else itself. */
export function layersMovedWith(document: Document, target: Layer, selectedLayerIds?: readonly string[]): Layer[] {
  if (!selectedLayerIds || selectedLayerIds.length < 2 || !selectedLayerIds.includes(target.id)) return [target];
  return [target, ...document.layers.filter(({ id }) => id !== target.id && selectedLayerIds.includes(id))];
}

export interface ToolPressRefusalState {
  readonly document: Document | null;
  readonly activeEditTarget: ActiveEditTarget | null;
  readonly quickMaskActive: boolean;
  /** "Set source" armed in the options bar; a held Alt is the cursor's business only. */
  readonly cloneSourceArmed: boolean;
  readonly selectedLayerIds?: readonly string[];
  readonly historyRefusal?: string | null;
}

/**
 * The per-tool form the hint and tool tooltips read (`StatusHintContext.pressRefusal`),
 * so the status bar says the same refusal the cursor shows.
 */
export function toolPressRefusal(state: ToolPressRefusalState): (tool: ToolId) => string | null {
  return (activeTool) => toolPressBlock({
    activeTool,
    document: state.document,
    activeEditTarget: state.activeEditTarget,
    quickMaskActive: state.quickMaskActive,
    settingSource: state.cloneSourceArmed,
    selectedLayerIds: state.selectedLayerIds,
    historyRefusal: state.historyRefusal,
  })?.reason ?? null;
}
