import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { readableTextOf, sameReadableText, type ReadableText } from '@/lib/text/readableText';
import { updateLayer, type Document } from '@/model/Document';
import type { EffectDropPosition } from '@/model/EditorValueTypes';
import { activeLayerOf, createId, createLayerStyle, findLayerById, type Layer, type LayerStyle, type LayerStyleType } from '@/model/Layer';
import { layerWithReadableText } from '@/state/textStyleLayer';
import { reorderLayerStyle, resetLayerStyleParamsValue, setLayerStylesEnabledValue } from '@/state/effectStateHelpers';

export interface LayerStyleSliceState {
  document: Document | null;
  layerStyleClipboard: readonly LayerStyle[] | null;
}

/** Why a layer cannot show layer styles (the compositor draws them on pixel and text layers only), or null. */
export function layerStyleTargetRefusal(layer: Pick<Layer, 'type'>): string | null {
  if (layer.type === 'raster') return null;
  return (layer.type === 'group' ? 'Groups' : 'Adjustment layers') + " can't show layer styles. Select a pixel or text layer.";
}

export interface LayerStyleSlice {
  /** In-memory only: styles copied by Copy Layer Style, never saved with the document. */
  layerStyleClipboard: readonly LayerStyle[] | null;
  addLayerStyle: (type: LayerStyleType) => void;
  copyLayerStyles: (layerId: string) => void;
  /** Replaces each target's styles with fresh copies of the clipboard, as one History step. */
  pasteLayerStyles: (layerIds: readonly string[]) => void;
  clearLayerStyles: (layerIds: readonly string[]) => void;
  toggleLayerStyle: (styleId: string) => void;
  setLayerStylesEnabled: (layerId: string, enabled: boolean) => void;
  reorderLayerStyle: (layerId: string, styleId: string, targetStyleId: string, position?: EffectDropPosition) => void;
  /**
   * Model-only. A slider drag previews through `beginLayerPropertyDraft` instead; the color picker
   * still coalesces its ticks here through `coalesceKey` + `undoDocument`, one entry per pick.
   */
  setLayerStyleParam: (
    styleId: string,
    param: string,
    value: number | string | boolean,
    options?: LayerStyleCommitOptions,
  ) => void;
  resetLayerStyleParams: (layerId: string, styleId: string) => void;
  /** Gives a text layer the shadow or ground that keeps it readable, changes its strength, or with null takes it away. */
  setReadableText: (layerId: string, readable: ReadableText | null, options?: LayerStyleCommitOptions) => void;
  deleteLayerStyle: (styleId: string) => void;
}

/**
 * The two `DocumentMutationOptions` fields the layer-style drag path uses, declared
 * here rather than imported so the slice never names its coordinator (annotationSlice's
 * `AnnotationCommitOptions` precedent). Structurally identical to
 * `Pick<DocumentMutationOptions, 'coalesceKey' | 'undoDocument'>`.
 */
export interface LayerStyleCommitOptions {
  /** Groups only commands whose undo/resource contract is explicitly compatible. */
  readonly coalesceKey?: string;
  /** Model-only coalescing may retain an earlier document for the merged undo. */
  readonly undoDocument?: Document;
}

export interface LayerStyleSlicePorts<State extends LayerStyleSliceState> {
  get: () => State;
  set: (partial: Pick<LayerStyleSliceState, 'layerStyleClipboard'>) => void;
  /** Tells the person why an action did nothing (the store's refused-edit toast). */
  refuse: (message: string) => void;
  /**
   * The store's history-commit core. Every layer-style action commits through it, and
   * `setLayerStyleParam` reaches the coalescing tail, so the port forwards each of
   * `runDocumentCommand`'s first seven parameters positionally — no wider: no moved
   * action passes `selectAfter`.
   */
  commitDocumentChange: (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: (before: Document, after: Document) => void,
    resourceUndo?: (before: Document, after: Document) => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: LayerStyleCommitOptions,
  ) => void;
}

/** Param names whose panel label is not the capitalised name (mirrors the Adjust panel's specs). */
const LAYER_STYLE_PARAM_LABELS: Readonly<Record<string, string>> = {
  highlightColor: 'Highlight',
  shadowColor: 'Shadow',
  color1: 'Color 1',
  color2: 'Color 2',
};

export function layerStyleParamLabel(param: string): string {
  return LAYER_STYLE_PARAM_LABELS[param] ?? (param.charAt(0).toUpperCase() + param.slice(1));
}

/** One style parameter set on one layer; the committed write and the live drag preview share it. */
export function withLayerStyleParam(document: Document, layerId: string, styleId: string, param: string, value: number | string | boolean): Document {
  return updateLayer(document, layerId, (current) => ({
    ...current,
    styles: current.styles.map((style) => (style.id === styleId ? { ...style, params: { ...style.params, [param]: value } } : style)),
  }));
}

export function createLayerStyleSlice<State extends LayerStyleSliceState>(ports: LayerStyleSlicePorts<State>): LayerStyleSlice {
  const { get, set, refuse, commitDocumentChange } = ports;
  const cloneStyle = (style: LayerStyle): LayerStyle => ({ ...style, id: createId('style'), params: { ...style.params } });
  /** The active layer's style with this id, read before the commit so its History row can name it. */
  const activeStyle = (styleId: string) => {
    const document = get().document;
    const layer = document ? activeLayerOf(document) : null;
    return layer?.styles.find((style) => style.id === styleId) ?? null;
  };

  return {
    layerStyleClipboard: null,
    addLayerStyle: (type) => {
      const target = activeLayerOf(get().document);
      const refusal = target ? layerStyleTargetRefusal(target) : null;
      if (refusal) {
        refuse(refusal);
        return;
      }
      const style = createLayerStyle(type);
      commitDocumentChange('Add ' + LAYER_STYLE_LABELS[type], (document) => {
        const layer = activeLayerOf(document);

        if (!layer || layer.type !== 'raster') {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: [...current.styles, style] }));
      });
    },
    copyLayerStyles: (layerId) => {
      const document = get().document;
      const source = document ? findLayerById(document.layers, layerId) : null;
      if (!source || source.styles.length === 0) return;
      set({ layerStyleClipboard: source.styles.map((style) => ({ ...style, params: { ...style.params } })) });
    },
    pasteLayerStyles: (layerIds) => {
      const clipboard = get().layerStyleClipboard;
      const document = get().document;
      if (!clipboard || clipboard.length === 0 || !document) return;
      const targets = layerIds.map((id) => findLayerById(document.layers, id)).filter((layer): layer is Layer => Boolean(layer));
      const shown = targets.filter((layer) => !layerStyleTargetRefusal(layer));
      if (shown.length === 0) {
        const refusal = targets[0] ? layerStyleTargetRefusal(targets[0]) : null;
        if (refusal) refuse(refusal);
        return;
      }
      const pasted = new Map(shown.map((layer) => [layer.id, clipboard.map(cloneStyle)]));
      commitDocumentChange('Paste layer style', (current) => {
        let next = current;
        for (const [id, styles] of pasted) next = updateLayer(next, id, (layer) => (layer.type === 'raster' ? { ...layer, styles } : layer));
        return next;
      });
    },
    clearLayerStyles: (layerIds) => {
      const ids = new Set(layerIds);
      commitDocumentChange('Clear layer styles', (document) => {
        let next = document;
        for (const id of ids) {
          if (findLayerById(next.layers, id)?.styles.length) next = updateLayer(next, id, (layer) => ({ ...layer, styles: [] }));
        }
        return next;
      });
    },
    toggleLayerStyle: (styleId) => {
      const style = activeStyle(styleId);
      const label = style ? (style.enabled ? 'Hide ' : 'Show ') + LAYER_STYLE_LABELS[style.type] : 'Toggle layer style';
      commitDocumentChange(label, (document) => {
        const layer = activeLayerOf(document);

        if (!layer) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({
          ...current,
          styles: current.styles.map((style) => (style.id === styleId ? { ...style, enabled: !style.enabled } : style)),
        }));
      });
    },
    setReadableText: (layerId, readable, options) => {
      const layer = findLayerById(get().document?.layers, layerId);
      if (!layer?.text || layer.locked || sameReadableText(readableTextOf(layer.styles), readable)) return;
      commitDocumentChange(readable ? 'Readable text' : 'Remove readable text',
        (document) => updateLayer(document, layerId, (current) => layerWithReadableText(current, readable)),
        undefined, undefined, undefined, undefined, options);
    },
    setLayerStylesEnabled: (layerId, enabled) => {
      commitDocumentChange(
        enabled ? 'Show layer styles' : 'Hide layer styles',
        (document) => setLayerStylesEnabledValue(document, layerId, enabled),
      );
    },
    reorderLayerStyle: (layerId, styleId, targetStyleId, position) => {
      commitDocumentChange('Reorder layer styles', (document) =>
        reorderLayerStyle(document, layerId, styleId, targetStyleId, position),
      );
    },
    setLayerStyleParam: (styleId, param, value, options) => {
      const style = activeStyle(styleId);
      commitDocumentChange(
        style ? LAYER_STYLE_LABELS[style.type] + ' ' + layerStyleParamLabel(param) : 'Change layer style',
        (document) => {
          const layer = activeLayerOf(document);
          return layer ? withLayerStyleParam(document, layer.id, styleId, param, value) : document;
        },
        undefined,
        undefined,
        undefined,
        undefined,
        // A whole color pick collapses to one entry whose undo returns to the retained
        // pre-pick document rather than to the penultimate tick.
        options?.coalesceKey
          ? { coalesceKey: options.coalesceKey, undoDocument: options.undoDocument }
          : undefined,
      );
    },
    resetLayerStyleParams: (layerId, styleId) => {
      const document = get().document;
      const style = document
        ? findLayerById(document.layers, layerId)?.styles.find((candidate) => candidate.id === styleId) ?? null
        : null;
      const label = style ? 'Reset ' + LAYER_STYLE_LABELS[style.type] : 'Reset layer style';
      commitDocumentChange(label, (doc) => resetLayerStyleParamsValue(doc, layerId, styleId));
    },
    deleteLayerStyle: (styleId) => {
      const style = activeStyle(styleId);
      commitDocumentChange(style ? 'Delete ' + LAYER_STYLE_LABELS[style.type] : 'Delete layer style', (document) => {
        const layer = activeLayerOf(document);

        if (!layer) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: current.styles.filter((style) => style.id !== styleId) }));
      });
    },
  };
}
