import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  isActiveRadixFocusGuard,
  isInsideOpenGimpshopFocusLayer,
} from '@/lib/shell/focusLayer';
import { useEditorStore } from '@/state/editorStore';
import { CreativePartnerWorkspaceHost } from '@/ui/automation/agentRun/creative/partner/host/CreativePartnerWorkspaceHost';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import {
  agentWorkspacePeekOwnerV1,
  AgentWorkspacePeekProvider,
  type AgentWorkspacePeekContextValue,
  type AgentWorkspacePeekRegistration,
  type AgentWorkspaceSheetMode,
  type AgentWorkspaceSheetModeRequest,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { askCardStandsOnCanvasCorner, CANVAS_VIEW_BAR_SELECTOR } from '@/ui/canvas/overlay/canvasCornerSeats';
import { useEditorNoticeSeat } from '@/ui/layout/EditorNoticeSeat';

/**
 * The first thing a person should be able to touch when the workspace opens is
 * the thing they came to use: the goal field, or — mid-run — the current
 * primary action. Same selector the narrow dock drawer already used, kept in
 * one place now that there is one agent home.
 */
const AGENT_RUN_FOCUS_SELECTOR =
  '[data-creative-session-composer="true"], ' +
  '#agent-run-goal:not([readonly]), ' +
  '[data-agent-run-primary-action]:not(:disabled), ' +
  '#agent-run-goal';

const AGENT_RUN_SHEET_FOCUS_SELECTOR =
  '[data-agent-run-sheet-focus-target="true"], ' + AGENT_RUN_FOCUS_SELECTOR;

function useAgentWorkspaceOpeningFocus(
  bodyRef: RefObject<HTMLDivElement>,
  rootRef: RefObject<HTMLDivElement>,
  enabled: boolean,
  focusRequest: number,
  documentId: string | null,
  automatic: boolean,
  modal: boolean,
  focusSelector = AGENT_RUN_FOCUS_SELECTOR,
): void {
  const previousTriggerRef = useRef<{ enabled: boolean; focusRequest: number }>({
    enabled: false,
    focusRequest: -1,
  });
  // Read at trigger time: a change to either alone is not a request to open.
  const triggerModeRef = useRef({ automatic, modal });
  triggerModeRef.current = { automatic, modal };
  useEffect(() => {
    const documentOnlyTrigger =
      previousTriggerRef.current.enabled === enabled &&
      previousTriggerRef.current.focusRequest === focusRequest;
    previousTriggerRef.current = { enabled, focusRequest };
    if (!enabled) return;
    // Opening a photo shows Ask beside it (`automatic`) or swaps the document
    // under an Ask that is already open; neither is the person asking to type.
    // Claiming the composer then would swallow the single-key tool shortcuts
    // (V, M, L, B…) that the canvas answers. Only an explicit open (the Ask
    // entry, its shortcut or skip link, all of which bump `focusRequest`) moves
    // focus. A modal sheet still takes focus because it owns the keyboard.
    const { automatic: automaticOpen, modal: modalOpen } = triggerModeRef.current;
    if (!modalOpen && (automaticOpen || documentOnlyTrigger)) return;
    const body = bodyRef.current;
    const root = rootRef.current;
    if (!body || !root) return;
    const openingActive = document.activeElement;
    if (
      openingActive instanceof Element &&
      ((root.contains(openingActive) && openingActive !== root) ||
        isInsideOpenGimpshopFocusLayer(openingActive) ||
        isActiveRadixFocusGuard(openingActive) ||
        (documentOnlyTrigger && openingActive.closest('[role="tab"]') !== null))
    ) return;

    let frame = 0;
    let pending = true;
    const observer = new MutationObserver(() => claimFocus());
    const stop = () => {
      if (!pending) return;
      pending = false;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('pointerdown', stop, true);
      document.removeEventListener('keydown', stop, true);
      document.removeEventListener('wheel', stop, true);
      window.removeEventListener('blur', stop);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target !== openingActive) stop();
    };

    const claimFocus = () => {
      if (!pending) return;
      const active = document.activeElement;
      if (
        active instanceof Element &&
        ((root.contains(active) && active !== root) ||
          isInsideOpenGimpshopFocusLayer(active) ||
          isActiveRadixFocusGuard(active))
      ) {
        stop();
        return;
      }
      if (
        active !== null &&
        active !== document.body &&
        active !== document.documentElement &&
        active !== openingActive
      ) {
        stop();
        return;
      }
      const target = agentWorkspacePreferredTarget(body, focusSelector);
      if (!target) return;
      stop();
      // Opening focus is navigation; Ask must not mistake it for a request to prepare photo pixels.
      target.setAttribute('data-workspace-opening-focus', 'true');
      try { target.focus({ preventScroll: true }); }
      finally { target.removeAttribute('data-workspace-opening-focus'); }
    };

    // Async Ask session creation and nested Suspense reveal their focus target
    // by changing this subtree. Observation ends on readiness or lost intent.
    observer.observe(body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'inert', 'aria-hidden', 'disabled', 'readonly'] });
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('keydown', stop, true);
    document.addEventListener('wheel', stop, true);
    window.addEventListener('blur', stop);
    frame = window.requestAnimationFrame(claimFocus);
    return () => {
      // Ask was still loading, so nobody has answered this open yet: the next run is the same request, not a new photo.
      if (pending) previousTriggerRef.current = { enabled: false, focusRequest: -1 };
      stop();
    };
  }, [bodyRef, documentId, enabled, focusRequest, focusSelector, rootRef]);
}

function agentWorkspacePreferredTarget(root: HTMLElement, selector: string): HTMLElement | null {
  for (const part of selector.split(', ')) {
    const target = Array.from(root.querySelectorAll<HTMLElement>(part))
      .find(element => !element.closest('[hidden], [inert], [aria-hidden="true"]'));
    if (target) return target;
  }
  return null;
}

function containAgentWorkspaceModalKeyDown(
  event: globalThis.KeyboardEvent,
  root: HTMLElement,
  body: HTMLElement | null,
  requestClose: () => void,
): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  const target = event.target;
  if (!(target instanceof Node) || !root.contains(target)) return;

  // Escape in the run or ledger belongs to its own stop/dismiss path. Only
  // shell chrome asks to close the whole workspace. Portalled child layers
  // are outside `root`, so their key events never enter this native scope.
  if (event.key !== 'Escape') return;
  if (
    body?.contains(target) ||
    (target instanceof Element &&
      target.closest('[data-agent-workspace-ledger]') !== null)
  )
    return;
  event.preventDefault();
  requestClose();
}

export interface AgentWorkspaceShellProps {
  /** False while Hub or Zen keeps the live workspace mounted but hidden. */
  readonly active?: boolean;
  /** Presentation only: keep Ask mounted while the ordinary dock is restored. */
  readonly editorPanelsVisible?: boolean;
  /**
   * `column` sits beside the canvas in AppShell's main grid. `sheet` is the
   * narrow-viewport presentation: a full-height dialog over the canvas, since
   * below ~900 px there is no canvas left to stage beside a 380 px column.
   */
  readonly presentation: 'column' | 'sheet';
  /** Restores whatever dock was on screen before the agent opened. */
  readonly onClose: () => void;
  /** Exact launcher carried across a cold lazy-loading fallback. */
  readonly returnFocusRef?: MutableRefObject<HTMLElement | null>;
  /** Stable eager sheet frame; ready Escape stays lazy but targets this root. */
  readonly modalFrameRef?: RefObject<HTMLDivElement | null>;
  /**
   * CR1 — the one effective sheet snapshot, owned by AppShell. `peek` reaches
   * here only when AppShell has already dropped the backdrop and the canvas
   * isolation in the same render.
   */
  readonly sheetMode?: AgentWorkspaceSheetMode;
  /** CR1 — asks AppShell to apply a sheet transition atomically. */
  readonly onRequestSheetMode?: (request: AgentWorkspaceSheetModeRequest) => void;
}

export function AgentWorkspaceShell({
  active = true,
  editorPanelsVisible = false,
  onRequestSheetMode,
  onClose,
  presentation,
  returnFocusRef: _returnFocusRef,
  modalFrameRef,
  sheetMode = 'review',
}: AgentWorkspaceShellProps) {
  const focusRequest = useAgentWorkspaceStore((state) => state.focusRequest);
  const automaticOpen = useAgentWorkspaceStore((state) => state.automatic);
  const showEditorPanels = useAgentWorkspaceStore((state) => state.showEditorPanels);
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  /**
   * CR4-peek — the registered owners, at most one per kind (north-star
   * § 11.22). A single slot could not hold both: the run-history seat and a
   * canvas-reply offer overlap whenever a proposal arrives inside a live
   * Instant window, and whichever registered last would have silently evicted
   * the other. Precedence is decided by `agentWorkspacePeekOwnerV1`, never by
   * arrival order.
   */
  const [peekRegistrations, setPeekRegistrations] = useState<
    readonly AgentWorkspacePeekRegistration[]
  >([]);
  const [peekHost, setPeekHost] = useState<HTMLElement | null>(null);
  const peekHostRef = useRef<HTMLElement | null>(null);
  const sheetPresentation = presentation === 'sheet' && active && !editorPanelsVisible;
  const peekOwner = agentWorkspacePeekOwnerV1(peekRegistrations);
  const noticeSeat = useEditorNoticeSeat();
  const peekInChrome = peekOwner?.kind === 'creative-partner' && noticeSeat != null;
  const manualPresentation = active && editorPanelsVisible;
  const peekRequested = (sheetPresentation || manualPresentation) && peekOwner !== null;
  const peekActive = peekRequested && (manualPresentation || sheetMode === 'peek');
  // In peek the sheet is NOT a dialog: no backdrop, no aria-modal, no focus
  // containment — because the canvas behind it is the thing under review.
  const modalActive = sheetPresentation && !peekActive;

  const registerPeek = useCallback((registration: AgentWorkspacePeekRegistration) => {
    setPeekRegistrations((current) => [
      ...current.filter((held) => held.kind !== registration.kind),
      registration,
    ]);
    return () => {
      // By identity, not by kind: a re-registration under the same kind has
      // already replaced this one, and its cleanup must not remove the
      // successor that took its place.
      setPeekRegistrations((current) => current.filter((held) => held !== registration));
    };
  }, []);

  const bindPeekHost = useCallback((node: HTMLElement | null) => {
    peekHostRef.current = node;
    setPeekHost(node);
  }, []);

  /**
   * The strip's real border-box block size, measured rather than assumed: a
   * wrap at 200% zoom or a future padding change must move the canvas
   * avoidance inset with it. AppShell publishes the value; nothing hard-codes
   * a strip height anywhere.
   *
   * D3-3 — and the height is reported only where the strip actually stands on
   * the corner it asks the canvas to give up. The sheet's peek is `right-0`, so
   * it always spans; the manual strip is pinned to the toolbar edge and capped
   * at 420 px, so it reaches the viewport's right edge only at the narrow
   * widths where it genuinely buries the zoom bar and the bell. Anywhere wider
   * it sits beside that corner with room to spare, and lifting the canvas for
   * it would move controls that nothing is covering. Geometry answers this, not
   * the name of the presentation.
   *
   * UX10 F1 — "spans the viewport" is not the only way to stand on that corner.
   * With the dock open at 1024 px the canvas is narrow enough that the view bar
   * reaches back under the manual card, which then covered the zoom controls
   * while reporting nothing. So the card also owes its height whenever its right
   * edge passes the view bar's left edge; the bar, the bell and the Jobs
   * launcher then lift above it together, exactly as on the phone tier.
   */
  useEffect(() => {
    const request = onRequestSheetMode;
    if (!request) return;
    if (!peekRequested) {
      request({ mode: 'review', insetPx: 0 });
      return;
    }
    if (peekInChrome) {
      request({ mode: 'peek', insetPx: 0 });
      return;
    }
    const host = peekHostRef.current;
    if (!host) return;
    const viewBar = () => document.querySelector<HTMLElement>(CANVAS_VIEW_BAR_SELECTOR);
    const publish = () => {
      const rect = host.getBoundingClientRect();
      request({ mode: 'peek', insetPx: askCardStandsOnCanvasCorner(rect, viewBar()?.getBoundingClientRect() ?? null, window.innerWidth) ? Math.ceil(rect.height) : 0 });
    };
    publish();
    // The bar moves sideways without resizing when the dock opens or the window
    // narrows, so its containing stage and the window are watched as well.
    window.addEventListener('resize', publish);
    if (typeof ResizeObserver === 'undefined') return () => window.removeEventListener('resize', publish);
    const observer = new ResizeObserver(publish);
    observer.observe(host);
    const bar = viewBar();
    if (bar) observer.observe(bar);
    if (bar?.parentElement) observer.observe(bar.parentElement);
    return () => { observer.disconnect(); window.removeEventListener('resize', publish); };
  }, [onRequestSheetMode, peekHost, peekInChrome, peekRequested]);

  /**
   * In peek the entire review subtree — header with Ledger and Close, the body,
   * and the separately portalled ledger — stays mounted but leaves the
   * accessibility tree and the tab order. `display: none` alone would be
   * enough for AT, but `inert` is what makes a programmatic `focus()` from a
   * stale handler fail closed too.
   */
  useEffect(() => {
    const nodes = [columnRef.current].filter((node): node is HTMLDivElement => node !== null);
    if (!peekActive && !manualPresentation) return;
    for (const node of nodes) {
      node.setAttribute('inert', '');
      node.setAttribute('aria-hidden', 'true');
    }
    return () => {
      for (const node of nodes) {
        node.removeAttribute('inert');
        node.removeAttribute('aria-hidden');
      }
    };
  }, [manualPresentation, peekActive]);

  const peekContext = useMemo<AgentWorkspacePeekContextValue>(() => Object.freeze({
    effectiveSheetMode: peekActive ? 'peek' as const : 'review' as const,
    sheetPresentation,
    peekHost,
    registerPeek,
  }), [peekActive, peekHost, registerPeek, sheetPresentation]);

  useAgentWorkspaceOpeningFocus(
    bodyRef,
    rootRef,
    active && !editorPanelsVisible && !peekActive,
    focusRequest,
    documentId,
    automaticOpen,
    modalActive,
    modalActive ? AGENT_RUN_SHEET_FOCUS_SELECTOR : AGENT_RUN_FOCUS_SELECTOR,
  );

  // A photo Ask opened behind the hub isolates the editor without leaving the hub.
  const hubLease = useAgentWorkspaceStore((state) => state.hubAskTransientLeaseCount > 0);
  const hubOpen = useEditorStore((state) => (state.automationDocumentIsolationActive && !hubLease ? false : state.hubOpen));
  const requestClose = useCallback(() => {
    if (hubOpen) onClose();
    else showEditorPanels();
  }, [hubOpen, onClose, showEditorPanels]);

  useEffect(() => {
    if (!modalActive) return;
    const root = modalFrameRef?.current;
    if (!root) return;
    const contain = (event: globalThis.KeyboardEvent) =>
      containAgentWorkspaceModalKeyDown(
        event,
        root,
        bodyRef.current,
        requestClose,
      );
    // Native capture follows the real DOM, including the ledger's React
    // portal, and runs before a descendant can strand Tab at the boundary.
    root.addEventListener('keydown', contain, true);
    return () => root.removeEventListener('keydown', contain, true);
  }, [modalActive, modalFrameRef, requestClose]);

  useEffect(() => {
    if (!modalActive) return;
    const closeOnUnhandledEscape = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return;
      const root = modalFrameRef?.current;
      const target = event.target;
      if (!root || !(target instanceof Node) || !root.contains(target)) return;
      event.preventDefault();
      requestClose();
    };
    // React's delegated run-surface handler gets the first chance to consume
    // Escape (Stop, dismiss comparison, and similar). The document bubble
    // fallback closes only an otherwise-unhandled idle modal Escape.
    document.addEventListener('keydown', closeOnUnhandledEscape);
    return () => document.removeEventListener('keydown', closeOnUnhandledEscape);
  }, [modalActive, modalFrameRef, requestClose]);

  const column = (
    // No role or name here: Ask's own frame inside is the "Ask" region, and two nested ones read "Ask, Ask".
    <div
      className={
        peekActive || manualPresentation
          ? 'hidden'
          : presentation === 'sheet'
            ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
            : 'flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-strong bg-panel'
      }
      data-agent-workspace-column={presentation}
      ref={columnRef}
      data-automation-workspace-host="true"
    >
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden" data-agent-workspace-body="true" ref={bodyRef}>
        <CreativePartnerWorkspaceHost active={active} onClose={onClose}
          presentation={manualPresentation ? 'editor-panels' : presentation === 'column' ? 'column' : peekActive ? 'sheet-peek' : 'sheet-review'} />
      </div>
    </div>
  );

  // A peek control must stay outside the inert review subtree. Canvas reviews
  // measure their own seat before opening; Ask status has a reserved chrome row.
  const peekSurface = peekRequested && (!peekInChrome || peekActive) ? (
    <div
      aria-label={AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY}
      className={peekInChrome ? 'min-w-0 max-w-full' : peekActive ? peekOwner?.kind === 'creative-session' ? 'min-h-0 flex-1 overflow-hidden bg-panel' : 'shrink-0 bg-panel' : 'pointer-events-none absolute bottom-0 left-0 right-0 opacity-0'}
      data-agent-canvas-reply-peek-host="true"
      data-automation-workspace-host="true"
      ref={bindPeekHost}
      role="region"
      tabIndex={-1}
    />
  ) : null;

  return (
    <div
      className={
        // With nothing to show (Ask idle, no peek owner) the manual strip is not drawn at all:
        // an empty bordered box would still stand on the canvas corner.
        peekInChrome && peekActive
          ? 'contents'
          : manualPresentation && !peekRequested
          ? 'hidden'
          : manualPresentation
          ? 'fixed bottom-[var(--statusbar-h)] left-[var(--toolbar-w)] right-auto top-auto z-page flex h-auto max-h-[35vh] w-[min(420px,calc(100vw-var(--toolbar-w)))] flex-col border border-strong bg-panel shadow-floating outline-none'
          : peekActive
          // Peek replaces the full-height geometry outright: `top: auto` plus a
          // bottom anchor above the status bar and an `auto` height, so the
          // strip is exactly as tall as its own content and the rest of the
          // viewport is the photo the proposal is about.
          ? 'fixed bottom-[var(--statusbar-h)] right-0 top-auto z-dialog flex h-auto max-h-[45vh] w-[min(520px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-t border-strong bg-panel shadow-dialog outline-none'
          : presentation === 'sheet'
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'contents'
      }
      data-agent-workspace-sheet={
        peekActive ? 'peek' : undefined
      }
      ref={rootRef}
    >
      {modalActive ? <span className="sr-only" id="agent-workspace-modal-title">
        {CREATIVE_PARTNER_HOST_COPY.title}
      </span> : null}
      <AgentWorkspacePeekProvider value={peekContext}>
      {column}
      {peekInChrome ? createPortal(peekSurface, noticeSeat) : peekSurface}
      </AgentWorkspacePeekProvider>
    </div>
  );
}

