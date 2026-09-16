import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';
import { updateLayer, type Document } from '@/model/Document';
import type { EffectDropPosition } from '@/model/EditorValueTypes';
import { activeLayerOf, createLayerStyle, findLayerById, type LayerStyleType } from '@/model/Layer';
import { reorderLayerStyle, resetLayerStyleParamsValue, setLayerStylesEnabledValue } from '@/state/effectStateHelpers';

export interface LayerStyleSliceState {
  document: Document | null;
}

export interface LayerStyleSlice {
  addLayerStyle: (type: LayerStyleType) => void;
  toggleLayerStyle: (styleId: string) => void;
  setLayerStylesEnabled: (layerId: string, enabled: boolean) => void;
  reorderLayerStyle: (layerId: string, styleId: string, targetStyleId: string, position?: EffectDropPosition) => void;
  /**
   * Model-only, like Blend If: a live slider drag coalesces through `coalesceKey` +
   * `undoDocument` rather than needing its own draft state, so the gesture is one entry
   * whose undo returns to the pre-drag look.
   */
  setLayerStyleParam: (
    styleId: string,
    param: string,
    value: number | string | boolean,
    options?: LayerStyleCommitOptions,
  ) => void;
  resetLayerStyleParams: (layerId: string, styleId: string) => void;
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

export function createLayerStyleSlice<State extends LayerStyleSliceState>(ports: LayerStyleSlicePorts<State>): LayerStyleSlice {
  const { get, commitDocumentChange } = ports;

  return {
    addLayerStyle: (type) => {
      const style = createLayerStyle(type);
      commitDocumentChange('Add layer style', (document) => {
        const layer = activeLayerOf(document);

        if (!layer || layer.type === 'group') {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: [...current.styles, style] }));
      });
    },
    toggleLayerStyle: (styleId) => {
      commitDocumentChange('Toggle layer style', (document) => {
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
    setLayerStylesEnabled: (layerId, enabled) => {
      commitDocumentChange(
        enabled ? 'Enable layer effects' : 'Bypass layer effects',
        (document) => setLayerStylesEnabledValue(document, layerId, enabled),
      );
    },
    reorderLayerStyle: (layerId, styleId, targetStyleId, position) => {
      commitDocumentChange('Reorder layer effect', (document) =>
        reorderLayerStyle(document, layerId, styleId, targetStyleId, position),
      );
    },
    setLayerStyleParam: (styleId, param, value, options) => {
      commitDocumentChange(
        'Change layer style',
        (document) => {
          const layer = activeLayerOf(document);

          if (!layer) {
            return document;
          }

          return updateLayer(document, layer.id, (current) => ({
            ...current,
            styles: current.styles.map((style) => (style.id === styleId ? { ...style, params: { ...style.params, [param]: value } } : style)),
          }));
        },
        undefined,
        undefined,
        undefined,
        undefined,
        // Model-only, like Blend If: a whole slider drag collapses to one entry whose undo
        // returns to the retained pre-drag document rather than to the penultimate step.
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
      commitDocumentChange('Delete layer style', (document) => {
        const layer = activeLayerOf(document);

        if (!layer) {
          return document;
        }

        return updateLayer(document, layer.id, (current) => ({ ...current, styles: current.styles.filter((style) => style.id !== styleId) }));
      });
    },
  };
}
