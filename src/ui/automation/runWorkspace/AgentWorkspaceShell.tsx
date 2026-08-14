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
import { PanelBottomClose, PanelBottomOpen, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";

import { automationExecutionGate } from "@/lib/automation/recipe/executionGate";
import { useAgentWorkspaceStore } from "@/lib/agentWorkspaceLayout";
import { AgentRunWorkspace } from "@/ui/automation/AgentRunWorkspace";
import { useAgentRunLedgerHost } from "@/ui/automation/runWorkspace/AgentRunRegion";
import { ConfirmDialog, IconButton, Tooltip } from "@/ui/primitives";

/**
 * The first thing a person should be able to touch when the workspace opens is
 * the thing they came to use: the goal field, or — mid-run — the current
 * primary action. Same selector the narrow dock drawer already used, kept in
 * one place now that there is one agent home.
 */
const AGENT_RUN_FOCUS_SELECTOR =
  "[data-agent-run-primary-action]:not(:disabled), #agent-run-goal";

/**
 * Focus retries across a few frames: `AgentRunWorkspace` mounts several of its
 * surfaces behind their own `Suspense`, so the goal field can appear one or
 * two frames after the column does. Bounded, and it yields the moment the
 * person moves focus themselves.
 */
const FOCUS_MAX_FRAMES = 30;

function useAgentWorkspaceOpeningFocus(
  bodyRef: RefObject<HTMLDivElement>,
  focusRequest: number,
): void {
  useEffect(() => {
    let frame = 0;
    let attempt = 0;

    const claimFocus = () => {
      const body = bodyRef.current;
      const target = body?.querySelector<HTMLElement>(AGENT_RUN_FOCUS_SELECTOR);
      const active = typeof document === "undefined" ? null : document.activeElement;

      if (target) {
        // Never take focus away from somewhere the person deliberately put it.
        if (active === null || active === document.body || body?.contains(active)) {
          target.focus({ preventScroll: true });
        }
        return;
      }

      attempt += 1;
      if (attempt < FOCUS_MAX_FRAMES && typeof window !== "undefined") {
        frame = window.requestAnimationFrame(claimFocus);
      }
    };

    frame = window.requestAnimationFrame(claimFocus);
    return () => window.cancelAnimationFrame(frame);
  }, [bodyRef, focusRequest]);
}

export interface AgentWorkspaceShellProps {
  /**
   * `column` sits beside the canvas in AppShell's main grid. `sheet` is the
   * narrow-viewport presentation: a full-height dialog over the canvas, since
   * below ~900 px there is no canvas left to stage beside a 380 px column.
   */
  readonly presentation: "column" | "sheet";
  /** Restores whatever dock was on screen before the agent opened. */
  readonly onClose: () => void;
}

export function AgentWorkspaceShell({ onClose, presentation }: AgentWorkspaceShellProps) {
  const ledgerOpen = useAgentWorkspaceStore((state) => state.ledgerOpen);
  const toggleLedger = useAgentWorkspaceStore((state) => state.toggleLedger);
  const focusRequest = useAgentWorkspaceStore((state) => state.focusRequest);
  const liveRunGuard = useAgentWorkspaceStore((state) => state.liveRunGuard);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bindLedgerHost = useAgentRunLedgerHost();
  const executionAvailable = automationExecutionGate.getCapability().available;

  useAgentWorkspaceOpeningFocus(bodyRef, focusRequest);

  // Closing unmounts `AgentRunWorkspace`, which discards a nonterminal
  // run, its receipts, and its journal. "Clear Run & Receipts" states that
  // cost before taking it; the Close control owes the same honesty, so it
  // confirms exactly while a run is nonterminal. A plain close — no live
  // run — stays one click.
  const requestClose = useCallback(() => {
    if (liveRunGuard) {
      setConfirmingClose(true);
      return;
    }

    onClose();
  }, [liveRunGuard, onClose]);

  const handleSheetKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      // The column is ordinary chrome and must not swallow Escape — the
      // workspace's own shortcuts (Esc stops a run) live inside it. Only the
      // narrow sheet, which is a real dialog over the canvas, closes on Escape,
      // and only from its own chrome rather than from inside the run surface.
      if (presentation !== "sheet" || event.key !== "Escape") {
        return;
      }

      if (event.target instanceof Node && bodyRef.current?.contains(event.target)) {
        return;
      }

      requestClose();
    },
    [presentation, requestClose],
  );

  const ledgerToggle = (
    <Tooltip
      content={ledgerOpen ? "Hide the run ledger" : "Show past runs and receipts"}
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
      aria-label="Agent workspace"
      className={
        presentation === "sheet"
          ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          : "flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-strong bg-panel"
      }
      data-agent-workspace-column={presentation}
      // The editor's global keymap yields inside
      // `[data-automation-workspace-host]` (`isAutomationWorkspaceTarget`,
      // src/lib/keymap.ts). `AgentRunWorkspace`'s own root sets it, which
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
      <header className="flex min-h-11 shrink-0 items-center justify-end gap-2 border-b border-strong bg-app px-4">
        {ledgerToggle}
        <Tooltip content="Close the Agent workspace" side="bottom">
          <IconButton
            className="h-11 w-11"
            label="Close the Agent workspace"
            onClick={requestClose}
            size="sm"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
        <ConfirmDialog
          body="A run is still live in this workspace. Closing it discards this run, its receipts, and its journal. Edits the run already applied are kept and stay undoable in History."
          cancelLabel="Keep Working"
          confirmLabel="Close & Discard Run"
          onConfirm={onClose}
          onOpenChange={setConfirmingClose}
          open={confirmingClose}
          title="Close the Agent Workspace?"
        />
      </header>
      <div
        className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden"
        data-agent-workspace-body="true"
        ref={bodyRef}
      >
        <AgentRunWorkspace
          executionAvailable={executionAvailable}
          presentation="workspace"
        />
      </div>
    </div>
  );

  const ledger = (
    <section
      aria-label="Run ledger"
      className={
        presentation === "sheet"
          ? "shrink-0 border-t border-strong bg-panel"
          : "min-w-0 border-t border-strong bg-panel"
      }
      data-agent-workspace-ledger={ledgerOpen ? "open" : "closed"}
      // Required, not decorative. The receipt tail and the run history are
      // rendered from inside `AgentRunWorkspace` — under its own boundary —
      // but this drawer *portals* them here, and a React portal moves the DOM
      // node out of that ancestor chain even though the React tree is
      // unchanged. `isAutomationWorkspaceTarget` walks the DOM with
      // `closest()`, so without this the drawer's controls would sit outside
      // the boundary they were written under.
      data-automation-workspace-host="true"
      id="agent-workspace-ledger"
      style={presentation === "column" ? { gridColumn: "2 / -1", gridRow: 2 } : undefined}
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
            ? "max-h-[38vh] min-w-0 overflow-y-auto overflow-x-hidden p-4"
            : "hidden"
        }
        ref={bindLedgerHost}
      />
    </section>
  );

  return (
    <div
      aria-label={presentation === "sheet" ? "Agent Run" : undefined}
      aria-modal={presentation === "sheet" ? true : undefined}
      className={
        presentation === "sheet"
          ? "fixed inset-y-0 right-0 z-50 flex w-[min(520px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-strong bg-panel shadow-2xl shadow-black/45 outline-none"
          : "contents"
      }
      data-agent-workspace-sheet={
        presentation === "sheet" ? "open" : undefined
      }
      onKeyDown={handleSheetKeyDown}
      role={presentation === "sheet" ? "dialog" : undefined}
    >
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
    </div>
  );
}
