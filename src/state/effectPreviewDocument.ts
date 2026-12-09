import { useStoreWithEqualityFn } from 'zustand/traditional';

import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

import { useEditorStore, type EditorState } from './editorStore';

type AdjustmentNode = Layer['effects'][number];

function sameExcept<T extends object>(held: T, next: T, ignored: ReadonlySet<string>): boolean {
  const heldKeys = Object.keys(held);
  if (heldKeys.length !== Object.keys(next).length) return false;
  for (const key of heldKeys) {
    if (ignored.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(next, key)) return false;
    if (!Object.is(held[key as keyof T], next[key as keyof T])) return false;
  }
  return true;
}

const DOCUMENT_PREVIEW_KEYS = new Set(['layers', 'revision']);
const LAYER_PREVIEW_KEYS = new Set(['effects']);
const EFFECT_PREVIEW_KEYS = new Set(['params', 'opacity']);

function sameEffectsExceptPreview(held: readonly AdjustmentNode[], next: readonly AdjustmentNode[]): boolean {
  if (held.length !== next.length) return false;
  return held.every((effect, index) => {
    const candidate = next[index]!;
    return effect === candidate || (effect.id === candidate.id && sameExcept(effect, candidate, EFFECT_PREVIEW_KEYS));
  });
}

/**
 * True when `next` is a live effect-preview tick of `held`: a transient render revision
 * whose only differences are effect parameter values or effect opacity. Anything else
 * (a committed revision, a layer, mask, selection or structure change) is a real change.
 */
export function sameDocumentExceptEffectPreview(held: Document | null, next: Document | null): boolean {
  if (held === next) return true;
  if (!held || !next || !isTransientRenderRevision(next.revision)) return false;
  if (!sameExcept(held, next, DOCUMENT_PREVIEW_KEYS) || held.layers.length !== next.layers.length) return false;
  return held.layers.every((layer, index) => {
    const candidate = next.layers[index]!;
    return layer === candidate || (layer.id === candidate.id
      && sameExcept(layer, candidate, LAYER_PREVIEW_KEYS)
      && sameEffectsExceptPreview(layer.effects, candidate.effects));
  });
}

const selectDocument = (state: EditorState) => state.document;

/** Holds only while a drag is live: a draft that went to 'conflict' leaves the user free to use the
 * layer list and menus, which then need the live document (identity guards compare against it). */
function sameWhileDraftActive(held: Document | null, next: Document | null): boolean {
  if (held === next) return true;
  return useEditorStore.getState().effectDraft?.phase === 'active' && sameDocumentExceptEffectPreview(held, next);
}

/**
 * The document for surfaces that never show effect parameter values (layer list, menus).
 * During a slider or scrub drag it holds the document from before the drag, so those
 * surfaces do not re-render on every pointer event; the committed or cancelled document
 * arrives with a real revision and re-renders them once. A draft in conflict releases it.
 */
export function useDocumentExceptEffectPreview(): Document | null {
  return useStoreWithEqualityFn(useEditorStore, selectDocument, sameWhileDraftActive);
}
