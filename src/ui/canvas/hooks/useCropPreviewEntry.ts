import { useLayoutEffect, useRef, type MutableRefObject } from 'react';

import { refitCropRect, rememberCutPhoto, sessionCropRatio, sessionCropRect, useCropSession } from '@/tools/cropSession';
import type { Compositor } from '@/engine/Compositor';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { replayViewportGlide, VIEWPORT_GLIDE_MS } from '@/lib/shell/viewportGlide';
import type { RectShape } from '@/lib/rect';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import type { CropPreviewCompletion } from '@/ui/canvas/overlay/CropActionStrip';
import { hitCropTarget, rectHasArea } from '@/ui/canvas/geometry/rectTransform';

import type { CanvasInteractionState } from './useCanvasInteractionState';
import type { CanvasInteraction, RectInteraction } from './interactionTypes';
import { cropPreviewEntryCopy as COPY } from './cropPreviewEntryCopy';

interface Ports {
  document: Document | null;
  state: CanvasInteractionState;
  containerRef: MutableRefObject<HTMLElement | null>;
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  compositorRef: MutableRefObject<Compositor | null>;
  completionRef: MutableRefObject<CropPreviewCompletion | null>;
  otherWorkIsActive: () => boolean;
  showToast: (message: string, kind: 'info' | 'refused') => void;
}

interface Entry {
  source: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  bridge: WeakRef<NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']>>;
  canvas: WeakRef<HTMLCanvasElement>;
  interaction: WeakRef<NonNullable<CanvasInteraction>>;
  opener: WeakRef<HTMLElement> | null;
  epoch: number;
  revision: number;
  tabId: string | null;
  reset: boolean;
  pendingFocus: boolean;
  retired: boolean;
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

/** Whether a crop to `rect` would leave the photo as it is. */
export function cropCoversPhoto(rect: RectShape, photo: { width: number; height: number }, angle = 0, tip = 0): boolean {
  return !angle && !tip && near(rect.x, 0) && near(rect.y, 0) && near(rect.w, photo.width) && near(rect.h, photo.height);
}

/**
 * What a press at `point` would do; null, outside the box, turns the photo. A box round the whole photo has nowhere to
 * move, so a drag inside it draws a new one, and `redraw` (Command or Control held) draws one from anywhere.
 */
export function cropTargetAt(rect: RectShape, point: { x: number; y: number }, zoom: number, photo: { width: number; height: number }, angle = 0, redraw = false, tip = 0) {
  if (redraw) return 'draw';
  const target = hitCropTarget(rect, point, zoom);
  return target === 'move' && cropCoversPhoto(rect, photo, angle, tip) ? 'draw' : target;
}

/**
 * Whether this is still the frame Crop starts with: the whole photo, or as much of it as the ratio allows, unturned
 * and not held. It holds nothing the person made, so it must not count as an unfinished edit: Save, tab switches and
 * Rotate would wait on it, and Undo would take it away instead of the last edit.
 */
export function cropFrameAtRest(live: CanvasInteraction, photo = useEditorStore.getState().document): boolean {
  if (live?.type !== 'crop' || live.angle || live.tip || live.drag || live.turn || live.turning || live.horizon) return false;
  if (!photo) return false;
  const start = sessionCropRect(useEditorStore.getState().toolOptions.cropAspectRatio, photo);
  return near(live.rect.x, start.x) && near(live.rect.y, start.y) && near(live.rect.w, start.w) && near(live.rect.h, start.h);
}

/** An unturned crop interaction round `rect` that nobody holds. */
function cropFrame(rect: RectShape): RectInteraction {
  return {
    type: 'crop',
    constrain: useCropSession.getState().constrain,
    start: { x: rect.x, y: rect.y },
    current: { x: rect.x + rect.w, y: rect.y + rect.h },
    rect: { ...rect },
  };
}

function visible(node: HTMLElement): boolean {
  return node.isConnected && !node.closest('[inert], [hidden], [aria-hidden="true"]')
    && node.getClientRects().length > 0;
}

/**
 * Human entry seeds the existing Crop interaction without acquiring a pointer
 * or execution capability. Picking Crop starts its frame at once and without a
 * word; `start` is a person's choice of ratio, selection or Reset.
 * The weak source witness belongs only to an entry made by `start`;
 * native drawn previews keep their existing lifecycle and completion rules.
 * CropActionStrip owns field drafts and useCanvasInteraction owns crop geometry.
 */
export function useCropPreviewEntry(ports: Ports) {
  useEditorStore((state) => state.resourceBridge);
  // Always read the latest rendered ports so callers that capture `start` before an edit or Undo never see a stale document.
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const entryRef = useRef<Entry | null>(null);
  /** The frame at rest as last painted. When it stops being one untouched, the photo or the ratio changed under it. */
  const restingRef = useRef<CanvasInteraction>(null);
  const viewRef = useRef(useEditorStore.getState().viewport);
  /** The applied crop whose result is still gliding to its place. */
  const landingRef = useRef<RectInteraction['applying']>(undefined);
  /** Frame handed to `setInteraction` by `start` before the tool-switch render commits; keeps `drawHorizon` from being replaced by a plain resting frame. */
  const pendingStartRef = useRef<RectInteraction | null>(null);

  const eligible = (entering = true): boolean => {
    const currentPorts = portsRef.current;
    const live = useEditorStore.getState(), tabs = useDocumentTabsStore.getState();
    const workspace = currentPorts.containerRef.current, canvas = currentPorts.canvasRef.current;
    const compositor = currentPorts.compositorRef.current, state = currentPorts.state;
    const activeTab = entering ? tabs.tabs.find((tab) => tab.id === tabs.activeTabId) : null;
    try { live.assertDocumentTransitionIdle(); live.assertDocumentMutationAuthority(); } catch { return false; }
    return !!live.document && live.document === currentPorts.document && live.document.revision >= 0
      && live.activeTool === 'crop' && !live.hubOpen && !!live.resourceBridge
      && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
      && !live.studioPublicationTransitionQuarantine && !live.opacityDraft && !live.effectDraft
      && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
      && (!entering || (!!activeTab?.session && activeTab.session.document === live.document
        && activeTab.session.history === live.history))
      && !useCreativeStudioLayoutStore.getState().open
      && !!workspace && visible(workspace) && workspace.getAttribute('aria-busy') !== 'true'
      && !!canvas && visible(canvas) && canvas.width > 0 && canvas.height > 0
      && !!compositor && !compositor.isContextLost() && !currentPorts.otherWorkIsActive()
      && (!entering || (!state.panRef.current && !state.pinchRef.current && !state.spacePressedRef.current
        && state.touchPointersRef.current.size === 0 && state.touchGesturePointerIdsRef.current.size === 0
        && !state.strokeRef.current && !state.quickMaskStrokeRef.current && !state.cloneRef.current
        && !state.convolveRef.current && !state.smudgeRef.current && !state.liquifyRef.current
        && !state.moveRef.current && !state.guideDragRef.current && !state.layerPicker))
      && (state.interactionRef.current === null
        || (state.interactionRef.current.type === 'crop' && (!entering || !state.interactionRef.current.drag)));
  };

  const sourceMatches = (entry: Entry): boolean => {
    const currentPorts = portsRef.current;
    const live = useEditorStore.getState();
    return live.document === entry.source.deref() && !!live.document
      && live.document.revision === entry.revision && live.history === entry.history.deref()
      && live.resourceBridge === entry.bridge.deref() && !!live.resourceBridge
      && currentPorts.canvasRef.current === entry.canvas.deref() && !!currentPorts.canvasRef.current
      && live.documentReplacementEpoch === entry.epoch
      && useDocumentTabsStore.getState().activeTabId === entry.tabId;
  };

  const retire = (entry: Entry) => {
    const currentPorts = portsRef.current;
    entry.retired = true;
    entry.pendingFocus = false;
    entry.opener = null;
    pendingStartRef.current = null;
    const owned = currentPorts.state.interactionRef.current === entry.interaction.deref();
    if (owned) {
      currentPorts.state.interactionRef.current = null;
      currentPorts.state.setInteraction(null);
    }
    const live = useEditorStore.getState();
    const reopens = owned && live.activeTool === 'crop' && !!live.document
      && !fullResolutionBlockReason(live.document.id) && eligible();
    currentPorts.showToast(reopens ? COPY.reset : owned ? COPY.ended : COPY.retired, 'info');
  };

  const current = (): boolean => {
    const currentPorts = portsRef.current;
    const entry = entryRef.current;
    if (!entry) return true;
    if (!currentPorts.state.interactionRef.current || currentPorts.state.interactionRef.current.type !== 'crop') {
      entryRef.current = null;
      return true;
    }
    if (entry.retired) return false;
    // On the way to another photo the box is not ended: useCropPutAway keeps it for this one.
    const tabs = useDocumentTabsStore.getState();
    if (tabs.busy || tabs.transitioning || useEditorStore.getState().hubOpen) return false;
    if (tabs.activeTabId !== entry.tabId) { entryRef.current = null; return false; }
    // This runs before useCropPutAway, which keeps the box for the way back: ending it here would lose it.
    if (useEditorStore.getState().activeTool !== 'crop') { entryRef.current = null; return true; }
    const sameSource = sourceMatches(entry);
    if (!sameSource || !eligible(false)) {
      const workspace = currentPorts.containerRef.current, canvas = currentPorts.canvasRef.current;
      // An open menu or popover makes the workspace inert without changing the photo: wait until it closes.
      if (sameSource && (!workspace || !visible(workspace) || !canvas || !visible(canvas))) return false;
      if (cropFrameAtRest(currentPorts.state.interactionRef.current, entry.source.deref() ?? undefined)) {
        entryRef.current = null;
        if (!sameSource) {
          currentPorts.state.interactionRef.current = null;
          currentPorts.state.setInteraction(null);
        }
        return sameSource;
      }
      retire(entry);
      return false;
    }
    return true;
  };

  const focus = (entry: Entry): boolean => {
    const currentPorts = portsRef.current;
    if (!entry.pendingFocus || entry.retired || !sourceMatches(entry) || !eligible()) return false;
    const active = globalThis.document.activeElement;
    const workspace = currentPorts.containerRef.current;
    if (!globalThis.document.hasFocus() || !(active instanceof HTMLElement) || (active !== entry.opener?.deref() && active !== workspace
      && !active.closest('[data-crop-preview="true"]'))) {
      entry.pendingFocus = false;
      entry.opener = null;
      return false;
    }
    const focusGeometry = currentPorts.completionRef.current?.focusGeometry;
    if (!focusGeometry) return false;
    if (entry.reset || active.closest('[data-crop-ratio]')) {
      // Reset, or trying shapes one after another: arrow keys stay in the row, and after a click Enter and the arrows are the frame's.
      entry.pendingFocus = false;
      entry.opener = null;
      if (!active.matches(':focus-visible')) workspace?.focus({ preventScroll: true });
      return true;
    }
    // Consume before focus dispatch: synchronous focus handlers cannot replay it.
    entry.pendingFocus = false;
    entry.opener = null;
    return focusGeometry();
  };

  // A layout effect, so a frame that starts, or gives way to the cropped photo, is in the same paint as its cause.
  useLayoutEffect(() => {
    const { interaction: painted, interactionRef, setInteraction } = ports.state;
    const live = useEditorStore.getState(), from = viewRef.current;
    viewRef.current = live.viewport;
    const applied = painted?.type === 'crop' ? painted.applying : undefined;
    if (applied && (live.document === applied.source || applied === landingRef.current)) return;
    if (applied && live.document?.id === applied.source.id
      && live.document.width === applied.rect.w && live.document.height === applied.rect.h) {
      rememberCutPhoto(live.toolOptions.cropAspectRatio, live.document);
      // The view has already moved to the result: show the way there from where the box sat.
      replayViewportGlide(useEditorStore.getState, {
        zoom: from.zoom, panX: from.panX + applied.rect.x * from.zoom, panY: from.panY + applied.rect.y * from.zoom,
      });
      if (useEditorStore.getState().viewport !== live.viewport) {
        // The photo repaints a frame behind the overlay while the view glides, so a frame round it would come loose.
        // An empty box being drawn paints nothing and keeps the crop bar as it is; the frame starts when the photo lands.
        const whole = cropFrame({ x: 0, y: 0, w: applied.rect.w, h: applied.rect.h });
        landingRef.current = applied;
        setInteraction({
          ...whole, rect: { ...whole.rect, w: 0, h: 0 }, drag: { pointerId: -1, kind: 'draw', start: whole.start, baseRect: whole.rect }, applying: applied,
        });
        window.setTimeout(() => {
          setInteraction((current) => (current?.type === 'crop' && current.applying === applied ? null : current));
        }, VIEWPORT_GLIDE_MS);
        return;
      }
    }
    if (live.activeTool !== 'crop' || applied !== undefined || painted === pendingStartRef.current
      || (pendingStartRef.current && entryRef.current?.source.deref() !== live.document)) {
      pendingStartRef.current = null;
    }
    const stale = applied !== undefined
      || (painted !== null && painted === restingRef.current && painted === interactionRef.current && !cropFrameAtRest(painted));
    if (stale) {
      entryRef.current = null;
      interactionRef.current = null;
    }
    if (interactionRef.current === null && live.activeTool === 'crop' && live.document
      && !fullResolutionBlockReason(live.document.id) && eligible()) {
      const pending = pendingStartRef.current;
      pendingStartRef.current = null;
      interactionRef.current = pending ?? cropFrame(sessionCropRect(live.toolOptions.cropAspectRatio, live.document));
      setInteraction(interactionRef.current);
    } else if (stale) setInteraction(null);
    restingRef.current = cropFrameAtRest(interactionRef.current) ? interactionRef.current : null;
  });

  useLayoutEffect(() => {
    const entry = entryRef.current, interaction = ports.state.interactionRef.current;
    if (!entry) return;
    if (!interaction || interaction.type !== 'crop') { entryRef.current = null; return; }
    if (!current()) return;
    if (entry.interaction.deref() !== interaction) entry.interaction = new WeakRef(interaction);
    if (entry.pendingFocus) focus(entry);
  });

  /**
   * Opens a crop box, or replaces the open one, from the whole photo or the selection. `refit` (a ratio was chosen)
   * keeps an open box where it is and only gives it the new shape. A button that starts over from the whole photo is
   * Reset: the photo stands straight again. A figure that is being left passes itself as the opener, and then the
   * focus goes on to where the person sent it.
   */
  const start = (source: 'canvas' | 'selection', opener?: HTMLElement, refit = false, drawHorizon = false): boolean => {
    const currentPorts = portsRef.current;
    const live = useEditorStore.getState();
    if (source !== 'canvas' && source !== 'selection') return false;
    if (!live.document) { currentPorts.showToast(COPY.noDocument, 'refused'); return false; }
    const blocked = fullResolutionBlockReason(live.document.id);
    if (blocked) { currentPorts.showToast(blocked, 'refused'); return false; }
    if (!current() || !eligible()) { currentPorts.showToast(COPY.unavailable, 'refused'); return false; }
    const open = currentPorts.state.interactionRef.current;
    // The selection was made on the photo as it stands, so its box starts unturned.
    const reset = source === 'canvas' && opener !== undefined && !refit;
    const priorCrop = open?.type === 'crop' && source === 'canvas' && !reset ? open : null;
    const rect = source === 'selection' ? live.document.selection?.bounds
      : refit && priorCrop && rectHasArea(priorCrop.rect)
        ? refitCropRect(priorCrop.rect, sessionCropRatio(live.toolOptions.cropAspectRatio, live.document), live.document)
        : sessionCropRect(live.toolOptions.cropAspectRatio, live.document);
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || !rectHasArea(rect)
      || rect.x < 0 || rect.y < 0 || rect.x + rect.w > live.document.width || rect.y + rect.h > live.document.height) {
      currentPorts.showToast(source === 'selection' ? COPY.noSelection : COPY.unavailable, 'refused');
      return false;
    }
    const bridge = live.resourceBridge, canvas = currentPorts.canvasRef.current;
    if (!bridge || !canvas) return false;
    const { turnTo } = useCropSession.getState();
    if (turnTo !== null) useCropSession.setState({ turnTo: null });
    const interaction: RectInteraction = {
      ...cropFrame(rect),
      angle: turnTo ?? priorCrop?.angle,
      ...(priorCrop?.tip ? { tip: priorCrop.tip } : {}),
      ...(priorCrop ? { constrain: priorCrop.constrain } : {}),
      ...(drawHorizon ? { drawHorizon: true } : {}),
    };
    const entry: Entry = {
      source: new WeakRef(live.document), history: new WeakRef(live.history), interaction: new WeakRef(interaction),
      bridge: new WeakRef(bridge), canvas: new WeakRef(canvas),
      opener: opener ? new WeakRef(opener) : globalThis.document.activeElement instanceof HTMLElement
        ? new WeakRef(globalThis.document.activeElement) : null,
      epoch: live.documentReplacementEpoch, revision: live.document.revision,
      tabId: useDocumentTabsStore.getState().activeTabId, reset, pendingFocus: true,
      retired: false,
    };
    entryRef.current = entry;
    pendingStartRef.current = interaction;
    currentPorts.state.interactionRef.current = interaction;
    currentPorts.state.setInteraction(interaction);
    return true;
  };

  return { start, current };
}
