import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { CLIPBOARD_SELECTION_COPY } from '@/lib/clipboard/clipboardImage';
import { openAskEntry } from '@/lib/shell/askEntryRouting';
import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { useCanvasDraftPresent } from '@/lib/shell/canvasDraftPresence';
import {
  contextualActionBarAskMeta,
  contextualPreviewPreset,
  loadContextualActionBarCollapsed,
  persistContextualActionBarCollapsed,
} from '@/lib/shell/contextualActionBar';
import type { ContextualCommandSuggestion, ContextualPlacePreview } from '@/lib/shell/contextualCommands';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { ContextualActionBar, CONTEXTUAL_ACTION_BAR_PORTAL_ID } from './ContextualActionBar';

const COPY_SELECTED_ID = 'strip.copy-selected-pixels';

/** The marks are drawn by code that loads on the first hover, which may end before it arrives. */
function auditionPlace(place: ContextualPlacePreview): { hide: () => void } {
  let hidden = false;
  let hide: (() => void) | null = null;
  void import('./placePreview').then(({ showPlacePreview }) => {
    if (!hidden) hide = showPlacePreview(place);
  }).catch(() => undefined);
  return { hide: () => { hidden = true; hide?.(); } };
}

interface ContextualActionBarMountProps {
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
 * class here in `ContextualActionBar.tsx`, and the collapsed state, the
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
export function ContextualActionBarMount({
  commandCount,
  onMoreActions,
  onRun,
  suggestions,
  visible,
}: ContextualActionBarMountProps) {
  const [collapsed, setCollapsed] = useState(loadContextualActionBarCollapsed);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  // MAGIC2 N4 — while an Ask draft or engine result is on the photo, waiting
  // for Keep, the strip steps aside: its suggestions would act on the photo
  // underneath the draft, and its audition would replace the draft's pixels.
  const askOpen = useAgentWorkspaceStore(state => __AGENT_RUNS__ && state.open && state.surface === 'ask' && !state.editorPanelsVisible);
  const draftOnPhoto = useCanvasDraftPresent();
  // Every suggestion would act on the document under text that is still being typed.
  const typingOnCanvas = useCanvasDraftHistoryStore((state) => state.draft !== null);
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  // Offered only where it opens something: not while a live run holds the
  // workspace, and not while Ask is already open beside the photo.
  const askAvailable = useAgentWorkspaceStore((state) => __AGENT_RUNS__ && !state.liveRunGuard
    && !(state.open && state.surface === 'ask'));
  const canvasActions = useCanvasActions();
  const canvasActionsRef = useRef(canvasActions);
  canvasActionsRef.current = canvasActions;
  const auditionRef = useRef<{ layerId: string; presetId: string } | null>(null);
  const placeRef = useRef<{ hide: () => void } | null>(null);

  // Copying only the selected area has no menu command of its own, so the strip is where it is offered.
  const steps = useMemo((): readonly ContextualCommandSuggestion[] => (hasSelection ? [...suggestions.slice(0, 2), {
    command: {
      id: COPY_SELECTED_ID, title: CLIPBOARD_SELECTION_COPY.action, group: 'Edit', enabled: true,
      run: () => canvasActionsRef.current?.copyCompositeToClipboard(undefined, 'selection'),
    },
    label: 'Copy',
    rationale: 'Copy what the photo shows inside the selection.',
  }, ...suggestions.slice(2)] : suggestions), [hasSelection, suggestions]);

  useEffect(() => {
    setPortal(globalThis.document.getElementById(CONTEXTUAL_ACTION_BAR_PORTAL_ID));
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

    const preset = contextualPreviewPreset(suggestion.preview, () => (state.resourceBridge?.captureSelectionHistogram ?? state.resourceBridge?.captureHistogram)?.(layer));

    if (preset && actions.previewLookPreset({ kind: 'show', layerId: layer.id, preset })) {
      auditionRef.current = { layerId: layer.id, presetId: preset.id };
    }
  }, []);

  if (!portal || !visible || draftOnPhoto || askOpen || typingOnCanvas) {
    return null;
  }

  return createPortal(
    <ContextualActionBar
      ask={askAvailable ? contextualActionBarAskMeta(hasSelection) : null}
      collapsed={collapsed}
      commandCount={commandCount}
      onCollapsedChange={(next) => {
        setCollapsed(next);
        persistContextualActionBarCollapsed(next);
      }}
      onAsk={() => {
        openAskEntry(__AGENT_RUNS__);
      }}
      onMoreActions={onMoreActions}
      onPreview={previewSuggestion}
      onRun={(suggestion) => {
        if (suggestion.command.id === COPY_SELECTED_ID) void suggestion.command.run();
        else onRun(suggestion);
      }}
      suggestions={steps}
    />,
    portal,
  );
}
