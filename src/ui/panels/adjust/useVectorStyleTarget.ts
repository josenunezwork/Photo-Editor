import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { isRecord } from '@/lib/guards';
import { layerFrameShift, vectorContentShifted } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { cloneVectorContent, validateVectorContent, type VectorContent, type VectorShape } from '@/model/VectorContent';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';

import { VECTOR_STYLE_COPY as COPY } from './vectorSectionCopy';
import { undoColorPick } from './undoColorPick';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/**
 * One open colour pick: every tick carries the same coalesce key and the pre-pick document,
 * so the whole pick is one History row whose undo returns to the colour before the pick.
 */
export interface VectorStyleGesture {
  key: string;
  undoDocument: Document;
}

interface StyleOwner {
  document: WeakRef<Document>;
  history: WeakRef<EditorState['history']>;
  layer: WeakRef<Layer>;
  content: WeakRef<VectorContent>;
  epoch: number;
  layerId: string;
  locked: boolean;
}

interface StyleTarget extends StyleOwner {
  ordinal: number;
  /** Finds the shape again after Undo or an edit elsewhere has replaced the layer. */
  shapeId: string | undefined;
  visit: number;
  retired: boolean;
  pending: null | {
    content: WeakRef<VectorContent>;
    document: WeakRef<Document> | null;
    history: WeakRef<EditorState['history']> | null;
  };
}

/** Compare every own field, including optional-field presence and signed zero. */
function exactFields(left: unknown, right: unknown, ordered = false): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    const keys = Reflect.ownKeys(left);
    const otherKeys = Reflect.ownKeys(right);
    return keys.length === otherKeys.length
      && keys.every((key, index) => key === otherKeys[index] && exactFields(Reflect.get(left, key), Reflect.get(right, key), ordered));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Reflect.ownKeys(left);
  const otherKeys = Reflect.ownKeys(right);
  return keys.length === otherKeys.length
    && keys.every((key, index) => Object.hasOwn(right, key) && (!ordered || key === otherKeys[index])
      && exactFields(Reflect.get(left, key), Reflect.get(right, key), ordered));
}

/** `asked`, sent for `before`, as the store holds it in `after`: a layer that grew for it counts from another corner. */
function askedIn(before: Layer | undefined, after: Layer | null | undefined, asked: VectorContent | undefined): VectorContent | undefined {
  return before && after && asked ? vectorContentShifted(asked, layerFrameShift(before, after)) : undefined;
}

function captureOwner(state: EditorState, layer: Layer): StyleOwner | null {
  if (!state.document || state.activeLayerId !== layer.id
    || findLayerById(state.document.layers, layer.id) !== layer || !layer.vector) return null;
  return {
    document: new WeakRef(state.document), history: new WeakRef(state.history),
    layer: new WeakRef(layer), content: new WeakRef(layer.vector),
    epoch: state.documentReplacementEpoch, layerId: layer.id, locked: layer.locked,
  };
}

function ownsScene(owner: StyleOwner, state: EditorState): boolean {
  return state.document === owner.document.deref() && state.document !== null
    && state.documentReplacementEpoch === owner.epoch && state.history === owner.history.deref()
    && state.activeLayerId === owner.layerId
    && findLayerById(state.document.layers, owner.layerId) === owner.layer.deref()
    && owner.layer.deref()?.vector === owner.content.deref()
    && owner.layer.deref()?.locked === owner.locked;
}

function inContext(state: EditorState, layerId: string): boolean {
  const layer = findLayerById(state.document?.layers, layerId);
  return Boolean(state.document && state.activeLayerId === layerId && layer?.vector
    && !state.hubOpen && !state.zenMode && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine);
}

/**
 * One positional appearance visit, with weak exact-content ownership.
 * The mounted Zustand selector expires it on each notification, so batched
 * departure and reentry cannot revive a draft. Only an observed native command
 * publishing the exact requested content can advance a visit's owner.
 * See updateVectorContent for the unchanged validation and resource boundary.
 */
export function useVectorStyleTarget(layer: Layer) {
  const layerId = layer.id;
  const shapeCount = layer.vector?.shapes.length ?? 0;
  const targetRef = useRef<StyleTarget | null>(null);
  const mountedRef = useRef(true);
  const [presentation, setPresentation] = useState(() => {
    const owner = captureOwner(useEditorStore.getState(), layer);
    if (owner && layer.vector?.shapes.length && inContext(useEditorStore.getState(), layer.id)) {
      targetRef.current = { ...owner, ordinal: 0, shapeId: layer.vector.shapes[0]?.id, visit: 1, retired: false, pending: null };
    }
    return { generation: 1, refusal: '' };
  });
  const selectScene = useCallback((state: EditorState) => {
    const target = targetRef.current;
    if (target && !target.retired) {
      const pending = target.pending;
      let matches = inContext(state, target.layerId)
        && findLayerById(state.document?.layers, target.layerId)?.locked === target.locked;
      if (matches && pending) {
        const current = findLayerById(state.document?.layers, target.layerId);
        matches = state.documentReplacementEpoch === target.epoch && state.document?.id === target.document.deref()?.id;
        if (pending.document && state.document === target.document.deref()) matches = false;
        if (pending.history && state.history === target.history.deref()) matches = false;
        if (matches && state.document !== target.document.deref()) {
          matches = Boolean(current?.vector && exactFields(current.vector, askedIn(target.layer.deref(), current, pending.content.deref())));
          if (pending.document) matches = matches && state.document === pending.document.deref();
          else if (matches && state.document) pending.document = new WeakRef(state.document);
        }
        if (matches && state.history !== target.history.deref()) {
          if (pending.history) matches = state.history === pending.history.deref();
          else pending.history = new WeakRef(state.history);
        }
      } else if (matches) {
        matches = ownsScene(target, state);
      }
      if (!matches) target.retired = true;
    }
    return {
      epoch: state.documentReplacementEpoch, activeLayerId: state.activeLayerId, retired: target?.retired ?? false,
      available: inContext(state, layerId),
    };
  }, [layerId]);
  useEditorStore(useShallow(selectScene));

  useLayoutEffect(() => {
    mountedRef.current = true;
    // Strict effect replay reconnects only the initial, still-current scene.
    if (!targetRef.current) {
      const state = useEditorStore.getState();
      const liveLayer = findLayerById(state.document?.layers, layerId);
      const owner = liveLayer ? captureOwner(state, liveLayer) : null;
      if (owner && liveLayer?.vector?.shapes.length && inContext(state, layerId)) {
        targetRef.current = { ...owner, ordinal: 0, shapeId: liveLayer.vector.shapes[0]?.id, visit: 1, retired: false, pending: null };
      }
    }
    return () => { mountedRef.current = false; targetRef.current = null; };
  }, [layerId]);

  const scene = captureOwner(useEditorStore.getState(), layer);
  const target = targetRef.current;
  const current = target && !target.retired && ownsScene(target, useEditorStore.getState()) ? target : null;
  const visit = target?.visit ?? presentation.generation;
  const shape = current ? current.content.deref()?.shapes[current.ordinal] ?? null : null;

  const choose = (ordinal: number) => {
    if (!mountedRef.current || targetRef.current?.pending
      || (targetRef.current?.visit ?? presentation.generation) !== visit) return;
    const state = useEditorStore.getState();
    if (!scene || !ownsScene(scene, state) || !state.document || !Number.isInteger(ordinal)
      || ordinal < 0 || ordinal >= shapeCount) {
      setPresentation(previous => ({ ...previous, refusal: COPY.stale }));
      return;
    }
    const generation = Math.max(presentation.generation, targetRef.current?.visit ?? 0) + 1;
    targetRef.current = { ...scene, ordinal, shapeId: scene.content.deref()?.shapes[ordinal]?.id, visit: generation, retired: false, pending: null };
    if (!inContext(state, layerId)) targetRef.current.retired = true;
    setPresentation({ generation, refusal: inContext(state, layerId) ? '' : COPY.unavailable });
  };

  // Undo, a layer rename or any edit elsewhere retires the target. The same shape is taken up again: the only one, or
  // the one with the chosen shape's id. The new visit still drops every draft and open pick of the old one. A refused
  // or unconfirmed edit keeps its message instead.
  useLayoutEffect(() => {
    const state = useEditorStore.getState();
    const owner = targetRef.current;
    if (!owner?.retired || owner.pending || presentation.refusal !== '' || !inContext(state, layerId)) return;
    if (shapeCount === 1) { choose(0); return; }
    if (owner.epoch !== state.documentReplacementEpoch) return;
    const shapes = layer.vector?.shapes ?? [];
    // Two shapes with one id are not told apart by it, and then the person says which.
    const same = shapes.filter(({ id }) => id === owner.shapeId);
    if (same.length === 1) choose(shapes.indexOf(same[0]!));
  });

  // Retire input callbacks before a chooser pointer gesture can blur a draft.
  const abandonDrafts = (resetChooser = true) => {
    const owner = targetRef.current;
    if (!mountedRef.current || !owner || owner.retired || owner.pending || owner.visit !== visit) return;
    owner.visit += 1;
    setPresentation(previous => ({ ...previous, generation: resetChooser ? owner.visit : previous.generation }));
  };

  const apply = (patch: (shape: VectorShape) => void, label: string, gesture?: VectorStyleGesture) => {
    if (!mountedRef.current) return;
    const owner = targetRef.current;
    if (owner?.pending) return;
    const before = useEditorStore.getState();
    if (!owner || owner.retired || owner.visit !== visit || !ownsScene(owner, before)
      || !inContext(before, owner.layerId) || owner.locked) {
      // An abandoned input's late blur is inert, including its refusal UI.
      if (owner?.visit === visit) setPresentation(previous => ({ ...previous, refusal: owner.locked ? COPY.unavailable : COPY.stale }));
      return;
    }
    const content = owner.content.deref();
    if (!content?.shapes[owner.ordinal]) return;
    const next = cloneVectorContent(content);
    if (!exactFields(content, next, true)) {
      setPresentation(previous => ({ ...previous, refusal: COPY.preservation }));
      return;
    }
    patch(next.shapes[owner.ordinal]!);
    if (exactFields(content, next)) return;
    {
      const validated = validateVectorContent(next);
      if (!validated || !exactFields(next, validated)
        || content.shapes.some((shape, index) => index !== owner.ordinal && !exactFields(shape, validated.shapes[index], true))) {
        setPresentation(previous => ({ ...previous, refusal: COPY.preservation }));
        return;
      }
    }
    // Validation runs again inside the native action. No clone survives dispatch.
    // A coalesced tick replaces the gesture's previous row with a fresh command,
    // so the proof below still sees a command absent from the before stacks.
    const pending: NonNullable<StyleTarget['pending']> = { content: new WeakRef(next), document: null, history: null };
    owner.pending = pending;
    let threw = false;
    try {
      before.updateVectorContent(owner.layerId, next, label,
        gesture ? { coalesceKey: gesture.key, undoDocument: gesture.undoDocument } : undefined);
    } catch {
      threw = true;
    }
    if (!mountedRef.current || targetRef.current !== owner) {
      owner.pending = null;
      owner.retired = true;
      return;
    }
    const after = useEditorStore.getState();
    const afterLayer = findLayerById(after.document?.layers, owner.layerId);
    const command = commandPublishedForDocument(after.document);
    const proven = !threw && !owner.retired && after.document !== before.document
      && after.document === pending.document?.deref() && after.history === pending.history?.deref()
      && after.documentReplacementEpoch === owner.epoch && inContext(after, owner.layerId) && !afterLayer?.locked
      && command !== null && command.label === label && after.history.undoStack.includes(command)
      && !before.history.undoStack.includes(command) && !before.history.redoStack.includes(command)
      && exactFields(afterLayer?.vector, askedIn(owner.layer.deref(), afterLayer, next));
    owner.pending = null;
    // The store's memory guard has already said why it left the document alone. The shape stays chosen, with its drafts dropped.
    if (!threw && after.document === before.document && after.history === before.history
      && (after.documentByteAdmissionWarning !== before.documentByteAdmissionWarning
        || after.historyMemoryWarning !== before.historyMemoryWarning)) {
      owner.visit += 1;
      setPresentation({ generation: owner.visit, refusal: '' });
      return;
    }
    if (proven && after.document && afterLayer?.vector) {
      owner.document = new WeakRef(after.document);
      owner.history = new WeakRef(after.history);
      owner.layer = new WeakRef(afterLayer);
      owner.content = new WeakRef(afterLayer.vector);
      setPresentation(previous => ({ ...previous, refusal: '' }));
    } else {
      owner.retired = true;
      setPresentation(previous => ({ ...previous, refusal: threw ? COPY.unconfirmed : COPY.notConfirmed }));
    }
  };

  /**
   * Takes back this panel's own step. The change is ours, so the visit goes on: retiring it would rebuild the controls,
   * and the next arrow key would miss the dial and nudge the layer.
   */
  const takeBack = (pick: Parameters<typeof undoColorPick>[0]) => {
    const owner = targetRef.current;
    const before = useEditorStore.getState();
    const owned = owner !== null && !owner.retired && !owner.pending && owner.visit === visit && ownsScene(owner, before);
    undoColorPick(pick);
    const after = useEditorStore.getState();
    const restored = findLayerById(after.document?.layers, layerId);
    const scene = restored && after.document !== before.document ? captureOwner(after, restored) : null;
    if (owned && targetRef.current === owner && scene && scene.epoch === owner.epoch && scene.locked === owner.locked
      && scene.content.deref()?.shapes[owner.ordinal]) Object.assign(owner, scene, { retired: false });
  };

  return {
    shape, ordinal: current?.ordinal ?? null, visit,
    chooserVisit: (target?.retired ? 'retired-' : '') + presentation.generation.toString(),
    choose, abandonDrafts, apply, takeBack,
    refusal: presentation.refusal || (target?.retired ? COPY.stale : ''),
  };
}
