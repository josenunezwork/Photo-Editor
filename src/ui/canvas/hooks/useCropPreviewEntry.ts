import { useLayoutEffect, useRef, type MutableRefObject } from 'react';

import { refitCropRect, sessionCropRatio, sessionCropRect, useCropSession } from '@/tools/cropSession';
import type { Compositor } from '@/engine/Compositor';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { Document } from '@/model/Document';
import type { HistoryState } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import type { CropPreviewCompletion } from '@/ui/canvas/overlay/CropActionStrip';
import { rectHasArea } from '@/ui/canvas/geometry/rectTransform';

import type { CanvasInteractionState } from './useCanvasInteractionState';
import type { CanvasInteraction } from './interactionTypes';
import { cropPreviewEntryCopy as COPY } from './cropPreviewEntryCopy';

interface Ports {
  document: Document | null;
  state: CanvasInteractionState;
  containerRef: MutableRefObject<HTMLElement | null>;
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  compositorRef: MutableRefObject<Compositor | null>;
  completionRef: MutableRefObject<CropPreviewCompletion | null>;
  otherWorkIsActive: () => boolean;
  showToast: (message: string, kind: 'info') => void;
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
  pendingFocus: boolean;
  retired: boolean;
}

function visible(node: HTMLElement): boolean {
  return node.isConnected && !node.closest('[inert], [hidden], [aria-hidden="true"]')
    && node.getClientRects().length > 0;
}

/**
 * Human entry seeds the existing Crop interaction without acquiring a pointer
 * or execution capability. The weak source witness belongs only to this entry;
 * native drawn previews keep their existing lifecycle and completion rules.
 * CropActionStrip owns field drafts and useCanvasInteraction owns crop geometry.
 */
export function useCropPreviewEntry(ports: Ports) {
  const entryRef = useRef<Entry | null>(null);

  const eligible = (entering = true): boolean => {
    const live = useEditorStore.getState(), tabs = useDocumentTabsStore.getState();
    const workspace = ports.containerRef.current, canvas = ports.canvasRef.current;
    const compositor = ports.compositorRef.current, state = ports.state;
    const activeTab = entering ? tabs.tabs.find((tab) => tab.id === tabs.activeTabId) : null;
    try { live.assertDocumentTransitionIdle(); live.assertDocumentMutationAuthority(); } catch { return false; }
    return !!live.document && live.document === ports.document && live.document.revision >= 0
      && live.activeTool === 'crop' && !live.hubOpen && !!live.resourceBridge
      && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
      && !live.studioPublicationTransitionQuarantine && !live.opacityDraft && !live.effectDraft
      && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
      && (!entering || (!!activeTab?.session && activeTab.session.document === live.document
        && activeTab.session.history === live.history))
      && !useCreativeStudioLayoutStore.getState().open
      && !!workspace && visible(workspace) && workspace.getAttribute('aria-busy') !== 'true'
      && !!canvas && visible(canvas) && canvas.width > 0 && canvas.height > 0
      && !!compositor && !compositor.isContextLost() && !ports.otherWorkIsActive()
      && (!entering || (!state.panRef.current && !state.pinchRef.current && !state.spacePressedRef.current
        && state.touchPointersRef.current.size === 0 && state.touchGesturePointerIdsRef.current.size === 0
        && !state.strokeRef.current && !state.quickMaskStrokeRef.current && !state.cloneRef.current
        && !state.convolveRef.current && !state.smudgeRef.current && !state.liquifyRef.current
        && !state.moveRef.current && !state.guideDragRef.current && !state.layerPicker))
      && (state.interactionRef.current === null
        || (state.interactionRef.current.type === 'crop' && (!entering || !state.interactionRef.current.drag)));
  };

  const sourceMatches = (entry: Entry): boolean => {
    const live = useEditorStore.getState();
    return live.document === entry.source.deref() && !!live.document
      && live.document.revision === entry.revision && live.history === entry.history.deref()
      && live.resourceBridge === entry.bridge.deref() && !!live.resourceBridge
      && ports.canvasRef.current === entry.canvas.deref() && !!ports.canvasRef.current
      && live.documentReplacementEpoch === entry.epoch
      && useDocumentTabsStore.getState().activeTabId === entry.tabId;
  };

  const retire = (entry: Entry) => {
    entry.retired = true;
    entry.pendingFocus = false;
    entry.opener = null;
    const owned = ports.state.interactionRef.current === entry.interaction.deref();
    if (owned) {
      ports.state.interactionRef.current = null;
      ports.state.setInteraction(null);
    }
    ports.showToast(owned ? COPY.ended : COPY.retired, 'info');
  };

  const current = (): boolean => {
    const entry = entryRef.current;
    if (!entry) return true;
    if (!ports.state.interactionRef.current || ports.state.interactionRef.current.type !== 'crop') {
      entryRef.current = null;
      return true;
    }
    if (entry.retired) return false;
    if (!sourceMatches(entry) || !eligible(false)) { retire(entry); return false; }
    return true;
  };

  const focus = (entry: Entry): boolean => {
    if (!entry.pendingFocus || entry.retired || !sourceMatches(entry) || !eligible()) return false;
    const active = globalThis.document.activeElement;
    const workspace = ports.containerRef.current;
    if (!globalThis.document.hasFocus() || !(active instanceof HTMLElement) || (active !== entry.opener?.deref() && active !== workspace
      && !active.closest('[data-crop-preview="true"]'))) {
      entry.pendingFocus = false;
      entry.opener = null;
      return false;
    }
    const focusGeometry = ports.completionRef.current?.focusGeometry;
    if (!focusGeometry) return false;
    // Consume before focus dispatch: synchronous focus handlers cannot replay it.
    entry.pendingFocus = false;
    entry.opener = null;
    return focusGeometry();
  };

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
   * keeps an open box where it is and only gives it the new shape.
   */
  const start = (source: 'canvas' | 'selection', opener?: HTMLElement, refit = false, drawHorizon = false): boolean => {
    const live = useEditorStore.getState();
    if (source !== 'canvas' && source !== 'selection') return false;
    if (!live.document) { ports.showToast(COPY.noDocument, 'info'); return false; }
    const blocked = fullResolutionBlockReason(live.document.id);
    if (blocked) { ports.showToast(blocked, 'info'); return false; }
    if (!current() || !eligible()) { ports.showToast(COPY.unavailable, 'info'); return false; }
    const open = ports.state.interactionRef.current;
    // The selection was made on the photo as it stands, so its box starts unturned.
    const priorCrop = open?.type === 'crop' && source === 'canvas' ? open : null;
    const rect = source === 'selection' ? live.document.selection?.bounds
      : refit && priorCrop && rectHasArea(priorCrop.rect)
        ? refitCropRect(priorCrop.rect, sessionCropRatio(live.toolOptions.cropAspectRatio, live.document), live.document)
        : sessionCropRect(live.toolOptions.cropAspectRatio, live.document);
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || !rectHasArea(rect)
      || rect.x < 0 || rect.y < 0 || rect.x + rect.w > live.document.width || rect.y + rect.h > live.document.height) {
      ports.showToast(source === 'selection' ? COPY.noSelection : COPY.unavailable, 'info');
      return false;
    }
    const interaction = {
      type: 'crop' as const,
      angle: priorCrop?.angle,
      constrain: priorCrop ? priorCrop.constrain : useCropSession.getState().constrain,
      ...(drawHorizon ? { drawHorizon: true } : {}),
      start: { x: rect.x, y: rect.y },
      current: { x: rect.x + rect.w, y: rect.y + rect.h },
      rect: { ...rect },
    };
    const bridge = live.resourceBridge, canvas = ports.canvasRef.current;
    if (!bridge || !canvas) return false;
    const entry: Entry = {
      source: new WeakRef(live.document), history: new WeakRef(live.history), interaction: new WeakRef(interaction),
      bridge: new WeakRef(bridge), canvas: new WeakRef(canvas),
      opener: opener ? new WeakRef(opener) : globalThis.document.activeElement instanceof HTMLElement
        ? new WeakRef(globalThis.document.activeElement) : null,
      epoch: live.documentReplacementEpoch, revision: live.document.revision,
      tabId: useDocumentTabsStore.getState().activeTabId, pendingFocus: true,
      retired: false,
    };
    entryRef.current = entry;
    ports.state.interactionRef.current = interaction;
    ports.state.setInteraction(interaction);
    return true;
  };

  return { start, current };
}
