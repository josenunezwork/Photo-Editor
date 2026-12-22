import type { Document } from '@/model/Document';
import type { Layer, LayerStyle } from '@/model/Layer';
import type { CanvasSize, Viewport } from '@/model/EditorValueTypes';
import { hasOp } from '@/engine/ops/registry';
import { countNoun } from '@/lib/shell/copyFormat';

export const DEFAULT_EFFECT_COMPARISON_SPLIT = 0.5;
export const EFFECT_COMPARISON_ARROW_STEP = 0.01;
export const EFFECT_COMPARISON_LARGE_ARROW_STEP = 0.1;

const STYLE_GEOMETRY_EPSILON = 1e-6;
const CAPTURE_KEY_VERSION = 1;

export interface EffectComparisonSummary {
  adjustmentLayerCount: number;
  affectedLayerCount: number;
  available: boolean;
  effectCount: number;
  label: string;
  scope: string;
  styleCount: number;
  totalCount: number;
}

export interface EffectComparisonControlMeta {
  ariaLabel: string;
  checked: boolean;
  disabled: boolean;
  disabledReason: string | null;
  hudLabel: string;
  hudTooltip: string;
  menuLabel: string;
  menuTooltip: string;
  shortcut: string;
}

export interface EffectComparisonRect {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
}

export interface EffectComparisonDividerGeometry {
  bottom: number;
  height: number;
  pixelBottom: number;
  pixelHeight: number;
  pixelTop: number;
  pixelX: number;
  top: number;
  visible: boolean;
  x: number;
}

export interface EffectComparisonGeometry {
  afterRect: EffectComparisonRect;
  beforeRect: EffectComparisonRect;
  divider: EffectComparisonDividerGeometry;
  documentRect: EffectComparisonRect;
  split: number;
  visibleDocumentRect: EffectComparisonRect;
}

export interface EffectComparisonCaptureKeyInput {
  backdropGeneration: number;
  canvasSize: CanvasSize;
  contentGeneration: number;
  documentId: string;
  documentRevision: number;
  drawingBuffer: {
    height: number;
    width: number;
  };
  viewport: Viewport;
}

export interface EffectComparisonBeforeCaptureKeyInput {
  backdropGeneration: number;
  canvasSize: CanvasSize;
  contentGeneration: number;
  document: Pick<Document, 'height' | 'id' | 'layers' | 'selection' | 'width'>;
  drawingBuffer: {
    height: number;
    width: number;
  };
  getSourceRevision?: (layerId: string) => number;
  viewport: Viewport;
}

function finiteNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : fallback;
}

function nonNegativeInteger(value: number): number {
  return Math.max(0, Math.round(finiteNumber(value)));
}

function effectContributes(effect: Layer['effects'][number]): boolean {
  const opacity = effect.opacity ?? 1;
  return effect.enabled && hasOp(effect.type) && Number.isFinite(opacity) && opacity > 0;
}

function styleContributes(style: LayerStyle): boolean {
  const opacity = style.params.opacity;

  if (!style.enabled) {
    return false;
  }

  if (opacity === undefined) {
    return true;
  }

  const numericOpacity = Number(opacity);
  return Number.isFinite(numericOpacity) && numericOpacity > 0;
}

/** Mirrors the compositor's layer-style eligibility; geometry is aligned on GPU. */
function layerStylesCanRender(layer: Layer): boolean {
  return layer.type === 'raster';
}

/**
 * Mirrors the non-modifier isolation checks for pass-through groups. When this
 * is true, even a zero-strength enabled effect or group style changes the full
 * compositor structurally by forcing isolation; bypassing the modifiers makes
 * the group pass through again and can therefore change child blending.
 */
function passThroughGroupHasOnlyModifierIsolation(layer: Layer): boolean {
  return layer.type === 'group'
    && layer.blendMode === 'pass-through'
    && layer.opacity >= 1 - STYLE_GEOMETRY_EPSILON
    && !(layer.hasMask && layer.maskEnabled)
    && Math.abs(layer.rotation) <= STYLE_GEOMETRY_EPSILON
    && layer.offset.x === 0
    && layer.offset.y === 0;
}

function validLayerMap(document: Document): Map<string, Layer> {
  const duplicateIds = new Set<string>();
  const layers = new Map<string, Layer>();

  for (const layer of document.layers) {
    if (layers.has(layer.id)) {
      duplicateIds.add(layer.id);
    } else {
      layers.set(layer.id, layer);
    }
  }

  for (const duplicateId of duplicateIds) {
    layers.delete(duplicateId);
  }

  return layers;
}

function isEffectivelyVisible(layer: Layer, layers: ReadonlyMap<string, Layer>): boolean {
  const visited = new Set<string>();
  let current: Layer | undefined = layer;

  while (current) {
    if (visited.has(current.id) || !current.visible || !Number.isFinite(current.opacity) || current.opacity <= 0) {
      return false;
    }

    visited.add(current.id);

    if (current.parentId === null) {
      return true;
    }

    const parent = layers.get(current.parentId);
    if (!parent || parent.type !== 'group') {
      return false;
    }

    current = parent;
  }

  return false;
}

function groupHasEffectivelyVisibleContent(group: Layer, layers: ReadonlyMap<string, Layer>): boolean {
  if (group.type !== 'group') {
    return false;
  }

  const visited = new Set<string>([group.id]);
  const visit = (parentId: string): boolean => {
    for (const child of layers.values()) {
      if (child.parentId !== parentId || !isEffectivelyVisible(child, layers)) {
        continue;
      }

      if (child.type !== 'group') {
        return true;
      }

      if (!visited.has(child.id)) {
        visited.add(child.id);

        if (visit(child.id)) {
          return true;
        }
      }
    }

    return false;
  };

  return visit(group.id);
}

function pluralized(count: number, singular: string): string {
  return countNoun(count, singular);
}

function comparisonCountLabel(effectCount: number, styleCount: number): string {
  if (effectCount === 0 && styleCount === 0) {
    return 'No visible live effects';
  }

  return [
    effectCount > 0 ? pluralized(effectCount, 'effect') : null,
    styleCount > 0 ? pluralized(styleCount, 'style') : null,
  ].filter((part): part is string => part !== null).join(' · ');
}

/**
 * Counts only enabled nodes that can contribute through a valid, visible group
 * ancestry. Invalid parents, non-group parents, cycles, hidden ancestors, and
 * zero-opacity branches are deliberately excluded.
 */
export function effectComparisonSummary(document: Document | null): EffectComparisonSummary {
  if (!document) {
    return {
      adjustmentLayerCount: 0,
      affectedLayerCount: 0,
      available: false,
      effectCount: 0,
      label: 'No visible live effects',
      scope: 'Open a document to compare live effects.',
      styleCount: 0,
      totalCount: 0,
    };
  }

  const layers = validLayerMap(document);
  let adjustmentLayerCount = 0;
  let affectedLayerCount = 0;
  let effectCount = 0;
  let styleCount = 0;

  for (const layer of document.layers) {
    if (layers.get(layer.id) !== layer || !isEffectivelyVisible(layer, layers)) {
      continue;
    }

    // drawGroup exits before effects or isolation when a group has no direct
    // children, so an empty group's modifiers cannot contribute.
    const canComposite = layer.type !== 'group'
      || document.layers.some((candidate) => candidate.parentId === layer.id);
    const modifierOnlyPassThroughIsolation = canComposite
      && groupHasEffectivelyVisibleContent(layer, layers)
      && passThroughGroupHasOnlyModifierIsolation(layer);
    const layerEffectCount = canComposite
      ? layer.effects.filter((effect) => (
          effectContributes(effect)
          || modifierOnlyPassThroughIsolation && effect.enabled
        )).length
      : 0;
    const layerStyleCount = layerStylesCanRender(layer)
      ? layer.styles.filter(styleContributes).length
      : modifierOnlyPassThroughIsolation
        ? layer.styles.filter((style) => style.enabled).length
        : 0;

    if (layerEffectCount + layerStyleCount === 0) {
      continue;
    }

    effectCount += layerEffectCount;
    styleCount += layerStyleCount;
    affectedLayerCount += 1;

    if (layer.type === 'adjustment' && layerEffectCount > 0) {
      adjustmentLayerCount += 1;
    }
  }

  const totalCount = effectCount + styleCount;
  const label = comparisonCountLabel(effectCount, styleCount);
  const scope = totalCount > 0
    ? 'Before effects bypasses ' + label.toLowerCase() + '. Pixel edits, masks, transforms, opacity, visibility, and blending remain visible.'
    : 'Add or enable an effect, layer style, or adjustment layer to compare.';

  return {
    adjustmentLayerCount,
    affectedLayerCount,
    available: totalCount > 0,
    effectCount,
    label,
    scope,
    styleCount,
    totalCount,
  };
}

export function normalizeEffectComparisonSplit(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_EFFECT_COMPARISON_SPLIT;
  }

  return Math.min(1, Math.max(0, value));
}

export function effectComparisonOwnsEscape(
  key: string,
  enabled: boolean,
  peek: boolean,
): boolean {
  return key === 'Escape' && (enabled || peek);
}

export function effectComparisonControlMeta(
  document: Document | null,
  checked: boolean,
  shortcut = 'Y',
): EffectComparisonControlMeta {
  const summary = effectComparisonSummary(document);
  const entryDisabledReason = !document
    ? 'Open or create a document before comparing effects'
    : !summary.available
      ? 'Add or enable an effect, layer style, or adjustment layer to compare'
      : null;
  // Never strand an active comparison without an exit during a transient
  // document/eligibility race.
  const disabledReason = checked ? null : entryDisabledReason;
  const action = checked ? 'Exit effects comparison' : 'Compare effects';
  const shortcutSuffix = shortcut.trim() ? ' (' + shortcut.trim() + ')' : '';
  const scope = checked && !summary.available
    ? 'Return to the current After view.'
    : summary.scope;

  return {
    ariaLabel: disabledReason ?? action + '. ' + scope,
    checked,
    disabled: disabledReason !== null,
    disabledReason,
    hudLabel: disabledReason ?? action,
    hudTooltip: disabledReason ?? action + shortcutSuffix + '. ' + scope,
    menuLabel: 'Compare Effects',
    menuTooltip: disabledReason ?? 'Toggle a draggable Before effects and After split' + shortcutSuffix + '. ' + scope,
    shortcut,
  };
}

export function effectComparisonSliderValueText(split: number): string {
  const before = Math.round(normalizeEffectComparisonSplit(split) * 100);
  return before.toString() + '% Before effects, ' + (100 - before).toString() + '% After';
}

export function effectComparisonSplitFromPointer(
  clientX: number,
  documentLeft: number,
  documentWidth: number,
  fallback = DEFAULT_EFFECT_COMPARISON_SPLIT,
): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(documentLeft) || !Number.isFinite(documentWidth) || documentWidth <= 0) {
    return normalizeEffectComparisonSplit(fallback);
  }

  return normalizeEffectComparisonSplit((clientX - documentLeft) / documentWidth);
}

export function effectComparisonSplitFromKey(
  split: number,
  key: string,
  shiftKey = false,
): number | null {
  const current = normalizeEffectComparisonSplit(split);

  if (key === 'Home') {
    return 0;
  }

  if (key === 'End') {
    return 1;
  }

  const step = shiftKey ? EFFECT_COMPARISON_LARGE_ARROW_STEP : EFFECT_COMPARISON_ARROW_STEP;
  const direction = key === 'ArrowLeft' || key === 'ArrowDown'
    ? -1
    : key === 'ArrowRight' || key === 'ArrowUp'
      ? 1
      : 0;

  if (direction === 0) {
    return null;
  }

  return normalizeEffectComparisonSplit(Math.round((current + direction * step) * 10_000) / 10_000);
}

function rect(left: number, top: number, right: number, bottom: number): EffectComparisonRect {
  return {
    bottom,
    height: Math.max(0, bottom - top),
    left,
    right,
    top,
    width: Math.max(0, right - left),
  };
}

export function effectComparisonVisibleGeometry(
  document: Pick<Document, 'height' | 'width'> | null,
  viewport: Viewport,
  canvasSize: CanvasSize,
  split: number,
  /** Canvas strips something else covers (the rulers): labels and the divider stay out of them. */
  covered?: Readonly<{ left: number; top: number }>,
): EffectComparisonGeometry | null {
  if (
    !document
    || !Number.isFinite(document.width)
    || !Number.isFinite(document.height)
    || document.width <= 0
    || document.height <= 0
    || !Number.isFinite(viewport.zoom)
    || viewport.zoom <= 0
    || !Number.isFinite(canvasSize.width)
    || !Number.isFinite(canvasSize.height)
    || canvasSize.width <= 0
    || canvasSize.height <= 0
  ) {
    return null;
  }

  const left = finiteNumber(viewport.panX);
  const top = finiteNumber(viewport.panY);
  const documentRect = rect(
    left,
    top,
    left + document.width * viewport.zoom,
    top + document.height * viewport.zoom,
  );
  const visibleDocumentRect = rect(
    Math.max(0, covered?.left ?? 0, documentRect.left),
    Math.max(0, covered?.top ?? 0, documentRect.top),
    Math.min(canvasSize.width, documentRect.right),
    Math.min(canvasSize.height, documentRect.bottom),
  );

  if (visibleDocumentRect.width <= 0 || visibleDocumentRect.height <= 0) {
    return null;
  }

  const safeSplit = normalizeEffectComparisonSplit(split);
  const x = documentRect.left + documentRect.width * safeSplit;
  const clippedX = Math.min(visibleDocumentRect.right, Math.max(visibleDocumentRect.left, x));
  const dpr = Number.isFinite(canvasSize.dpr) && canvasSize.dpr > 0 ? canvasSize.dpr : 1;
  const pixelTop = Math.round(visibleDocumentRect.top * dpr);
  const pixelBottom = Math.round(visibleDocumentRect.bottom * dpr);
  const beforeRect = rect(visibleDocumentRect.left, visibleDocumentRect.top, clippedX, visibleDocumentRect.bottom);
  const afterRect = rect(clippedX, visibleDocumentRect.top, visibleDocumentRect.right, visibleDocumentRect.bottom);

  return {
    afterRect,
    beforeRect,
    divider: {
      bottom: visibleDocumentRect.bottom,
      height: visibleDocumentRect.height,
      pixelBottom,
      pixelHeight: pixelBottom - pixelTop,
      pixelTop,
      pixelX: Math.round(x * dpr),
      top: visibleDocumentRect.top,
      visible: x >= visibleDocumentRect.left && x <= visibleDocumentRect.right,
      x,
    },
    documentRect,
    split: safeSplit,
    visibleDocumentRect,
  };
}

/**
 * Stable key for the expensive Before capture. Split is intentionally absent:
 * moving the divider must re-present cached pixels, not recomposite them.
 */
export function effectComparisonCaptureKey(input: EffectComparisonCaptureKeyInput): string {
  return JSON.stringify({
    version: CAPTURE_KEY_VERSION,
    documentId: input.documentId,
    documentRevision: finiteNumber(input.documentRevision),
    contentGeneration: finiteNumber(input.contentGeneration),
    viewport: {
      zoom: finiteNumber(input.viewport.zoom, 1),
      panX: finiteNumber(input.viewport.panX),
      panY: finiteNumber(input.viewport.panY),
    },
    canvas: {
      width: finiteNumber(input.canvasSize.width),
      height: finiteNumber(input.canvasSize.height),
      dpr: finiteNumber(input.canvasSize.dpr, 1),
    },
    drawingBuffer: {
      width: nonNegativeInteger(input.drawingBuffer.width),
      height: nonNegativeInteger(input.drawingBuffer.height),
    },
    backdropGeneration: finiteNumber(input.backdropGeneration),
  });
}

/**
 * Non-effect capture key for the Before (`effects-bypassed`) snapshot.
 * Deliberately ignores `document.revision`, `layer.effects`, `layer.styles`,
 * and split position so dragging an effect or style slider never recomposites
 * the unchanged Before side, while any non-effect layer, mask, transform,
 * selection, source-revision, viewport, or backdrop edit recaptures it.
 */
export function effectComparisonBeforeCaptureKey(input: EffectComparisonBeforeCaptureKeyInput): string {
  const { document, getSourceRevision } = input;
  const selection = document.selection;

  return JSON.stringify({
    version: CAPTURE_KEY_VERSION,
    documentId: document.id,
    documentSize: {
      width: finiteNumber(document.width),
      height: finiteNumber(document.height),
    },
    contentGeneration: finiteNumber(input.contentGeneration),
    backdropGeneration: finiteNumber(input.backdropGeneration),
    selection: selection
      ? {
          id: selection.id,
          width: finiteNumber(selection.width),
          height: finiteNumber(selection.height),
          feather: finiteNumber(selection.feather),
          bounds: selection.bounds
            ? {
                x: finiteNumber(selection.bounds.x),
                y: finiteNumber(selection.bounds.y),
                w: finiteNumber(selection.bounds.w),
                h: finiteNumber(selection.bounds.h),
              }
            : null,
        }
      : null,
    layers: document.layers.map((layer) => {
      const sourceSize = layer.sourceSize ?? layer.size;
      return {
        id: layer.id,
        type: layer.type,
        parentId: layer.parentId,
        visible: layer.visible,
        opacity: finiteNumber(layer.opacity),
        blendMode: layer.blendMode,
        clipToBelow: layer.clipToBelow,
        hasMask: layer.hasMask,
        maskEnabled: layer.maskEnabled,
        maskProperties: layer.maskProperties ?? null,
        offset: {
          x: finiteNumber(layer.offset.x),
          y: finiteNumber(layer.offset.y),
        },
        size: {
          w: finiteNumber(layer.size.w),
          h: finiteNumber(layer.size.h),
        },
        sourceSize: {
          w: finiteNumber(sourceSize.w),
          h: finiteNumber(sourceSize.h),
        },
        rotation: finiteNumber(layer.rotation),
        quad: layer.quad
          ? layer.quad.corners.map((corner) => [finiteNumber(corner.x), finiteNumber(corner.y)])
          : null,
        blendIf: layer.blendIf ?? null,
        sourceRevision: finiteNumber(getSourceRevision?.(layer.id) ?? 0),
      };
    }),
    viewport: {
      zoom: finiteNumber(input.viewport.zoom, 1),
      panX: finiteNumber(input.viewport.panX),
      panY: finiteNumber(input.viewport.panY),
    },
    canvas: {
      width: finiteNumber(input.canvasSize.width),
      height: finiteNumber(input.canvasSize.height),
      dpr: finiteNumber(input.canvasSize.dpr, 1),
    },
    drawingBuffer: {
      width: nonNegativeInteger(input.drawingBuffer.width),
      height: nonNegativeInteger(input.drawingBuffer.height),
    },
  });
}

/**
 * Maps a document-space comparison split into a cropped preview window's local
 * coordinate range so the split divider stays anchored to the full document.
 */
export function effectComparisonWindowSplit(
  split: number,
  window: { readonly cropped: boolean; readonly fullWidth: number; readonly width: number; readonly x: number },
): number {
  const safeSplit = normalizeEffectComparisonSplit(split);
  if (!window.cropped || safeSplit <= 0 || safeSplit >= 1 || window.width <= 0) {
    return safeSplit;
  }
  return normalizeEffectComparisonSplit((window.fullWidth * safeSplit - window.x) / window.width);
}

/** Opaque handle used by the standalone instant-session contract. */
export type TransientComparisonCheckpointHandleV1 = string & {
  readonly __transientComparisonCheckpoint: unique symbol;
};
