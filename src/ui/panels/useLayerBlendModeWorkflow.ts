import { useLayoutEffect, useRef, useState } from 'react';

import type { Document } from '@/model/Document';
import type { BlendMode } from '@/model/types';
import { commandPublishedForDocument, normalizeLayerOperationIds, useEditorStore, type EditorState } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { LAYER_BLEND_MODE_WORKFLOW_COPY as COPY } from './layerBlendModeWorkflowCopy';
import {
  CANVAS_PREVIEW_ATTRIBUTES, captureLayerEditOwner, historyIsExactlyOneStepOn, isInUse, layerEditOwnerIsCurrent, sameIds,
  sameLayersChosen, type LayerEditOwner,
} from './layerEditOwner';

type State = EditorState;
const LABEL = 'Change blend mode';
const PRESENTATION_ATTRIBUTES = ['class', 'style', 'hidden', 'inert', 'data-narrow-panel-sheet'];
interface Visit {
  token: object;
  owner: LayerEditOwner | null;
  preview: CanvasActions['previewLayerBlendMode'];
  dispose: () => void;
  drain: () => void;
  dispatch: { mode: BlendMode; document: Document | null; history: HistoryState | null; foreign: boolean } | null;
}

function contextMatches(owner: LayerEditOwner, state: State): boolean {
  return sameLayersChosen(owner, state) && state.document?.activeLayerId === owner.activeId;
}
function successor(owner: LayerEditOwner, document: Document | null, mode: BlendMode): boolean {
  const before = owner.document.deref();
  if (!before || !document || document === before || document.revision !== before.revision + 1
    || document.layers.length !== before.layers.length) return false;
  const keys = Reflect.ownKeys(before);
  if (keys.length !== Reflect.ownKeys(document).length || !keys.every((key) => Object.hasOwn(document, key)
    && (key === 'layers' || key === 'revision' || Object.is(Reflect.get(before, key), Reflect.get(document, key))))) return false;
  const ids = new Set(owner.selectedIds);
  return before.layers.every((layer, index) => {
    const after = document.layers[index];
    if (!after) return false;
    if (!ids.has(layer.id) || layer.blendMode === mode) return after === layer;
    const fields = Reflect.ownKeys(layer);
    return after !== layer && after.blendMode === mode && fields.length === Reflect.ownKeys(after).length
      && fields.every((key) => Object.hasOwn(after, key)
        && (key === 'blendMode' || Object.is(Reflect.get(layer, key), Reflect.get(after, key))));
  });
}
/** A menu visit holds weak native owners and exact scalar property membership, never pixels. */
export function useLayerBlendModeWorkflow(actions: CanvasActions | null, filterKey: string) {
  const [presentation, setPresentation] = useState<{ open: boolean; message: string; token: object | null }>({ open: false, message: '', token: null });
  const visitRef = useRef<Visit | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const retire = (visit: Visit, message: string = COPY.retired) => {
    if (visitRef.current !== visit) return;
    if (visit.dispatch) {
      visit.dispatch.foreign = true;
      if (message === COPY.retired) message = COPY.uncertain;
    }
    visitRef.current = null;
    visit.owner = null;
    visit.dispatch = null;
    visit.dispose();
    visit.preview({ kind: 'end', token: visit.token });
    setPresentation({ open: false, message, token: null });
  };
  const open = (next: boolean) => {
    if (!next) {
      const visit = visitRef.current;
      if (visit && visit.token !== presentation.token) return;
      if (visit) retire(visit, '');
      else setPresentation((old) => old.open ? { ...old, open: false } : old);
      return;
    }
    if (visitRef.current) return;
    const state = useEditorStore.getState(), trigger = triggerRef.current;
    const { document } = state, owner = captureLayerEditOwner(state, ['setLayerBlendMode']);
    const ids = document && normalizeLayerOperationIds(document, state.selectedLayerIds, 'property');
    if (!actions || !trigger || !document || !owner || !ids || !isInUse(trigger)
      || !sameIds(ids, owner.selectedIds) || !ids.includes(owner.activeId)
      || document.layers.some((layer) => ids.includes(layer.id) && layer.type === 'adjustment')) {
      setPresentation({ open: false, message: COPY.refused, token: null });
      return;
    }
    const visit: Visit = { token: {}, owner, preview: actions.previewLayerBlendMode, dispose: () => {}, drain: () => {}, dispatch: null };
    visitRef.current = visit;
    const dom = trigger.ownerDocument, view = dom.defaultView;
    const ancestors: HTMLElement[] = [];
    for (let node: HTMLElement | null = trigger; node && node !== dom.body; node = node.parentElement) ancestors.push(node);
    const canvas = dom.getElementById('canvas-workspace');
    const ownsSurface = (surface: Element) => surface.contains(trigger) || surface.id === trigger.getAttribute('aria-controls');
    const livePresentation = () => isInUse(trigger) && dom.visibilityState === 'visible' && dom.hasFocus()
      && !CANVAS_PREVIEW_ATTRIBUTES.some((name) => canvas?.getAttribute(name) === 'true')
      && [...dom.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].every(ownsSurface);
    const depart = () => retire(visit);
    const process = (records: MutationRecord[]) => {
      if (visitRef.current !== visit) return;
      if (!livePresentation() || records.some((record) => {
        if (record.type === 'childList') return [...record.removedNodes].some((node) => node === canvas || node.contains(trigger));
        return record.type === 'attributes' && (
          ancestors.includes(record.target as HTMLElement) && PRESENTATION_ATTRIBUTES.includes(record.attributeName ?? '')
          || record.target === canvas && record.oldValue === 'true'
          || record.attributeName === 'data-state' && record.oldValue === 'open'
            && record.target instanceof Element && record.target.getAttribute('data-gimpshop-focus-layer') === 'true'
            && !ownsSurface(record.target));
      })) depart();
    };
    const observer = new MutationObserver(process);
    for (const node of ancestors) observer.observe(node, { attributes: true, attributeOldValue: true,
      attributeFilter: PRESENTATION_ATTRIBUTES });
    observer.observe(dom.body, { childList: true, subtree: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['data-state', 'data-gimpshop-focus-layer'] });
    if (canvas) observer.observe(canvas, { attributes: true, attributeOldValue: true, attributeFilter: CANVAS_PREVIEW_ATTRIBUTES });
    const unsubscribe = useEditorStore.subscribe((nextState, previous) => {
      if (visitRef.current !== visit || !visit.owner) return;
      const dispatch = visit.dispatch;
      if (!dispatch) {
        if (!layerEditOwnerIsCurrent(owner, previous) || !layerEditOwnerIsCurrent(owner, nextState) || !layerEditOwnerIsCurrent(owner, useEditorStore.getState())) depart();
        return;
      }
      const live = useEditorStore.getState();
      if (live !== nextState || !contextMatches(owner, previous) || !contextMatches(owner, nextState)) dispatch.foreign = true;
      if (!dispatch.document && nextState.document !== previous.document) {
        if (!layerEditOwnerIsCurrent(owner, previous) || nextState.history !== owner.history.deref() || !successor(owner, nextState.document, dispatch.mode)) dispatch.foreign = true;
        dispatch.document = nextState.document;
      } else if (nextState.document !== (dispatch.document ?? owner.document.deref())) dispatch.foreign = true;
      if (nextState.history !== previous.history) {
        if (!dispatch.document || dispatch.history || previous.history !== owner.history.deref() || !historyIsExactlyOneStepOn(owner, nextState.history, LABEL)) dispatch.foreign = true;
        dispatch.history = nextState.history;
      }
    });
    dom.addEventListener('visibilitychange', depart);
    view?.addEventListener('blur', depart);
    view?.addEventListener('pagehide', depart);
    visit.drain = () => process(observer.takeRecords());
    visit.dispose = () => {
      observer.disconnect(); unsubscribe();
      dom.removeEventListener('visibilitychange', depart);
      view?.removeEventListener('blur', depart); view?.removeEventListener('pagehide', depart);
    };
    if (!livePresentation() || !visit.preview({ kind: 'begin', token: visit.token, document,
      epoch: owner.epoch, layerIds: owner.selectedIds, onRetire: depart })) { retire(visit, COPY.refused); return; }
    setPresentation({ open: true, message: '', token: visit.token });
  };
  const preview = (mode: BlendMode | null) => {
    const visit = visitRef.current;
    if (!visit || visit.token !== presentation.token || visit.dispatch) return;
    visit.drain();
    if (visitRef.current !== visit) return;
    if (!layerEditOwnerIsCurrent(visit.owner, useEditorStore.getState())
      || !visit.preview({ kind: 'show', token: visit.token, blendMode: mode })) retire(visit);
  };
  const apply = (mode: BlendMode) => {
    const visit = visitRef.current;
    if (!visit || visit.token !== presentation.token || visit.dispatch || !visit.owner) return;
    visit.drain();
    const owner = visit.owner, before = useEditorStore.getState();
    if (!owner || visitRef.current !== visit || !layerEditOwnerIsCurrent(owner, before)
      || !visit.preview({ kind: 'current', token: visit.token })) { retire(visit); return; }
    if (before.document?.layers.every((layer) => !owner.selectedIds.includes(layer.id) || layer.blendMode === mode)) { retire(visit, ''); return; }
    try { before.assertDocumentTransitionIdle(); before.assertDocumentMutationAuthority(); }
    catch { retire(visit, COPY.refused); return; }
    visit.drain();
    if (visitRef.current !== visit || visit.owner !== owner || !layerEditOwnerIsCurrent(owner, useEditorStore.getState())) { retire(visit); return; }
    const dispatch = { mode, document: null as Document | null, history: null as HistoryState | null, foreign: false };
    visit.dispatch = dispatch;
    if (!visit.preview({ kind: 'end', token: visit.token })) { retire(visit, COPY.refused); return; }
    try { before.setLayerBlendMode(owner.activeId, mode); }
    catch { /* Native publication may precede a subscriber exception; inspect the exact successor. */ }
    const after = useEditorStore.getState();
    const confirmed = visitRef.current === visit && !dispatch.foreign && contextMatches(owner, after) && successor(owner, after.document, mode)
      && dispatch.document === after.document && dispatch.history === after.history && historyIsExactlyOneStepOn(owner, after.history, LABEL)
      && commandPublishedForDocument(after.document) === after.history.undoStack.at(-1);
    retire(visit, confirmed ? '' : layerEditOwnerIsCurrent(owner, after) ? COPY.refused : COPY.uncertain);
  };

  // The canvas registry is a live proxy that is republished whenever tab state
  // changes, including each idle tab-thumbnail capture after an edit, so its
  // identity is not ownership. A visit holds only the preview port: retiring on
  // the proxy shut an open menu a moment after any edit.
  const previewPort = actions?.previewLayerBlendMode ?? null;
  useLayoutEffect(() => {
    const visit = visitRef.current;
    if (visit) retire(visit);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a replaced preview port or filter visit retires ownership; render callback identity is irrelevant.
  }, [previewPort, filterKey]);
  useLayoutEffect(() => () => {
    const visit = visitRef.current;
    visitRef.current = null;
    if (visit) { visit.owner = null; visit.dispose(); visit.preview({ kind: 'end', token: visit.token }); }
  }, []);
  return { open: presentation.open, message: presentation.message, triggerRef, onOpenChange: open, preview, apply };
}
