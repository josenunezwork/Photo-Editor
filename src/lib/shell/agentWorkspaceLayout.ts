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

export const useAgentWorkspaceStore = create<AgentWorkspaceLayoutStore>((set) => ({
  open: false,
  surface: 'legacy',
  editorPanelsVisible: false,
  width: loadAgentWorkspaceWidth(),
  ledgerOpen: loadAgentWorkspaceLedgerOpen(),
  ledgerHost: null,
  focusRequest: 0,
  liveRunGuard: false,
  askLegacyNavigation: null,
  parkable: false,
  parkRun: null,
  openWorkspace: () =>
    set((state) => ({ open: true, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  closeWorkspace: () => set({ open: false, editorPanelsVisible: false }),
  setSurface: (surface) => set((state) => ({ surface, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  showEditorPanels: () => set((state) => state.open && state.surface === 'ask' ? { editorPanelsVisible: true } : {}),
  returnToWorkspace: () => set((state) => ({ editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  setLiveRunGuard: (liveRunGuard) => set({ liveRunGuard }),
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
  if (useAgentWorkspaceStore.getState().surface !== 'legacy') useAgentWorkspaceStore.getState().setSurface('legacy');
  useAgentWorkspaceStore.getState().openWorkspace();
}

export function closeAgentWorkspace(): void {
  useAgentWorkspaceStore.getState().closeWorkspace();
}
