import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';

import type { Document } from '@/model/Document';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { activeLayerOf } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import {
  commandPublishedForDocument, commandPublishedForWitness, useEditorStore,
  type DocumentCommitWitness, type LayerResourceBridge,
} from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

type EditorState = ReturnType<typeof useEditorStore.getState>;

/**
 * A canvas press hands the canvas the keyboard without the keyboard focus ring.
 * The person used the pointer, and the `#canvas-workspace:focus-visible` frame
 * is for Skip to canvas and Esc in Ask. Chromium otherwise carries
 * :focus-visible over from the text field the press left. lib.dom does not list
 * `focusVisible` yet, so this widened constant passes it through.
 */
export const CANVAS_PRESS_FOCUS: FocusOptions & { readonly focusVisible: false } = {
  preventScroll: true,
  focusVisible: false,
};

export interface StraightPaintPreview {
  anchor: LocalPoint | null;
  endpoint: LocalPoint | null;
}

export interface StraightPaintGesturePort {
  prepare: (event: PointerEvent<HTMLElement>, point: LocalPoint) => LocalPoint | null;
  move: (event: PointerEvent<HTMLElement>, point: LocalPoint, painting: boolean) => void;
  publishing: (pointerId: number) => void;
  settle: (pointerId: number, witness: DocumentCommitWitness | null, endpoint: LocalPoint) => void;
  retire: () => boolean;
  leave: () => void;
  shift: (held: boolean) => void;
}

/**
 * Moves the next line's start to where a stroke ended, inside its own History
 * commit: a large layer saves after the release returns, so the finish call
 * cannot report it.
 */
export function trackLineStart(
  gesture: StraightPaintGesturePort | undefined,
  pointerId: number,
  session: Readonly<{ pointerId: number; lastRaw: LocalPoint }> | null,
  layer: Parameters<typeof sourceToDocumentPoint>[0] | undefined,
) {
  const endpoint = layer && session?.pointerId === pointerId ? sourceToDocumentPoint(layer, session.lastRaw) : null;
  let committed = false;
  return {
    commits: <Args extends unknown[], Witness extends DocumentCommitWitness | null>(commit: (...args: Args) => Witness) => (...args: Args): Witness => {
      committed = true;
      if (endpoint) gesture?.publishing(pointerId);
      const witness = commit(...args);
      if (endpoint) gesture?.settle(pointerId, witness, endpoint);
      return witness;
    },
    finished: (savePending: boolean) => {
      if (endpoint && !committed && !savePending) gesture?.settle(pointerId, null, endpoint);
    },
  };
}

interface Owner {
  source: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  bridge: WeakRef<LayerResourceBridge>;
  epoch: number;
  tool: EditorState['activeTool'];
  layerId: string;
  targetKind: 'layer' | 'mask';
  channels: string;
  tabId: string | null;
  width: number;
  height: number;
  dpr: number;
  anchor: LocalPoint | null;
  attempt: { pointerId: number; publishing: boolean; publication: WeakRef<Document> | null; history: WeakRef<HistoryState> | null } | null;
  cleanup: () => void;
}

/** Tools whose next Shift-click paints a straight line from the last stroke's end. */
export function drawsStraightLines(tool: EditorState['activeTool']): boolean {
  return tool === 'brush' || tool === 'pencil' || tool === 'eraser' || tool === 'dodgeBurn' || tool === 'sponge'
    || tool === 'clone' || tool === 'heal' || tool === 'blurSharpen' || tool === 'smudge';
}

function channels(state: EditorState): string {
  const target = state.channelTarget;
  return `${target.red}:${target.green}:${target.blue}:${target.alpha}`;
}

function ownerMatches(owner: Owner, state: EditorState, target: HTMLElement | null): boolean {
  const tabs = useDocumentTabsStore.getState();
  const layer = activeLayerOf(state.document);
  const kind = state.activeEditTarget?.layerId === layer?.id && state.activeEditTarget?.kind === 'mask'
    && layer?.hasMask ? 'mask' : 'layer';
  return !!state.document && state.documentReplacementEpoch === owner.epoch
    && state.resourceBridge === owner.bridge.deref()
    && state.activeTool === owner.tool && drawsStraightLines(state.activeTool)
    && layer?.id === owner.layerId && (kind === 'mask' || layer.type === 'raster') && !layer.locked && kind === owner.targetKind
    && channels(state) === owner.channels && !state.quickMaskActive && !state.hubOpen
    && !state.effectDraft && !state.opacityDraft && !state.automationDocumentIsolationActive
    && !state.compareEffectsEnabled && !state.compareEffectsPeek && !state.effectSoloTarget
    && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine
    && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
    && tabs.activeTabId === owner.tabId && state.canvasSize.width === owner.width
    && state.canvasSize.height === owner.height && state.canvasSize.dpr === owner.dpr
    && !!target && target.isConnected && !target.closest('[inert], [hidden], [aria-hidden="true"]')
    && target.getAttribute('aria-busy') !== 'true' && target.getClientRects().length > 0
    && !globalThis.document.hidden && globalThis.document.hasFocus();
}

/**
 * Retains document-coordinate paint endpoints without retaining drawable data.
 * A publication notification is only a candidate: settle requires the returned
 * native witness and the exact current command before advancing the anchor.
 * Weak source/history identities and scoped store/departure observations reject
 * away-and-back edits; camera and paint settings do not change endpoint ownership.
 * Native rasterization and backup ownership stay in useCanvasInteraction.
 */
export function useStraightPaintGesture(ports: {
  enabled: boolean;
  containerRef: { readonly current: HTMLElement | null };
  spacePressedRef: { readonly current: boolean };
  tabOperationBusyRef: { readonly current: boolean };
}) {
  const { containerRef, spacePressedRef, tabOperationBusyRef } = ports;
  const [preview, setPreview] = useState<StraightPaintPreview>({ anchor: null, endpoint: null });
  const ownerRef = useRef<Owner | null>(null);
  const lifecycleRef = useRef<{ mounted: boolean; enabled: boolean; point: LocalPoint | null }>({
    mounted: false, enabled: ports.enabled, point: null,
  });

  const retire = useCallback(() => {
    const owner = ownerRef.current;
    ownerRef.current = null;
    owner?.cleanup();
    lifecycleRef.current.point = null;
    if (lifecycleRef.current.mounted) setPreview(current => current.anchor === null && current.endpoint === null
      ? current : { anchor: null, endpoint: null });
    return owner !== null;
  }, []);

  useLayoutEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.mounted = true;
    return () => { lifecycle.mounted = false; retire(); };
  }, [retire]);
  useLayoutEffect(() => {
    lifecycleRef.current.enabled = ports.enabled;
    if (!ports.enabled) retire();
  }, [ports.enabled, retire]);

  const prepare = useCallback((event: PointerEvent<HTMLElement>, point: LocalPoint): LocalPoint | null => {
    if ((event.pointerType !== 'mouse' && event.pointerType !== 'pen') || event.button !== 0) {
      retire();
      return null;
    }
    let live = useEditorStore.getState();
    if (!lifecycleRef.current.mounted || !lifecycleRef.current.enabled || tabOperationBusyRef.current
      || !live.document || !drawsStraightLines(live.activeTool) || !Number.isFinite(point.x)
      || !Number.isFinite(point.y) || event.currentTarget !== containerRef.current) { retire(); return null; }
    // Paint owns keyboard modifiers only after native intake has settled any
    // inline text draft. Focus without scrolling before sampling live ownership.
    event.currentTarget.focus(CANVAS_PRESS_FOCUS);
    live = useEditorStore.getState();
    const layer = activeLayerOf(live.document);
    if (!live.document || !live.resourceBridge || !layer || !drawsStraightLines(live.activeTool)) { retire(); return null; }
    let owner = ownerRef.current;
    if (owner && (!ownerMatches(owner, live, containerRef.current) || live.document !== owner.source.deref()
      || live.history !== owner.history.deref())) { retire(); owner = null; }
    if (!owner) {
      owner = {
        source: new WeakRef(live.document), history: new WeakRef(live.history), bridge: new WeakRef(live.resourceBridge),
        epoch: live.documentReplacementEpoch, tool: live.activeTool, layerId: layer.id,
        targetKind: live.activeEditTarget?.layerId === layer.id && live.activeEditTarget.kind === 'mask'
          && layer.hasMask ? 'mask' : 'layer', channels: channels(live),
        tabId: useDocumentTabsStore.getState().activeTabId,
        width: live.canvasSize.width, height: live.canvasSize.height, dpr: live.canvasSize.dpr,
        anchor: null, attempt: null, cleanup: () => {},
      };
      if (!ownerMatches(owner, live, containerRef.current)) return null;
      ownerRef.current = owner;
      const captured = owner;
      const observe = () => {
        const current = useEditorStore.getState();
        if (ownerRef.current !== captured) return;
        if (!lifecycleRef.current.enabled || tabOperationBusyRef.current
          || !ownerMatches(captured, current, containerRef.current)) { retire(); return; }
        const attempt = captured.attempt;
        if (current.document === captured.source.deref() && current.history === captured.history.deref()) return;
        if (attempt?.publishing && !attempt.publication && current.document
          && current.document.id === captured.source.deref()?.id
          && current.document.revision === (captured.source.deref()?.revision ?? -1) + 1
          && current.document.layers === captured.source.deref()?.layers
          && current.document.selection === captured.source.deref()?.selection) {
          attempt.publication = new WeakRef(current.document);
          attempt.history = new WeakRef(current.history);
          return;
        }
        if (attempt?.publication?.deref() === current.document && attempt.history?.deref() === current.history) return;
        retire();
      };
      const unsubscribeEditor = useEditorStore.subscribe((current, previous) => {
        if (current.viewport !== previous.viewport) {
          lifecycleRef.current.point = null;
          if (lifecycleRef.current.mounted) setPreview(value => value.endpoint === null ? value : { ...value, endpoint: null });
        }
        observe();
      });
      const unsubscribeTabs = useDocumentTabsStore.subscribe(observe);
      const depart = (event: Event) => {
        if (event.type === 'visibilitychange' && !globalThis.document.hidden) return;
        if (ownerRef.current === captured) retire();
      };
      window.addEventListener('blur', depart);
      window.addEventListener('pagehide', depart);
      globalThis.document.addEventListener('visibilitychange', depart);
      captured.cleanup = () => {
        unsubscribeEditor();
        unsubscribeTabs();
        window.removeEventListener('blur', depart);
        window.removeEventListener('pagehide', depart);
        globalThis.document.removeEventListener('visibilitychange', depart);
      };
    }
    if (owner.attempt) { retire(); return null; }
    const anchor = event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey ? owner.anchor : null;
    owner.attempt = { pointerId: event.pointerId, publishing: false, publication: null, history: null };
    lifecycleRef.current.point = null;
    setPreview(current => current.anchor === null && current.endpoint === null
      ? current : { anchor: null, endpoint: null });
    return anchor;
  }, [containerRef, retire, tabOperationBusyRef]);

  const publishing = useCallback((pointerId: number) => {
    const owner = ownerRef.current;
    if (!owner || owner.attempt?.pointerId !== pointerId) return;
    const live = useEditorStore.getState();
    if (!ownerMatches(owner, live, containerRef.current) || tabOperationBusyRef.current
      || live.document !== owner.source.deref() || live.history !== owner.history.deref()) { retire(); return; }
    owner.attempt.publishing = true;
  }, [containerRef, retire, tabOperationBusyRef]);

  const settle = useCallback((pointerId: number, witness: DocumentCommitWitness | null, endpoint: LocalPoint) => {
    const owner = ownerRef.current;
    if (!owner || owner.attempt?.pointerId !== pointerId) return;
    const attempt = owner.attempt;
    const live = useEditorStore.getState();
    if (!witness) {
      owner.attempt = null;
      if (!owner.anchor || live.document !== owner.source.deref() || live.history !== owner.history.deref()) retire();
      return;
    }
    const command = commandPublishedForWitness(witness);
    if (!lifecycleRef.current.enabled || tabOperationBusyRef.current || !ownerMatches(owner, live, containerRef.current)
      || !attempt.publishing || !command || commandPublishedForDocument(live.document) !== command
      || live.history.undoStack[live.history.undoStack.length - 1] !== command
      || !live.document || live.document !== attempt.publication?.deref() || live.history !== attempt.history?.deref()
      || witness.documentId !== live.document.id || witness.revision !== live.document.revision
      || !Number.isFinite(endpoint.x) || !Number.isFinite(endpoint.y)
      || endpoint.x < 0 || endpoint.y < 0 || endpoint.x >= live.document.width || endpoint.y >= live.document.height) { retire(); return; }
    owner.source = new WeakRef(live.document);
    owner.history = new WeakRef(live.history);
    owner.anchor = { x: endpoint.x, y: endpoint.y };
    owner.attempt = null;
    setPreview({ anchor: owner.anchor, endpoint: null });
  }, [containerRef, retire, tabOperationBusyRef]);

  const shift = useCallback((held: boolean) => {
    const owner = ownerRef.current;
    if (!owner || owner.attempt) return;
    const live = useEditorStore.getState();
    if (!ownerMatches(owner, live, containerRef.current) || tabOperationBusyRef.current
      || live.document !== owner.source.deref() || live.history !== owner.history.deref()) { retire(); return; }
    const endpoint = held && !spacePressedRef.current && globalThis.document.activeElement === containerRef.current
      ? lifecycleRef.current.point : null;
    setPreview(current => current.anchor === owner.anchor && current.endpoint === endpoint
      ? current : { anchor: owner.anchor, endpoint });
  }, [containerRef, retire, spacePressedRef, tabOperationBusyRef]);

  const leave = useCallback(() => {
    lifecycleRef.current.point = null;
    if (lifecycleRef.current.mounted) setPreview(value => value.endpoint === null ? value : { ...value, endpoint: null });
  }, []);

  const move = useCallback((event: PointerEvent<HTMLElement>, point: LocalPoint, painting: boolean) => {
    if (painting || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) return;
    const live = useEditorStore.getState();
    lifecycleRef.current.point = live.document && point.x >= 0 && point.y >= 0
      && point.x < live.document.width && point.y < live.document.height
      && Number.isFinite(point.x) && Number.isFinite(point.y) ? { x: point.x, y: point.y } : null;
    shift(event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && event.buttons === 0);
  }, [shift]);

  const gesture = useMemo<StraightPaintGesturePort>(() => ({ prepare, move, publishing, settle, retire, leave, shift }),
    [prepare, move, publishing, settle, retire, leave, shift]);
  return { gesture, preview };
}
