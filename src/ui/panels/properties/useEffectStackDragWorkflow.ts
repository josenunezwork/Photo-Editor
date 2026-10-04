import { useCallback, useLayoutEffect, useRef, useState, type DragEvent, type MutableRefObject, type RefObject } from 'react';

import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { effectStackResults, inspectorNumericDraftActive } from './effectStackBrowserModel';
import {
  captureEffectStackDrag, effectStackDragDestination, effectStackDragOwnsState,
  type EffectStackDragDestination, type EffectStackDragOwner,
} from './effectStackDragModel';
import { EFFECT_WORKSPACE_COPY, effectDragDestinationText } from './effectWorkspaceCopy';

const EFFECT_DRAG_MIME = 'application/x-gimpshop-owned-effect-drag';
type EditorState = ReturnType<typeof useEditorStore.getState>;

interface DragContext {
  readonly active: boolean;
  readonly documentId: string | null;
  readonly layerId: string | null;
  readonly selectedNodeId: string | null;
  readonly query: string;
  readonly sectionRef: RefObject<HTMLDivElement>;
  readonly admit: () => boolean;
  readonly reportDrag: (message: string) => void;
  readonly reorder: (owner: EffectStackDragOwner, destination: EffectStackDragDestination, presented: () => boolean) => void;
}

interface Gesture {
  readonly owner: EffectStackDragOwner;
  readonly panel: WeakRef<HTMLDivElement>;
  readonly source: WeakRef<HTMLElement>;
  readonly selectedNodeId: string | null;
  departed: boolean;
}

interface Observation {
  readonly drawer: Element | null;
  readonly observer: MutationObserver | null;
  readonly stop: () => void;
  readonly gesture?: Gesture;
}

interface Presentation {
  readonly sourceId: string | null;
  readonly destination: EffectStackDragDestination | null;
  readonly message: string;
}

const EMPTY_PRESENTATION: Presentation = { sourceId: null, destination: null, message: '' };

function drawerVisible(drawer: Element | null): boolean {
  return drawer === null || (drawer.getAttribute('data-narrow-panel-sheet') === 'open'
    && drawer.getAttribute('aria-hidden') !== 'true');
}

function drawerDeparted(drawer: Element | null, records: MutationRecord[]): boolean {
  return !drawerVisible(drawer) || records.some((record) => record.target === drawer
    && ((record.attributeName === 'data-narrow-panel-sheet' && record.oldValue === 'closed')
      || (record.attributeName === 'aria-hidden' && record.oldValue === 'true')));
}

function panelVisible(panel: HTMLDivElement): boolean {
  if (!panel.isConnected || panel.ownerDocument !== globalThis.document
    || globalThis.document.visibilityState !== 'visible' || inspectorNumericDraftActive(panel)) return false;
  for (let ancestor: HTMLElement | null = panel; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.hidden || ancestor.hasAttribute('inert') || ancestor.getAttribute('aria-hidden') === 'true') return false;
  }
  return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every((surface) => surface.contains(panel));
}

function rowOwned(panel: HTMLDivElement, row: HTMLElement, nodeId: string): boolean {
  return row.isConnected && panel.contains(row) && row.dataset.effectDragId === nodeId;
}

function hasPayload(transfer: DataTransfer): boolean {
  const types = Array.from(transfer.types);
  return types.includes(EFFECT_DRAG_MIME) && !types.includes('Files');
}

export function effectRowDropPosition(event: DragEvent<HTMLElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY - rect.top < rect.height / 2 ? 'above' as const : 'below' as const;
}

/** Draft settlement may publish a document, but never transfer the initiating selection or panel visit. */
function admissionContextMatches(before: EditorState, next: EditorState): boolean {
  return before.document?.id === next.document?.id && before.documentReplacementEpoch === next.documentReplacementEpoch
    && before.activeLayerId === next.activeLayerId && before.selectedEffectId === next.selectedEffectId
    && before.selectedLayerIds.length === next.selectedLayerIds.length
    && before.selectedLayerIds.every((id, index) => id === next.selectedLayerIds[index])
    && before.activeEditTarget?.kind === next.activeEditTarget?.kind && before.activeEditTarget?.layerId === next.activeEditTarget?.layerId
    && before.hubOpen === next.hubOpen && before.zenMode === next.zenMode && before.showPanels === next.showPanels
    && before.experienceMode === next.experienceMode && before.activeEssentialPanel === next.activeEssentialPanel
    && before.collapsedPanels.properties === next.collapsedPanels.properties;
}

/** Keep the strong draft baseline inside synchronous admission, outside drag-lifetime listener closures. */
function settleDragAdmission(
  context: DragContext, observationRef: MutableRefObject<Observation | null>, stopObservation: () => void,
): 'admitted' | 'refused' | 'interrupted' {
  const before = useEditorStore.getState();
  if (before.document?.id !== context.documentId || before.activeLayerId !== context.layerId) return 'interrupted';
  let interrupted = false;
  const drawer = context.sectionRef.current?.closest('[data-narrow-panel-sheet]') ?? null;
  const observer = drawer ? new MutationObserver((records) => {
    if (drawerDeparted(drawer, records)) interrupted = true;
  }) : null;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (!admissionContextMatches(before, previous) || !admissionContextMatches(before, next)
      || !admissionContextMatches(before, useEditorStore.getState())) interrupted = true;
  });
  observationRef.current = { drawer, observer, stop: unsubscribe };
  try {
    if (drawer && observer) observer.observe(drawer, {
      attributes: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'], attributeOldValue: true,
    });
    if (!context.admit()) return 'refused';
    interrupted ||= drawerDeparted(drawer, observer?.takeRecords() ?? []);
    return interrupted || !admissionContextMatches(before, useEditorStore.getState()) ? 'interrupted' : 'admitted';
  } finally {
    stopObservation();
  }
}

/** One originating stack owns a drag until departure or consumption; retirement never recaptures it. */
export function useEffectStackDragWorkflow(context: DragContext) {
  const contextRef = useRef(context);
  contextRef.current = context;
  const gestureRef = useRef<Gesture | null>(null);
  const observationRef = useRef<Observation | null>(null);
  const [presentation, setPresentation] = useState<Presentation>(EMPTY_PRESENTATION);

  const stopObservation = useCallback(() => {
    const observation = observationRef.current;
    observationRef.current = null;
    observation?.observer?.disconnect();
    observation?.stop();
  }, []);

  const retire = useCallback((message: string = EFFECT_WORKSPACE_COPY.dragRetired) => {
    if (!gestureRef.current) return;
    gestureRef.current.departed = true;
    gestureRef.current = null;
    stopObservation();
    setPresentation(EMPTY_PRESENTATION);
    contextRef.current.reportDrag(message);
  }, [stopObservation]);

  const presented = useCallback((gesture: Gesture): boolean => {
    const current = contextRef.current;
    const panel = gesture.panel.deref();
    const source = gesture.source.deref();
    const observation = observationRef.current;
    if (drawerDeparted(observation?.drawer ?? panel?.closest('[data-narrow-panel-sheet]') ?? null,
      observation?.observer?.takeRecords() ?? [])) gesture.departed = true;
    // Without an explicit selection, native reorder also changes the first-row editor fallback.
    const available = !gesture.departed && current.active && current.query.length === 0 && current.documentId === gesture.owner.documentId
      && current.layerId === gesture.owner.layerId
      && (current.selectedNodeId === gesture.selectedNodeId
        || (gestureRef.current !== gesture && gesture.owner.selectedEffectId === null))
      && panel !== undefined && panel === current.sectionRef.current && source !== undefined
      && rowOwned(panel, source, gesture.owner.sourceId) && panelVisible(panel);
    if (!available) gesture.departed = true;
    return available;
  }, []);

  const observeDrawer = useCallback((records: MutationRecord[]) => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    const drawer = observationRef.current?.drawer ?? null;
    // Old values retain an intervening departure even if the drawer reopens before delivery.
    if (drawerDeparted(drawer, records) || !presented(gesture)) retire();
  }, [presented, retire]);

  const currentGesture = useCallback(() => {
    if (!gestureRef.current) return null;
    observeDrawer(observationRef.current?.observer?.takeRecords() ?? []);
    const gesture = gestureRef.current;
    if (!gesture) return null;
    if (!presented(gesture) || !effectStackDragOwnsState(gesture.owner, useEditorStore.getState())) {
      retire();
      return null;
    }
    return gesture;
  }, [observeDrawer, presented, retire]);

  useLayoutEffect(() => { currentGesture(); });
  useLayoutEffect(() => () => {
    if (gestureRef.current) gestureRef.current.departed = true;
    if (observationRef.current?.gesture) observationRef.current.gesture.departed = true;
    gestureRef.current = null;
    stopObservation();
  }, [stopObservation]);

  const start = useCallback((event: DragEvent<HTMLElement>, sourceId: string) => {
    if (observationRef.current && !gestureRef.current) { event.preventDefault(); return; }
    retire(EFFECT_WORKSPACE_COPY.dragCanceled);
    const before = contextRef.current;
    const beforeState = useEditorStore.getState();
    if (!before.active || before.query.length > 0 || beforeState.document?.id !== before.documentId
      || beforeState.activeLayerId !== before.layerId) {
      event.preventDefault();
      return;
    }
    try {
      const admission = settleDragAdmission(before, observationRef, stopObservation);
      if (admission === 'refused') { event.preventDefault(); return; }
      const state = useEditorStore.getState();
      const current = contextRef.current;
      const panel = current.sectionRef.current;
      const owner = captureEffectStackDrag(state, sourceId);
      if (admission !== 'admitted' || !owner || !panel || !current.active || current.query.length > 0
        || current.documentId !== before.documentId || current.layerId !== before.layerId
        || owner.documentId !== before.documentId || owner.layerId !== before.layerId
        || !rowOwned(panel, event.currentTarget, sourceId) || !panelVisible(panel)
        || !drawerVisible(panel.closest('[data-narrow-panel-sheet]'))) {
        event.preventDefault();
        setPresentation(EMPTY_PRESENTATION);
        current.reportDrag(EFFECT_WORKSPACE_COPY.dragUnavailable);
        return;
      }
      const gesture: Gesture = {
        owner, panel: new WeakRef(panel), source: new WeakRef(event.currentTarget), selectedNodeId: current.selectedNodeId, departed: false,
      };
      gestureRef.current = gesture;
      const cancel = () => { gesture.departed = true; retire(EFFECT_WORKSPACE_COPY.dragCanceled); };
      const keydown = (native: globalThis.KeyboardEvent) => { if (native.key === 'Escape') cancel(); };
      const visibility = () => { if (globalThis.document.visibilityState !== 'visible') cancel(); };
      const leaveWindow = (native: globalThis.DragEvent) => {
        if (native.relatedTarget === null && (native.clientX <= 0 || native.clientY <= 0
          || native.clientX >= window.innerWidth || native.clientY >= window.innerHeight)) cancel();
      };
      const drawer = panel.closest('[data-narrow-panel-sheet]');
      const observer = drawer ? new MutationObserver(observeDrawer) : null;
      const unsubscribe = useEditorStore.subscribe((next, previous) => {
        if (gestureRef.current !== gesture) return;
        if (!effectStackDragOwnsState(owner, previous) || !effectStackDragOwnsState(owner, next)
          || !effectStackDragOwnsState(owner, useEditorStore.getState()) || !presented(gesture)) retire();
      });
      observationRef.current = { drawer, observer, gesture, stop: () => {
        unsubscribe();
        globalThis.document.removeEventListener('keydown', keydown, true);
        globalThis.document.removeEventListener('visibilitychange', visibility);
        globalThis.document.removeEventListener('dragend', cancel);
        globalThis.document.removeEventListener('drop', cancel);
        globalThis.document.removeEventListener('dragstart', cancel, true);
        window.removeEventListener('blur', cancel);
        window.removeEventListener('pagehide', cancel);
        window.removeEventListener('dragleave', leaveWindow);
      } };
      if (drawer && observer) observer.observe(drawer, {
        attributes: true, attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'], attributeOldValue: true,
      });
      globalThis.document.addEventListener('keydown', keydown, true);
      globalThis.document.addEventListener('visibilitychange', visibility);
      globalThis.document.addEventListener('dragend', cancel);
      globalThis.document.addEventListener('drop', cancel);
      globalThis.document.addEventListener('dragstart', cancel, true);
      window.addEventListener('blur', cancel);
      window.addEventListener('pagehide', cancel);
      window.addEventListener('dragleave', leaveWindow);
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(EFFECT_DRAG_MIME, owner.token);
      if (currentGesture() !== gesture) { event.preventDefault(); return; }
      setPresentation({ ...EMPTY_PRESENTATION, sourceId });
    } catch {
      event.preventDefault();
      retire(EFFECT_WORKSPACE_COPY.dragUnconfirmed);
      setPresentation(EMPTY_PRESENTATION);
      contextRef.current.reportDrag(EFFECT_WORKSPACE_COPY.dragUnconfirmed);
    }
  }, [currentGesture, observeDrawer, presented, retire, stopObservation]);

  const over = useCallback((event: DragEvent<HTMLElement>, targetId: string) => {
    const gesture = currentGesture();
    const panel = gesture?.panel.deref();
    const destination = gesture && panel && hasPayload(event.dataTransfer) && rowOwned(panel, event.currentTarget, targetId)
      ? effectStackDragDestination(gesture.owner, useEditorStore.getState(), targetId, effectRowDropPosition(event)) : null;
    if (!gesture) return;
    if (!destination) {
      setPresentation((previous) => gestureRef.current === gesture && previous.destination
        ? { ...previous, destination: null, message: '' } : previous);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const effects = findLayerById(useEditorStore.getState().document?.layers, gesture.owner.layerId)?.effects ?? [];
    const sourceId = gesture.owner.sourceId;
    const source = effects.find((node) => node.id === sourceId);
    const label = source ? effectStackResults([source], '')[0]?.label ?? source.type : sourceId;
    const total = effects.length;
    setPresentation((previous) => gestureRef.current !== gesture || (previous.destination?.nodeId === destination.nodeId
      && previous.destination.position === destination.position) ? previous
      : { sourceId, destination, message: effectDragDestinationText(label, destination.index + 1, total) });
  }, [currentGesture]);

  const drop = useCallback((event: DragEvent<HTMLElement>, targetId: string) => {
    const gesture = currentGesture();
    if (!gesture) return;
    const panel = gesture.panel.deref();
    let owned = false;
    try { owned = hasPayload(event.dataTransfer) && event.dataTransfer.getData(EFFECT_DRAG_MIME) === gesture.owner.token; } catch { /* Unreadable payload grants no reorder. */ }
    if (!owned || !panel || !rowOwned(panel, event.currentTarget, targetId)) {
      retire(EFFECT_WORKSPACE_COPY.dragUnavailable);
      return;
    }
    event.preventDefault();
    const destination = effectStackDragDestination(gesture.owner, useEditorStore.getState(), targetId, effectRowDropPosition(event));
    // Consumption prevents replay; drawer evidence remains live through synchronous native publication.
    gestureRef.current = null;
    setPresentation(EMPTY_PRESENTATION);
    try {
      if (destination) contextRef.current.reorder(gesture.owner, destination, () => presented(gesture));
    } finally {
      stopObservation();
    }
  }, [currentGesture, presented, retire, stopObservation]);

  const leave = useCallback((event: DragEvent<HTMLElement>, targetId: string) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    const gesture = currentGesture();
    if (!gesture) return;
    setPresentation((previous) => gestureRef.current === gesture && previous.destination?.nodeId === targetId
      ? { ...previous, destination: null, message: '' } : previous);
  }, [currentGesture]);

  return { ...presentation, start, over, drop, leave, end: () => retire(EFFECT_WORKSPACE_COPY.dragCanceled) };
}
