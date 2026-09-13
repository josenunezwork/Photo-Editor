/*
 * IMP30 Lane A — the Agent workspace's layout state.
 *
 * Agent Run used to live three levels deep inside the Pro dock's
 * "Inspector & precision" accordion, and opening it silently rewrote the whole
 * app to the Pro experience mode. This module is the replacement seam: the
 * agent workspace is its own surface with its own open/closed state, its own
 * resizable column width, and its own ledger drawer. **It is deliberately
 * independent of `experienceMode`** — opening the agent never rewrites the
 * Essentials/Pro switch, and closing it restores exactly the dock the person
 * had before.
 *
 * The module is intentionally free of any `src/ui/automation` import. AppShell
 * and MenuBar are on the eager boot path, so anything they can reach statically
 * lands in the boot chunk; the agent graph must stay behind the `agent-lazy/`
 * boundary (ADR 0024, and the boot-set shape guard in
 * scripts/check-bundle-budget.ts). Only the *shell* components under
 * `src/ui/automation/agentRun/workspace/` are lazy-imported, never this state.
 */
import { create } from 'zustand';

/**
 * Column sizing. The old dock gave Agent Run ~330 px; the foundation contract
 * (.codex/imp30-agent-ux-foundation.md) fixes the new column at a 380 px floor,
 * a 460 px default, and a 640 px ceiling.
 */
export const AGENT_WORKSPACE_MIN_WIDTH = 380;
export const AGENT_WORKSPACE_DEFAULT_WIDTH = 460;
export const AGENT_WORKSPACE_MAX_WIDTH = 640;
export const AGENT_WORKSPACE_KEYBOARD_STEP = 16;
export const AGENT_WORKSPACE_KEYBOARD_LARGE_STEP = 48;

/**
 * Below this the canvas can no longer be a usable stage beside a 380 px
 * column, so the workspace presents as a full-height sheet over the canvas
 * instead. Matches the dock's own narrow breakpoint so the two surfaces never
 * disagree about what "narrow" means.
 */
export const AGENT_WORKSPACE_NARROW_MAX_WIDTH = 899;

/**
 * The height half of the same rule (R72, ledger decision 5 of 2026-09-07).
 *
 * CP1 §3 asks for the panel to be reduced toward its minimum first and for
 * sheet presentation only "when layout cannot satisfy that constraint" — and
 * the constraint is not only horizontal. In the column the Ask surface is the
 * layout viewport minus roughly 109 px of editor chrome, and the compacted
 * chrome still needs the header's 167 px, the composer's 127 px, one decision
 * (101 px for a Keep card) and the body's 32 px compacted floor. Measured in
 * Chromium at 1440 px wide on 2026-09-07: 540 px of viewport height fits with
 * 5 px of body slack, 520 px is 15 px short (header band 152 against 167) and
 * 500 px is 35 px short (132 against 167) — so the header withdraws the
 * involvement selector, which CP1 §3 calls secondary, exactly as R72 reported.
 *
 * The threshold is 640 rather than that measured 535 px cliff for two reasons.
 * 535 is the cliff for *today's* 101 px decision card; the compacted decision
 * band is capped at 40% of the surface and a partial-result card measures 133 px
 * on the phone rows, so a threshold at the cliff would scroll the header again
 * the first time a taller decision is on screen. And 640 was already THE
 * short-viewport number in this experience when R72 landed. R94 (2026-09-07)
 * separated the two questions it was answering: this constant still decides
 * column-versus-sheet, while the chrome's own compaction moved to the higher
 * `ASK_SHORT_CHROME_MAX_HEIGHT` (800, in `AskWorkspaceFrame.tsx`), because
 * between 641 and 775 the column is kept and the uncompacted 248 px header does
 * not fit it. So at or below 640 the chrome compacts *and* the workspace
 * presents as a sheet; between 641 and 800 it compacts and stays a column.
 */
export const AGENT_WORKSPACE_SHORT_MAX_HEIGHT = 640;

const AGENT_WORKSPACE_WIDTH_KEY = 'gimpshop:agentWorkspaceWidth';
const AGENT_WORKSPACE_LEDGER_KEY = 'gimpshop:agentWorkspaceLedgerOpen';

export function clampAgentWorkspaceWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return AGENT_WORKSPACE_DEFAULT_WIDTH;
  }

  return Math.min(
    AGENT_WORKSPACE_MAX_WIDTH,
    Math.max(AGENT_WORKSPACE_MIN_WIDTH, Math.round(width)),
  );
}

export function isNarrowAgentWorkspace(width: number): boolean {
  return Number.isFinite(width) && width <= AGENT_WORKSPACE_NARROW_MAX_WIDTH;
}

export function isShortAgentWorkspace(height: number): boolean {
  return Number.isFinite(height) && height <= AGENT_WORKSPACE_SHORT_MAX_HEIGHT;
}

/**
 * Whether the workspace presents as a sheet over the canvas instead of a column
 * beside it. Both halves of the question are asked here, in one place, so a
 * consumer cannot read one and forget the other: a viewport can fail to hold
 * the column by being too narrow for a usable stage beside it, or by being too
 * short to hold the header, one decision and the composer at once. Pure on
 * purpose — the caller supplies the viewport it is actually laying out for.
 */
export function agentWorkspaceUsesSheet(width: number, height: number): boolean {
  return isNarrowAgentWorkspace(width) || isShortAgentWorkspace(height);
}

export function loadAgentWorkspaceWidth(): number {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(AGENT_WORKSPACE_WIDTH_KEY)
      : null;
    return raw ? clampAgentWorkspaceWidth(Number(raw)) : AGENT_WORKSPACE_DEFAULT_WIDTH;
  } catch {
    return AGENT_WORKSPACE_DEFAULT_WIDTH;
  }
}

export function persistAgentWorkspaceWidth(width: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        AGENT_WORKSPACE_WIDTH_KEY,
        clampAgentWorkspaceWidth(width).toString(),
      );
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

/** The ledger drawer is closed until asked for: it is history, not the run. */
export function loadAgentWorkspaceLedgerOpen(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(AGENT_WORKSPACE_LEDGER_KEY)
      : null;
    return raw === 'true';
  } catch {
    return false;
  }
}

export function persistAgentWorkspaceLedgerOpen(open: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AGENT_WORKSPACE_LEDGER_KEY, open.toString());
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

/**
 * The three stacked regions of the agent column, top to bottom. Each lane of
 * the IMP30 overhaul styles the leaf components inside exactly one of them.
 */
export const AGENT_WORKSPACE_REGION_IDS = ['intake', 'stream', 'decision'] as const;
export type AgentWorkspaceRegionId = (typeof AGENT_WORKSPACE_REGION_IDS)[number];

const AGENT_WORKSPACE_REGION_LABELS: Record<AgentWorkspaceRegionId, string> = {
  decision: 'Decide',
  intake: 'Ask',
  stream: 'Watch',
};

export function agentWorkspaceRegionLabel(region: AgentWorkspaceRegionId): string {
  return AGENT_WORKSPACE_REGION_LABELS[region];
}

export function isAgentWorkspaceRegionId(value: unknown): value is AgentWorkspaceRegionId {
  return typeof value === 'string'
    && (AGENT_WORKSPACE_REGION_IDS as readonly string[]).includes(value);
}

interface AgentWorkspaceLayoutState {
  /** Whether the dedicated agent workspace occupies the right column. */
  open: boolean;
  /** Ask and the legacy workspace share one shell; this preference grants no work. */
  surface: 'legacy' | 'ask';
  /** Presentation preference only; Agent Run decides whether a live task may change it. */
  agentRunPosture: 'reviewed' | 'autopilot';
  /** Restores the manual dock without unmounting the live Ask assignment. */
  editorPanelsVisible: boolean;
  /** Persisted column width in CSS px, always within the clamp. */
  width: number;
  /** Whether the full-width ledger drawer is expanded. */
  ledgerOpen: boolean;
  /**
   * The drawer's portal host. `AgentRunWorkspace` renders its receipt/history
   * content here when the shell is mounted and inline when it is not, so the
   * workspace still renders standalone (every unit test does exactly that).
   */
  ledgerHost: HTMLElement | null;
  /**
   * Bumped by every open request. The shell watches it so a second "Agent
   * Run" click re-focuses the goal even though `open` never changed.
   */
  focusRequest: number;
  /**
   * True throughout every nonterminal run stage. Closing the
   * workspace unmounts `AgentRunWorkspace`, which discards the run, its
   * receipts, and its journal (applied edits stay undoable in History), so
   * the shell's Close control confirms first while this is set — the same
   * cost-stating honesty "Clear Run & Receipts" has. Published by
   * `AgentRunWorkspace` from its own stage; presentation state only, never
   * authority.
   */
  liveRunGuard: boolean;
  /**
   * The guard requested by the ordinary Agent Run lifecycle. Kept separately
   * from the effective guard so an in-flight Autopilot admission cannot be
   * cleared by an ordinary Stop while its preparation is still unwinding.
   */
  requestedLiveRunGuard: boolean;
  /**
   * Ephemeral Autopilot admission leases. This contains no task, document,
   * provider, or authority state; it only keeps close/navigation presentation
   * guarded across a workspace unmount and remount.
   */
  autopilotPreparationCount: number;
  /** Host-owned safe exit only; absent before Ask mounts. No editing or publication authority. */
  askLegacyNavigation: (() => boolean) | null;
  /**
   * AX9. Whether a park — a deliberate safe-boundary checkpoint save before
   * closing — could actually be written right now. Published by
   * `AgentRunWorkspace` from the exact predicate its checkpoint writer already
   * refuses on, so the shell never offers a park the writer would decline.
   * Presentation state only, never authority.
   */
  parkable: boolean;
  /**
   * AX9. The park callback the shell's close confirm awaits. Like
   * `liveRunGuard` above, this is a lifetime-scoped presentation channel and
   * grants nothing: it closes over no proposal and no consent, and the only
   * thing it can cause is the same local checkpoint write the workspace's own
   * auto-save makes at every safe boundary. Set by `AgentRunWorkspace` while
   * mounted; null whenever no workspace can park.
   */
  parkRun: (() => Promise<'parked' | 'unavailable'>) | null;
}

interface AgentWorkspaceLayoutActions {
  openWorkspace: () => void;
  setAgentRunPosture: (posture: 'reviewed' | 'autopilot') => void;
  closeWorkspace: () => void;
  setSurface: (surface: 'legacy' | 'ask') => void;
  showEditorPanels: () => void;
  returnToWorkspace: () => void;
  setWidth: (width: number) => void;
  setLedgerOpen: (open: boolean) => void;
  toggleLedger: () => void;
  setLedgerHost: (host: HTMLElement | null) => void;
  setLiveRunGuard: (liveRunGuard: boolean) => void;
  setAskLegacyNavigation: (navigate: (() => boolean) | null) => void;
  setParkable: (parkable: boolean) => void;
  setParkRun: (parkRun: (() => Promise<'parked' | 'unavailable'>) | null) => void;
}

export type AgentWorkspaceLayoutStore =
  AgentWorkspaceLayoutState & AgentWorkspaceLayoutActions;

function effectiveLiveRunGuard(
  requestedLiveRunGuard: boolean,
  autopilotPreparationCount: number,
): boolean {
  return requestedLiveRunGuard || autopilotPreparationCount > 0;
}

export const useAgentWorkspaceStore = create<AgentWorkspaceLayoutStore>((set) => ({
  open: false,
  surface: 'legacy',
  agentRunPosture: 'reviewed',
  editorPanelsVisible: false,
  width: loadAgentWorkspaceWidth(),
  ledgerOpen: loadAgentWorkspaceLedgerOpen(),
  ledgerHost: null,
  focusRequest: 0,
  liveRunGuard: false,
  requestedLiveRunGuard: false,
  autopilotPreparationCount: 0,
  askLegacyNavigation: null,
  parkable: false,
  parkRun: null,
  openWorkspace: () =>
    set((state) => ({ open: true, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  closeWorkspace: () => set({ open: false, editorPanelsVisible: false }),
  setAgentRunPosture: (agentRunPosture) => set({ agentRunPosture }),
  setSurface: (surface) => set((state) => ({ surface, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  showEditorPanels: () => set((state) => state.open && state.surface === 'ask' ? { editorPanelsVisible: true } : {}),
  returnToWorkspace: () => set((state) => ({ editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  setLiveRunGuard: (requestedLiveRunGuard) =>
    set((state) => ({
      requestedLiveRunGuard,
      liveRunGuard: effectiveLiveRunGuard(
        requestedLiveRunGuard,
        state.autopilotPreparationCount,
      ),
    })),
  setAskLegacyNavigation: (askLegacyNavigation) => set({ askLegacyNavigation }),
  setParkable: (parkable) => set({ parkable }),
  setParkRun: (parkRun) => set({ parkRun }),
  setWidth: (width) => {
    const next = clampAgentWorkspaceWidth(width);
    persistAgentWorkspaceWidth(next);
    set({ width: next });
  },
  setLedgerOpen: (open) => {
    persistAgentWorkspaceLedgerOpen(open);
    set({ ledgerOpen: open });
  },
  toggleLedger: () =>
    set((state) => {
      const next = !state.ledgerOpen;
      persistAgentWorkspaceLedgerOpen(next);
      return { ledgerOpen: next };
    }),
  setLedgerHost: (host) => set({ ledgerHost: host }),
}));

/**
 * Keeps shell navigation guarded while Autopilot admission is preparing.
 *
 * The lease is intentionally local-only and ephemeral. It carries no task
 * authority and is not reset by opening or closing the workspace, so a
 * remounted workspace cannot lose the close guard before its pending admission
 * settles. Calling the returned release more than once is harmless.
 */
export function acquireAgentAutopilotPreparationV1(): () => void {
  let released = false;

  useAgentWorkspaceStore.setState((state) => {
    const autopilotPreparationCount = state.autopilotPreparationCount + 1;
    return {
      autopilotPreparationCount,
      liveRunGuard: effectiveLiveRunGuard(
        state.requestedLiveRunGuard,
        autopilotPreparationCount,
      ),
    };
  });

  return () => {
    if (released) return;
    released = true;

    useAgentWorkspaceStore.setState((state) => {
      const autopilotPreparationCount = Math.max(0, state.autopilotPreparationCount - 1);
      return {
        autopilotPreparationCount,
        liveRunGuard: effectiveLiveRunGuard(
          state.requestedLiveRunGuard,
          autopilotPreparationCount,
        ),
      };
    });
  };
}

/**
 * Open the dedicated Agent workspace.
 *
 * This is the whole fix for the old entry point: it changes nothing except
 * this surface. No `setExperienceMode`, no `togglePanels`, no
 * `setAllPanelsCollapsed`, no toast announcing a mode the person did not ask
 * for. Closing the workspace hands the right column straight back to whatever
 * dock was already there.
 */
export function openAgentWorkspace(): void {
  const state = useAgentWorkspaceStore.getState();
  if (state.surface === 'ask' && state.askLegacyNavigation && !state.askLegacyNavigation()) return;
  const next = useAgentWorkspaceStore.getState();
  next.setAgentRunPosture('reviewed');
  if (next.surface !== 'legacy') next.setSurface('legacy');
  next.openWorkspace();
}

/** Routes from Ask to the dedicated Autopilot composer; it grants no task. */
export function openAutopilotWorkspace(): boolean {
  const state = useAgentWorkspaceStore.getState();
  if (state.surface === 'ask' && state.askLegacyNavigation && !state.askLegacyNavigation()) return false;
  const next = useAgentWorkspaceStore.getState();
  next.setAgentRunPosture('autopilot');
  if (next.surface !== 'legacy') next.setSurface('legacy');
  next.openWorkspace();
  return true;
}

export function closeAgentWorkspace(): void {
  useAgentWorkspaceStore.getState().closeWorkspace();
}
