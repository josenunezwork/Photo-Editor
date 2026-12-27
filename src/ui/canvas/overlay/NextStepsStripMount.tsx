import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { isDesignDocument } from '@/lib/design/designLayerRoles';
import { retryableLazy } from '@/lib/platform/retryableLazy';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { CLIPBOARD_SELECTION_COPY } from '@/lib/clipboard/clipboardImage';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { findLookAgain } from '@/lib/effect/findLookAgain';
import { openAskEntry } from '@/lib/shell/askEntryRouting';
import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import {
  nextStepsStripAskMeta,
  contextualPreviewPreset,
  loadNextStepsStripCollapsed,
  persistNextStepsStripCollapsed,
  toolQuietsNextStepsStrip,
} from '@/lib/shell/nextStepsStrip';
import { badgeSteps, pixelLayerSteps, type ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import { openScreenshotStudio, useScreenshotStudio } from '@/lib/shell/screenshotState';
import { requestShopReady, useShopReadyOpen } from '@/lib/shell/shopReadyState';
import { usePutOnSurfaceRequest } from '@/lib/shell/putOnSurfaceRequest';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useCutoutMending } from '@/ui/canvas/cutoutMendState';
import { personCommands } from '@/ui/layout/menuBar/personCommands';

import { BadgeColorSwatch } from './BadgeColorSwatch';
import { NEXT_STEPS_STRIP_PORTAL_ID } from './canvasCornerSeats';
import { NextStepsStrip } from './NextStepsStrip';
import { BADGE_WORDS_ID, COPY_SELECTED_ID, MEND_SELECTION_ID, SCREENSHOT_ID, SHOP_READY_ID } from './stepGlyphs';
import { usePixelLayerKind } from './usePixelLayerKind';
import { auditionPlace } from './useStepPreview';
import { SCREENSHOT_OFFER_LABEL, SCREENSHOT_OFFER_RATIONALE, ScreenshotOfferBar, useUntouchedScreenshot } from './useUntouchedScreenshot';
import { badgeWordsStep, isNumbered, useWholeBadge } from './useWholeBadge';

const DesignColorStrip = retryableLazy(async () => ({ default: (await import('@/ui/designs/DesignColorStrip')).DesignColorStrip }));

/** The open photo's id while nothing has been done to it and it looks like one product on a plain backdrop. */
function useUntouchedProductPhoto(wanted: boolean): boolean {
  const id = useEditorStore((state) => (wanted && state.history.undoStack.length === 0 && state.document?.layers.length === 1
    && state.document.layers[0]?.type === 'raster' ? state.document.id : null));
  const [product, setProduct] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let gone = false;
    const look = async () => {
      const { looksLikeProductPhoto } = await import('@/ui/canvas/shop-ready-lazy/measureShopReady');
      const { document, resourceBridge } = useEditorStore.getState();
      if (gone || document?.id !== id) return;
      // Without a wait: the photo's pixels may still be on their way to the graphics card.
      const sample = resourceBridge?.captureCompositeSampleAsync ? await resourceBridge.captureCompositeSampleAsync(160) : resourceBridge?.captureCompositeSample(160);
      if (sample && !gone) setProduct(looksLikeProductPhoto(sample) ? id : null);
    };
    // The photo and the tools come first.
    const timer = window.setTimeout(() => { look().catch(() => { /* Only the offer is missing; the menu has the command. */ }); }, 400);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [id]);
  return id !== null && product === id;
}

export interface NextStepsStripMountProps {
  commandCount: number;
  onMoreActions: () => void;
  onRun: (suggestion: ContextualCommandSuggestion) => void;
  suggestions: readonly ContextualCommandSuggestion[];
  /** The command surface decides when the strip has anything to say; this decides where it lands. */
  visible: boolean;
}

/**
 * Where the strip lives, as opposed to what it says.
 *
 * The strip is painted over the canvas but its suggestions are read off the
 * command catalog, so its two halves used to have two owners: the placement
 * class here in `NextStepsStrip.tsx`, and the collapsed state, the
 * persistence write-through and the portal mount inside `MenuBar.tsx`. Every
 * lane that changed the strip therefore had to take MenuBar — the single
 * biggest single-writer file in the shell — for a change that never touched a
 * menu. Mount, placement and component now sit together under
 * `src/ui/canvas/overlay/`, and MenuBar hands over only what it alone knows:
 * the suggestions, the command count, and whether the strip should show.
 *
 * Collapsed is seeded lazily from storage and written back on every change:
 * hiding a strip that stands on the image is a decision about the picture, and
 * a reload that undoes it makes the person take it twice.
 *
 * The portal host is looked up once, on mount — `AppShell` renders it above
 * this in the tree, so it is in the document by the time effects flush. The
 * component stays mounted while `visible` is false rather than being rendered
 * conditionally: the lookup must not be re-run, and the collapsed choice must
 * not be forgotten, merely because the strip had nothing to suggest for a
 * moment.
 */
export function NextStepsStripMount({
  commandCount,
  onMoreActions,
  onRun,
  suggestions,
  visible,
}: NextStepsStripMountProps) {
  const [collapsed, setCollapsed] = useState(loadNextStepsStripCollapsed);
  const [dismissedScreenshotKey, setDismissedScreenshotKey] = useState<string | null>(null);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  // MAGIC2 N4 — while an Ask draft or engine result is on the photo, waiting
  // for Keep, the strip steps aside: its suggestions would act on the photo
  // underneath the draft, and its audition would replace the draft's pixels.
  const askOpen = useAgentWorkspaceStore(state => __AGENT_RUNS__ && state.open && state.surface === 'ask' && !state.editorPanelsVisible);
  const draftOnPhoto = useCanvasDraftPresent();
  const cutoutMending = useCutoutMending();
  const shopReadyOpen = useShopReadyOpen();
  const putOnSurfaceOpen = usePutOnSurfaceRequest() !== null;
  const screenshotOpen = useScreenshotStudio((state) => state.open);
  const activeDocKey = useEditorStore((state) => (state.document ? `${state.document.id}:${state.document.revision}` : null));
  const isScreenshot = useUntouchedScreenshot(visible && !screenshotOpen && dismissedScreenshotKey !== activeDocKey);
  const productPhoto = useUntouchedProductPhoto(visible && !isScreenshot);
  // Photo corrections are offered for pixels; some pixels are no photo, or are one that has yet to find its place.
  const offersCorrections = !productPhoto && !isScreenshot && suggestions.some(({ preview }) => preview?.kind === 'auto' || preview?.kind === 'look');
  const layerKind = usePixelLayerKind(visible && offersCorrections);
  const commands = useSyncExternalStore(personCommands.subscribe, personCommands.get);
  // Every suggestion would act on the document under text that is still being typed.
  const typingOnCanvas = useCanvasDraftHistoryStore((state) => state.draft !== null);
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const isDesign = useEditorStore((state) => isDesignDocument(state.document));
  const badge = useWholeBadge(visible && !hasSelection);
  const brushInHand = useEditorStore((state) => toolQuietsNextStepsStrip(state.activeTool));
  // Offered only where it opens something: not while a live run holds the
  // workspace, and not while Ask is already open beside the photo.
  const askAvailable = useAgentWorkspaceStore((state) => __AGENT_RUNS__ && !state.liveRunGuard
    && !(state.open && state.surface === 'ask'));
  const canvasActions = useCanvasActions();
  const canvasActionsRef = useRef(canvasActions);
  canvasActionsRef.current = canvasActions;
  const auditionRef = useRef<{ layerId: string; presetId: string } | null>(null);
  const placeRef = useRef<{ hide: () => void } | null>(null);

  // Copying only the selected area and mending its edge by brush have no menu command, so the strip is where they are offered.
  const steps = useMemo((): readonly ContextualCommandSuggestion[] => {
    if (badge) return [badgeWordsStep(badge, () => canvasActionsRef.current), ...badgeSteps(commands, isNumbered(badge))];
    if (!hasSelection) {
      const own = layerKind ? pixelLayerSteps(layerKind.kind, commands, layerKind.hasMask) : [];
      if (own.length > 0) return own;
      if (isScreenshot) {
        return [{
          command: { id: SCREENSHOT_ID, title: SCREENSHOT_OFFER_LABEL, group: 'Image', enabled: true, run: openScreenshotStudio },
          label: SCREENSHOT_OFFER_LABEL,
          rationale: SCREENSHOT_OFFER_RATIONALE,
        }, ...suggestions];
      }
      return productPhoto ? [{
        command: { id: SHOP_READY_ID, title: 'Make Shop-Ready', group: 'Image', enabled: true, run: requestShopReady },
        label: 'Make Shop-Ready',
        rationale: 'Put the product on white: straight, square, with a soft shadow.',
      }, ...suggestions] : suggestions;
    }
    // After Add Mask, or after whatever leads where a mask cannot be added: the first step is the one with words.
    const at = Math.max(1, suggestions.findIndex(({ command }) => command.id === 'editor.layer.add-mask-from-selection') + 1);
    return [...suggestions.slice(0, at), {
      command: { id: MEND_SELECTION_ID, title: SUBJECT_SELECTION_COPY.mend, group: 'Select', enabled: true, run: () => canvasActionsRef.current?.mendSelection() },
      label: SUBJECT_SELECTION_COPY.mend,
      rationale: SUBJECT_SELECTION_COPY.mendHint,
    }, {
      command: {
        id: COPY_SELECTED_ID, title: CLIPBOARD_SELECTION_COPY.action, group: 'Edit', enabled: true,
        run: () => canvasActionsRef.current?.copyCompositeToClipboard(undefined, 'selection'),
      },
      label: CLIPBOARD_SELECTION_COPY.action,
      rationale: 'Copy what the photo shows inside the selection.',
    }, ...suggestions.slice(at)];
  }, [badge, commands, hasSelection, isScreenshot, layerKind, productPhoto, suggestions]);

  useEffect(() => {
    setPortal(globalThis.document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID));
  }, []);

  /*
    MAGIC2 N2 — the Looks list's audition, for the strip: the same render-only
    look slot, so nothing reaches History or the store, and leaving hides
    exactly the preset this showed. A suggestion with no `preview`, no canvas,
    no active non-group layer or no histogram is simply not auditioned.
  */
  const previewSuggestion = useCallback((suggestion: ContextualCommandSuggestion | null) => {
    const actions = canvasActionsRef.current;
    const shown = auditionRef.current;

    if (shown) {
      auditionRef.current = null;
      actions?.previewLookPreset({ kind: 'hide', layerId: shown.layerId, presetId: shown.presetId });
    }

    placeRef.current?.hide();
    placeRef.current = null;

    if (!suggestion?.preview || !actions) {
      return;
    }

    if (suggestion.preview.kind === 'place') {
      placeRef.current = auditionPlace(suggestion.preview.place);
      return;
    }

    const state = useEditorStore.getState();
    const document = state.document;
    const layer = document?.activeLayerId ? findLayerById(document.layers, document.activeLayerId) : null;

    if (!document || !layer || layer.type === 'group') {
      return;
    }

    if (suggestion.preview.kind === 'look') findLookAgain(layer.id, actions.smallPhotoSource);
    const preset = contextualPreviewPreset(suggestion.preview, () => (state.resourceBridge?.captureSelectionHistogram ?? state.resourceBridge?.captureHistogram)?.(layer));

    if (preset && actions.previewLookPreset({ kind: 'show', layerId: layer.id, preset, strength: suggestion.preview.kind === 'look' ? 1 : undefined })) {
      auditionRef.current = { layerId: layer.id, presetId: preset.id };
    }
  }, []);

  if (!portal || !visible || draftOnPhoto || cutoutMending || shopReadyOpen || putOnSurfaceOpen || screenshotOpen || typingOnCanvas) {
    return null;
  }

  if (askOpen) {
    return isScreenshot ? <ScreenshotOfferBar onDismiss={() => setDismissedScreenshotKey(activeDocKey)} portal={portal} /> : null;
  }

  return createPortal(
    <NextStepsStrip
      ask={askAvailable ? nextStepsStripAskMeta(hasSelection) : null}
      collapsed={collapsed}
      commandCount={commandCount}
      lead={badge ? <BadgeColorSwatch group={badge.group} key={badge.group.id} shape={badge.shape} /> : isDesign && !hasSelection ? <Suspense fallback={null}><DesignColorStrip /></Suspense> : null}
      onCollapsedChange={(next) => {
        setCollapsed(next);
        persistNextStepsStripCollapsed(next);
      }}
      onAsk={() => {
        openAskEntry(__AGENT_RUNS__);
      }}
      onMoreActions={onMoreActions}
      onPreview={previewSuggestion}
      onRun={(suggestion) => {
        if ([BADGE_WORDS_ID, COPY_SELECTED_ID, MEND_SELECTION_ID, SCREENSHOT_ID, SHOP_READY_ID].includes(suggestion.command.id)) void suggestion.command.run();
        else if (suggestion.edits === 'text') {
          const { activeLayerId, document } = useEditorStore.getState();
          if (!document || !activeLayerId || !canvasActionsRef.current?.editActiveTextOnCanvas?.(document.id, activeLayerId)) onRun(suggestion);
        } else onRun(suggestion);
      }}
      quiet={brushInHand && !hasSelection}
      suggestions={steps}
    />,
    portal,
  );
}
