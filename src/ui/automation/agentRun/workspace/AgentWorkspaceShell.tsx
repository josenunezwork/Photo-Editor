/*
 * IMP30 Lane A — the Agent workspace container.
 *
 * The shape (see .codex/imp30-agent-ux-foundation.md):
 *
 *   ┌───────────────────────────────┬──────────────────────────────┐
 *   │                               │  INTAKE                      │
 *   │   STAGE                       ├──────────────────────────────┤
 *   │   the canvas, unchanged       │  STREAM                      │
 *   │   the agent's work is here    ├──────────────────────────────┤
 *   │                               │  DECISION                    │
 *   ├───────────────────────────────┴──────────────────────────────┤
 *   │  LEDGER — collapsible drawer: history, receipts               │
 *   └───────────────────────────────────────────────────────────────┘
 *
 * The canvas stays visible on purpose: the agent's work is *on the image*, and
 * a surface that hides the canvas to show text about the canvas is the wrong
 * surface. So this is a column beside the stage, not a modal over it.
 *
 * This file is the container only. The three regions' contents come from
 * `AgentRunWorkspace`, which renders each leaf component into the matching
 * `AgentRunRegion` slot; lanes B–E style those leaves.
 *
 * Everything here is behind AppShell's `lazy()` boundary, and every module it
 * reaches is routed to the `agent-lazy/` segment by vite.config.ts, so opening
 * the agent is still the only thing that downloads the agent (ADR 0024).
 */
import { PanelBottomClose, PanelBottomOpen, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from 'react';

import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import {
  isActiveRadixFocusGuard,
  isInsideOpenGimpshopFocusLayer,
} from '@/lib/shell/focusLayer';
import { AgentRunWorkspace } from '@/ui/automation/agentRun/AgentRunWorkspace';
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
import { captureUnsubmittedGoalOnClose } from './retainedGoalDraft';
import { useAgentRunLedgerHost } from '@/ui/automation/agentRun/run/AgentRunRegion';
import { Dialog, IconButton, Tooltip } from '@/ui/primitives';
import {
  CONFIRM_DIALOG_ACCESSIBILITY,
  CONFIRM_DIALOG_BUSY_LABEL,
  confirmationErrorMessage,
} from '@/ui/primitives/ConfirmDialog';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { askCardStandsOnCanvasCorner, CANVAS_VIEW_BAR_SELECTOR } from '@/ui/canvas/overlay/canvasCornerSeats';

/**
 * F6-2 — the counterpart to `AUTOPILOT_COPY.title`, in that entry's own seat: the
 * first control of the legacy surface's group, after the shared Ask/Autopilot switch
 * that opens the header row.
 *
 * Entering Autopilot replaces the reviewed surface whole and this header then
 * withdraws its own controls, so the posture had no return: the only in-product
 * route that reset it was the palette's **Focus Automation**, which does not say
 * it switches posture. The label names the surface it returns TO, and it is the
 * name that surface already publishes — the workspace dialog's own accessible
 * name and the command palette's alias title are both "Agent Run".
 */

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
  focusSelector = AGENT_RUN_FOCUS_SELECTOR,
): void {
  useEffect(() => {
    if (!enabled) return;
    const body = bodyRef.current;
    const root = rootRef.current;
    if (!body || !root) return;
    const openingActive = document.activeElement;
    if (
      openingActive instanceof Element &&
      ((root.contains(openingActive) && openingActive !== root) ||
        isInsideOpenGimpshopFocusLayer(openingActive) ||
        isActiveRadixFocusGuard(openingActive))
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
      target.focus({ preventScroll: true });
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
    return stop;
  }, [bodyRef, enabled, focusRequest, focusSelector, rootRef]);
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

/**
 * AX9. The close confirm's three doors, in words. Both bodies keep the two
 * clauses the unit and e2e proofs pin verbatim — "discards this run, its
 * receipts, and its journal" and "stay undoable in History" — and neither
 * promises anything about the provider.
 */
const CLOSE_WORKSPACE_TITLE = 'Close the Agent Workspace?';
const CLOSE_WORKSPACE_BODY_WITH_PARK =
  'A run is still live in this workspace. Park Run & Close saves a local recovery checkpoint to Jobs first, so you can pick it up later; Close & Discard Run discards this run, its receipts, and its journal. Either way, edits the run already applied are kept and stay undoable in History.';
const CLOSE_WORKSPACE_BODY_WITHOUT_PARK =
  'A run is still live in this workspace. Closing it discards this run, its receipts, and its journal. Edits the run already applied are kept and stay undoable in History. The run is mid-action with no safe point to save, so Stop it first if you want to park it for later.';
const PARK_FAILED_MESSAGE =
  'The recovery checkpoint could not be saved, so nothing was closed. The run is still here — try again, or Stop it first.';

/**
 * AX9. A shell-local three-door close confirm, deliberately NOT an extension
 * of the shared `ConfirmDialog` primitive: `src/ui/primitives/` is
 * boot-critical and install-precached with almost no byte headroom, while
 * this shell lives in the on-demand agent graph — so the third door pays
 * against the agent budget instead (the §3A fallback of the AX9 spec). The
 * a11y contract and busy label are imported from the primitive, never
 * retyped. A failed park leaves the dialog open with a recovery message; the
 * workspace is never closed on a failed park.
 */
function CloseWorkspaceConfirmDialog({
  onClose,
  onOpenChange,
  open,
  parkAndClose,
  parkOffered,
}: {
  readonly onClose: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly parkAndClose: () => Promise<void>;
  readonly parkOffered: boolean;
}) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const [busyAction, setBusyAction] = useState<'park' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = busyAction !== null;

  const attempt = async (
    action: 'park' | 'discard',
    perform: () => void | Promise<void>,
  ) => {
    if (busy) return;
    setBusyAction(action);
    setError(null);
    try {
      await perform();
      onOpenChange(false);
    } catch (attemptError) {
      setError(confirmationErrorMessage(attemptError));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <Dialog
      description={
        parkOffered
          ? CLOSE_WORKSPACE_BODY_WITH_PARK
          : CLOSE_WORKSPACE_BODY_WITHOUT_PARK
      }
      descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
      dismissable={CONFIRM_DIALOG_ACCESSIBILITY.dismissable}
      initialFocusRef={cancelButtonRef}
      onOpenChange={onOpenChange}
      open={open}
      role={CONFIRM_DIALOG_ACCESSIBILITY.role}
      showCloseButton={CONFIRM_DIALOG_ACCESSIBILITY.showCloseButton}
      title={CLOSE_WORKSPACE_TITLE}
    >
      <div aria-busy={busy} className={DIALOG_FOOTER_CLASS + ' mt-4'}>
        {error ? (
          <p
            className="mr-auto rounded border border-danger bg-danger-surface px-2 py-1 text-[11px] leading-4 text-primary"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          disabled={busy}
          onClick={() => onOpenChange(false)}
          ref={cancelButtonRef}
          type="button"
        >
          Keep Working
        </button>
        {parkOffered ? (
          <button
            className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            disabled={busy}
            onClick={() => void attempt('park', parkAndClose)}
            type="button"
          >
            {busyAction === 'park' ? CONFIRM_DIALOG_BUSY_LABEL : 'Park Run & Close'}
          </button>
        ) : null}
        <button
          className="focus-ring-danger min-h-11 rounded border border-danger bg-danger-action ring-1 ring-inset ring-danger px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover"
          disabled={busy}
          onClick={() => void attempt('discard', onClose)}
          type="button"
        >
          {busyAction === 'discard' ? CONFIRM_DIALOG_BUSY_LABEL : 'Close & Discard Run'}
        </button>
      </div>
    </Dialog>
  );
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
  onClose,
  onRequestSheetMode,
  presentation,
  returnFocusRef: _returnFocusRef,
  modalFrameRef,
  sheetMode = 'review',
}: AgentWorkspaceShellProps) {
  const ledgerOpen = useAgentWorkspaceStore((state) => state.ledgerOpen);
  const toggleLedger = useAgentWorkspaceStore((state) => state.toggleLedger);
  const focusRequest = useAgentWorkspaceStore((state) => state.focusRequest);
  const liveRunGuard = useAgentWorkspaceStore((state) => state.liveRunGuard);
  const parkable = useAgentWorkspaceStore((state) => state.parkable);
  const parkRun = useAgentWorkspaceStore((state) => state.parkRun);
  const surface = useAgentWorkspaceStore((state) => state.surface);
  const showEditorPanels = useAgentWorkspaceStore((state) => state.showEditorPanels);
  const setSurface = useAgentWorkspaceStore((state) => state.setSurface);
  const [askMounted, setAskMounted] = useState(surface === 'ask');
  useEffect(() => { if (surface === 'ask') setAskMounted(true); }, [surface]);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const ledgerRef = useRef<HTMLElement>(null);
  const bindLedgerHost = useAgentRunLedgerHost();
  const executionAvailable = automationExecutionGate.getCapability().available;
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
  }, [onRequestSheetMode, peekHost, peekRequested]);

  /**
   * In peek the entire review subtree — header with Ledger and Close, the body,
   * and the separately portalled ledger — stays mounted but leaves the
   * accessibility tree and the tab order. `display: none` alone would be
   * enough for AT, but `inert` is what makes a programmatic `focus()` from a
   * stale handler fail closed too.
   */
  useEffect(() => {
    const nodes = [columnRef.current, ledgerRef.current].filter((node): node is HTMLElement => node !== null);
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
    modalActive ? AGENT_RUN_SHEET_FOCUS_SELECTOR : AGENT_RUN_FOCUS_SELECTOR,
  );

  // Closing unmounts `AgentRunWorkspace`, which discards a nonterminal
  // run, its receipts, and its journal. "Clear Run & Receipts" states that
  // cost before taking it; the Close control owes the same honesty, so it
  // confirms exactly while a run is nonterminal. A plain close — no live
  // run — stays one click.
  const requestClose = useCallback(() => {
    if (surface === 'ask') {
      showEditorPanels();
      return;
    }
    if (liveRunGuard) {
      setConfirmingClose(true);
      return;
    }

    captureUnsubmittedGoalOnClose();
    onClose();
  }, [liveRunGuard, onClose, showEditorPanels, surface]);

  // AX9. Park first, close only after the park provably settled. A failed or
  // unavailable park throws so the confirm dialog stays open with a recovery
  // message — closing on a failed park is the exact silent-discard bug the
  // close guard exists to prevent, reintroduced in a nicer wrapper.
  const parkAndClose = useCallback(async () => {
    if (!parkRun) throw new Error(PARK_FAILED_MESSAGE);
    const parked = await parkRun();
    if (parked !== 'parked') throw new Error(PARK_FAILED_MESSAGE);
    onClose();
  }, [onClose, parkRun]);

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

  const ledgerToggle = (
    <Tooltip
      content={ledgerOpen ? 'Hide the run ledger' : 'Show past runs and receipts'}
      side="bottom"
    >
      <button
        aria-controls="agent-workspace-ledger"
        aria-expanded={ledgerOpen}
        className="focus-ring inline-flex min-h-11 shrink-0 items-center gap-2 rounded border border-border bg-panel px-3 text-[13px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
        data-agent-workspace-ledger-toggle="true"
        onClick={toggleLedger}
        type="button"
      >
        {ledgerOpen ? (
          <PanelBottomClose aria-hidden="true" className="h-4 w-4" />
        ) : (
          <PanelBottomOpen aria-hidden="true" className="h-4 w-4" />
        )}
        Ledger
      </button>
    </Tooltip>
  );

  const column = (
    <div
      aria-label={surface === 'ask' ? CREATIVE_PARTNER_HOST_COPY.title : 'Agent workspace'}
      className={
        peekActive || manualPresentation
          ? 'hidden'
          : presentation === 'sheet'
            ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
            : 'flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-strong bg-panel'
      }
      data-agent-workspace-column={presentation}
      ref={columnRef}
      // The editor's global keymap yields inside
      // `[data-automation-workspace-host]` (`isAutomationWorkspaceTarget`,
      // src/lib/shell/keymap.ts). `AgentRunWorkspace`'s own root sets it, which
      // already covers the goal field and the primary action — but this shell
      // adds chrome *outside* that root, so without this the Ledger and Close
      // buttons would leave TOOL_SHORTCUTS live: tabbing to Close and typing
      // "b" would switch the editor to Brush behind the workspace.
      data-automation-workspace-host="true"
      role="region"
    >
      {/*
        Chrome only — deliberately no title. `AgentRunWorkspace` renders its
        own "Agent Run" heading immediately below, and two headings with the
        same name is exactly the kind of duplicated hierarchy this overhaul
        exists to remove. The column is named by the `aria-label` above.
      */}
      {/*
        `min-h-11` alone, with no vertical padding: the controls inside already
        carry their own 44 px targets, and at 390 × 720 every pixel above the
        goal field competes with the primary action for the first screen.
      */}
      {/* Legacy chrome only. Ask carries its own header immediately below, and both of its
          exits now sit together in Advanced Details, so this bar has nothing to hold there. */}
      <header className={surface === 'legacy'
        ? 'flex min-h-11 shrink-0 flex-wrap items-center justify-end gap-2 border-b border-strong bg-app px-4' : 'hidden'}>
        {surface === 'legacy' ? <>
        <button type="button" className="focus-ring mr-auto min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
          disabled={liveRunGuard} title={liveRunGuard ? CREATIVE_PARTNER_HOST_COPY.pilotUnavailable : undefined}
          onClick={() => {
            if (useAgentWorkspaceStore.getState().liveRunGuard) return;
            setSurface('ask');
          }}>
          {CREATIVE_PARTNER_HOST_COPY.openPilot}
        </button>
          {/*
            OAS M4 (ADR 0088, decision 5 of the milestone) — the seat is empty
            because there is nowhere else to go.

            F6-2 put two buttons in one seat: an entry into the Autopilot
            posture and, from inside it, a return. Both existed only because a
            posture replaced this workspace whole — the pre-run chrome, the
            mode tabs and every run region gave way to one panel, so a person
            who entered needed a way back. One surface needs neither.
          */}
          {/*
            OAS M4 (ADR 0088, decision 4 of the milestone): the ledger is the
            RECEIPT for a run, and every run has one. It was withdrawn under
            the one-prompt posture because that posture replaced the reviewed
            workspace whole; now there is one surface, so the drawer and its
            toggle stand for every rung.
          */}
          {ledgerToggle}
          <Tooltip content="Close the Agent workspace" side="bottom">
            <IconButton
              label="Close the Agent workspace"
              onClick={requestClose}
              size="lg"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
          <CloseWorkspaceConfirmDialog
            onClose={onClose}
            onOpenChange={setConfirmingClose}
            open={confirmingClose}
            parkAndClose={parkAndClose}
            parkOffered={parkRun !== null && parkable}
          />
        </> : null}
      </header>
      <div
        className={surface === 'ask' ? 'min-h-0 min-w-0 flex-1 overflow-hidden' : 'min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden'}
        data-agent-workspace-body="true"
        ref={bodyRef}
      >
        <div hidden={surface === 'ask'} className={surface === 'ask' ? 'hidden' : 'contents'}>
        <AgentRunWorkspace
          onViewAutopilotOutput={requestClose}
          recipientActive={surface === 'legacy'}
          executionAvailable={executionAvailable}
          presentation="workspace"
        />
        </div>
        {askMounted ? <div hidden={surface !== 'ask'} className={surface === 'ask' ? 'h-full min-h-0' : 'hidden'}><CreativePartnerWorkspaceHost active={active && surface === 'ask'}
          presentation={manualPresentation ? 'editor-panels' : presentation === 'column' ? 'column' : peekActive ? 'sheet-peek' : 'sheet-review'}
          onLegacy={() => setSurface('legacy')} /></div> : null}
      </div>
    </div>
  );

  const ledger = (
    <section
      aria-label="Run ledger"
      className={
        peekActive || manualPresentation || surface === 'ask'
          ? 'hidden'
          : presentation === 'sheet'
            ? 'shrink-0 border-t border-strong bg-panel'
            : 'min-w-0 border-t border-strong bg-panel'
      }
      data-agent-workspace-ledger={ledgerOpen ? 'open' : 'closed'}
      ref={ledgerRef}
      // Required, not decorative. The receipt tail and the run history are
      // rendered from inside `AgentRunWorkspace` — under its own boundary —
      // but this drawer *portals* them here, and a React portal moves the DOM
      // node out of that ancestor chain even though the React tree is
      // unchanged. `isAutomationWorkspaceTarget` walks the DOM with
      // `closest()`, so without this the drawer's controls would sit outside
      // the boundary they were written under.
      data-automation-workspace-host="true"
      id="agent-workspace-ledger"
      style={presentation === 'column' ? { gridColumn: '2 / -1', gridRow: 2 } : undefined}
    >
      {/*
        The host is mounted whether or not the drawer is expanded, and hidden
        with `display: none` when it is not. If it unmounted, the portal would
        lose its target and the ledger's contents would fall back to rendering
        inline in the column — a closed drawer would *show* the very thing it
        is supposed to put away.
      */}
      <div
        className={
          ledgerOpen
            ? 'max-h-[38vh] min-w-0 overflow-y-auto overflow-x-hidden p-4'
            : 'hidden'
        }
        ref={bindLedgerHost}
      />
    </section>
  );

  return (
    <div
      className={
        // With nothing to show (Ask idle, no peek owner) the manual strip is not drawn at all:
        // an empty bordered box would still stand on the canvas corner.
        manualPresentation && !peekRequested
          ? 'hidden'
          : manualPresentation
          ? 'fixed bottom-[var(--statusbar-h)] left-[var(--toolbar-w)] right-auto top-auto z-30 flex h-auto max-h-[35vh] w-[min(420px,calc(100vw-var(--toolbar-w)))] flex-col border border-strong bg-panel shadow-xl shadow-black/30 outline-none'
          : peekActive
          // Peek replaces the full-height geometry outright: `top: auto` plus a
          // bottom anchor above the status bar and an `auto` height, so the
          // strip is exactly as tall as its own content and the rest of the
          // viewport is the photo the proposal is about.
          ? 'fixed bottom-[var(--statusbar-h)] right-0 top-auto z-50 flex h-auto max-h-[45vh] w-[min(520px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-t border-strong bg-panel shadow-2xl shadow-black/45 outline-none'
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
        {surface === 'ask' ? CREATIVE_PARTNER_HOST_COPY.title : 'Agent Run'}
      </span> : null}
      <AgentWorkspacePeekProvider value={peekContext}>
      {/*
        Keep this wrapper and both children mounted across the column ↔ sheet
        breakpoint. Returning a Fragment for column and a nested div for sheet
        changed the React tree shape, remounting AgentRunWorkspace and silently
        discarding a live goal, proposal, journal, and receipts on resize.
        `display: contents` preserves the column children as AppShell grid
        participants without changing their DOM identity.
      */}
      {column}
      {ledger}
      {/*
        The peek host is a SIBLING of the review subtree, never a descendant:
        a portalled control inside content that peek marks `inert` would be a
        focus trap with no way out. It is mounted while a proposal wants the
        canvas so the Shell can measure it before asking for the transition.
      */}
      {peekRequested ? (
        <div
          aria-label={AGENT_CANVAS_REPLY_PEEK_REGION_LABEL_COPY}
          className={peekActive ? peekOwner?.kind === 'creative-session' ? 'min-h-0 flex-1 overflow-hidden bg-panel' : 'shrink-0 bg-panel' : 'pointer-events-none absolute bottom-0 left-0 right-0 opacity-0'}
          data-agent-canvas-reply-peek-host="true"
          // Keyboard ownership is DOM-based, not React-tree-based, so the
          // marker has to travel with the portal target.
          data-automation-workspace-host="true"
          ref={bindPeekHost}
          role="region"
          tabIndex={-1}
        />
      ) : null}
      </AgentWorkspacePeekProvider>
    </div>
  );
}
