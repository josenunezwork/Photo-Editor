/*
 * The Agent workspace's layout state: its own surface, with its own open/closed
 * state, resizable column width and ledger drawer.
 *
 * **It is deliberately independent of `experienceMode`** — opening the agent
 * never rewrites the Essentials/Pro switch, and closing it restores exactly the
 * dock the person had before. The contract is
 * `.codex/imp30-agent-ux-foundation.md`.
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
 * Column sizing: a 380 px floor, a 460 px default and a 640 px ceiling, fixed by
 * `.codex/imp30-agent-ux-foundation.md`.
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
 * The height half of the column-versus-sheet rule. At or below this viewport
 * height the column cannot hold the compacted header, one decision and the
 * composer at once, so the workspace presents as a sheet.
 *
 * Deliberately above the measured cliff: the cliff is computed from today's
 * 101 px decision card, and a taller card (a partial result measures 133 px)
 * would scroll the header again at a threshold sized exactly to it.
 *
 * This answers column-versus-sheet only. The chrome's own compaction is a
 * separate and higher threshold (`ASK_SHORT_CHROME_MAX_HEIGHT` in
 * `AskWorkspaceFrame.tsx`), because between the two the column is kept while
 * the uncompacted header does not fit it. Measurements and the band:
 * `.codex/cp1-ask-experience.md` § 3 (the R72 and R94 amendments).
 */
export const AGENT_WORKSPACE_SHORT_MAX_HEIGHT = 640;

const AGENT_WORKSPACE_WIDTH_KEY = 'gimpshop:agentWorkspaceWidth';
const AGENT_WORKSPACE_LEDGER_KEY = 'gimpshop:agentWorkspaceLedgerOpen';
const AGENT_WORKSPACE_SHARED_WIDTH_KEY = 'gimpshop:agentWorkspaceSharedWidth';
const AGENT_WORKSPACE_DOCK_BESIDE_ASK_KEY = 'gimpshop:agentWorkspaceDockBesideAsk';

/*
 * MAGIC2 W — Ask beside the panels (`.codex/magic2-20261113-ask-everywhere.md`).
 *
 * From 1440 px of window width Ask's column and the panel dock share the row
 * instead of Ask replacing the dock: rail | canvas | 4 px | Ask | 4 px | dock.
 * Ask is narrower there (360 px by default, its own persisted width, so the
 * 460 px column preference is never rewritten by it) and the canvas keeps at
 * least 640 px. The arithmetic at exactly 1440, dock at its 288 px default:
 * Essentials (52 px rail) 1440 − 52 − 4 − 360 − 4 − 288 = 732 px of canvas;
 * Pro (the two-column rail, 88 px) 1440 − 88 − 8 − 360 − 288 = 696 px. A dock
 * widened past 344 px (Pro) or 380 px (Essentials) at 1440 leaves less than
 * 640 px, and the row falls back to today's: Ask replaces the dock.
 */
export const AGENT_WORKSPACE_SHARED_ROW_MIN_VIEWPORT_WIDTH = 1440;
export const AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH = 640;
export const AGENT_WORKSPACE_SHARED_MIN_WIDTH = 360;
export const AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH = 360;
/** The two 4 px separators: canvas | Ask and Ask | dock. */
const AGENT_WORKSPACE_SHARED_ROW_HANDLES_WIDTH = 8;

export function clampAgentWorkspaceSharedWidth(width: number, max = AGENT_WORKSPACE_MAX_WIDTH): number {
  const ceiling = Math.max(AGENT_WORKSPACE_SHARED_MIN_WIDTH, Math.min(AGENT_WORKSPACE_MAX_WIDTH, Math.floor(max)));
  if (!Number.isFinite(width)) return AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH;
  return Math.min(ceiling, Math.max(AGENT_WORKSPACE_SHARED_MIN_WIDTH, Math.round(width)));
}

export interface AgentWorkspaceSharedRowInput {
  readonly viewportWidth: number;
  /** The tool rail's width: 52 px, or 88 px for Pro's two-column rail. */
  readonly toolbarWidth: number;
  /** The dock's own (persisted) width. */
  readonly dockWidth: number;
  /** Ask's persisted shared-row width. */
  readonly preferredWidth: number;
}

/**
 * The largest column Ask may take beside the dock while the canvas keeps its
 * 640 px, or `null` when the row cannot hold Ask's 360 px floor, the dock and
 * that canvas at all (or the window is under 1440 px) — then today's layout
 * stays exactly. Pure: the caller supplies the geometry it is laying out.
 */
export function agentWorkspaceSharedRowMaxWidth(input: Omit<AgentWorkspaceSharedRowInput, 'preferredWidth'>): number | null {
  const { viewportWidth, toolbarWidth, dockWidth } = input;
  if (!Number.isFinite(viewportWidth) || viewportWidth < AGENT_WORKSPACE_SHARED_ROW_MIN_VIEWPORT_WIDTH) return null;
  const room = viewportWidth - toolbarWidth - AGENT_WORKSPACE_SHARED_ROW_HANDLES_WIDTH - dockWidth
    - AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH;
  if (!Number.isFinite(room) || room < AGENT_WORKSPACE_SHARED_MIN_WIDTH) return null;
  return Math.min(AGENT_WORKSPACE_MAX_WIDTH, Math.floor(room));
}

/** Ask's column width in the shared row, or `null` when the row does not fit. */
export function agentWorkspaceSharedRowWidth(input: AgentWorkspaceSharedRowInput): number | null {
  const max = agentWorkspaceSharedRowMaxWidth(input);
  return max === null ? null : clampAgentWorkspaceSharedWidth(input.preferredWidth, max);
}

export type AgentWorkspaceSeating = 'closed' | 'sheet' | 'column' | 'shared-row' | 'editor-panels';

export interface AgentWorkspaceSeatingInput {
  /** Mounted and not hidden behind Hub or Zen. */
  readonly active: boolean;
  readonly surface: 'legacy' | 'ask';
  /** Ask hidden behind the restored dock (today's Show Editor Panels). */
  readonly editorPanelsVisible: boolean;
  readonly presentation: 'column' | 'sheet';
  /** The narrow dock breakpoint (≤ 699 px): no wide dock exists there. */
  readonly narrowDock: boolean;
  /** The editor's own Show Panels choice (Tab); the shared row never overrides it. */
  readonly showPanels: boolean;
  /** Ask's shared-row width, from `agentWorkspaceSharedRowWidth`. */
  readonly sharedRowWidth: number | null;
  /** The remembered choice: the dock stays beside Ask (true) or Ask takes the row alone. */
  readonly dockBesideAsk: boolean;
}

/**
 * Where the workspace sits, in one place. `shared-row` is Ask visible in a
 * column with the dock beside it — Ask's canvas card belongs to
 * `editor-panels` only (Ask hidden), so it can never also appear there.
 * `sharedRowAvailable` says whether Show Editor Panels toggles the dock beside
 * Ask (true) or hides Ask as it always has (false).
 */
export function agentWorkspaceSeating(input: AgentWorkspaceSeatingInput): {
  readonly seating: AgentWorkspaceSeating;
  readonly sharedRowAvailable: boolean;
} {
  if (!input.active) return { seating: 'closed', sharedRowAvailable: false };
  if (input.editorPanelsVisible) return { seating: 'editor-panels', sharedRowAvailable: false };
  if (input.presentation === 'sheet') return { seating: 'sheet', sharedRowAvailable: false };
  const sharedRowAvailable = input.surface === 'ask' && !input.narrowDock && input.showPanels
    && input.sharedRowWidth !== null;
  return {
    seating: sharedRowAvailable && input.dockBesideAsk ? 'shared-row' : 'column',
    sharedRowAvailable,
  };
}

/**
 * Whether the wide panel dock is drawn while the workspace is open: Ask hidden
 * behind it (`editorPanelsVisible`), or the dock beside Ask in the shared row.
 * The readers that gate a dock-hosted action on the dock being there ask this
 * instead of `editorPanelsVisible` alone.
 */
export function agentWorkspaceLeavesDockShown(
  state: Pick<AgentWorkspaceLayoutState, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk'>,
): boolean {
  return !state.open || state.editorPanelsVisible || (state.sharedRowAvailable && state.dockBesideAsk);
}

/** The fields `agentWorkspaceLeavesDockShown` reads changed. */
export function agentWorkspaceDockPresentationChanged(
  next: Pick<AgentWorkspaceLayoutState, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk'>,
  previous: Pick<AgentWorkspaceLayoutState, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk'>,
): boolean {
  return next.open !== previous.open || next.editorPanelsVisible !== previous.editorPanelsVisible
    || next.sharedRowAvailable !== previous.sharedRowAvailable || next.dockBesideAsk !== previous.dockBesideAsk;
}

export function loadAgentWorkspaceSharedWidth(): number {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(AGENT_WORKSPACE_SHARED_WIDTH_KEY)
      : null;
    return raw ? clampAgentWorkspaceSharedWidth(Number(raw)) : AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH;
  } catch {
    return AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH;
  }
}

/** The dock stays beside Ask until the person puts it away; that choice is remembered. */
export function loadAgentWorkspaceDockBesideAsk(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(AGENT_WORKSPACE_DOCK_BESIDE_ASK_KEY)
      : null;
    return raw !== 'false';
  } catch {
    return true;
  }
}

function persistAgentWorkspaceLayoutValue(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // ignore storage quota / availability errors
  }
}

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

/*
 * OAS M6 (root's review, finding 5) — the intake region is named for the
 * surface, not "Ask": that word already names the Creative Partner's door,
 * and two things called Ask on one screen is what the review found. The name
 * is accessible-only on the intake (the region hides its heading); Watch and
 * Decide keep their visible headings.
 */
const AGENT_WORKSPACE_REGION_LABELS: Record<AgentWorkspaceRegionId, string> = {
  decision: 'Decide',
  intake: 'Agent Run',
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
  /** MAGIC2 W — Ask's persisted width while it shares the row with the dock. */
  sharedWidth: number;
  /** MAGIC2 W — remembered: the dock stays beside Ask where the row holds both. */
  dockBesideAsk: boolean;
  /**
   * MAGIC2 W — published by AppShell from `agentWorkspaceSeating`: the row can
   * hold Ask and the dock right now. Presentation state only; it decides what
   * Show Editor Panels does and grants nothing.
   */
  sharedRowAvailable: boolean;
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
  closeWorkspace: () => void;
  setSurface: (surface: 'legacy' | 'ask') => void;
  showEditorPanels: () => void;
  returnToWorkspace: () => void;
  setWidth: (width: number) => void;
  setSharedWidth: (width: number) => void;
  setSharedRowAvailable: (available: boolean) => void;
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
  editorPanelsVisible: false,
  width: loadAgentWorkspaceWidth(),
  sharedWidth: loadAgentWorkspaceSharedWidth(),
  dockBesideAsk: loadAgentWorkspaceDockBesideAsk(),
  sharedRowAvailable: false,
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
  setSurface: (surface) => set((state) => ({ surface, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  // MAGIC2 W — where the row holds Ask and the dock, Show Editor Panels toggles the dock and
  // leaves Ask open (the choice is remembered); elsewhere it hides Ask behind the dock, as always.
  showEditorPanels: () => set((state) => {
    if (!state.open || state.surface !== 'ask') return {};
    if (!state.sharedRowAvailable) return { editorPanelsVisible: true };
    const dockBesideAsk = !state.dockBesideAsk;
    persistAgentWorkspaceLayoutValue(AGENT_WORKSPACE_DOCK_BESIDE_ASK_KEY, dockBesideAsk.toString());
    return { dockBesideAsk };
  }),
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
  setSharedWidth: (width) => {
    const next = clampAgentWorkspaceSharedWidth(width);
    persistAgentWorkspaceLayoutValue(AGENT_WORKSPACE_SHARED_WIDTH_KEY, next.toString());
    set({ sharedWidth: next });
  },
  setSharedRowAvailable: (sharedRowAvailable) =>
    set((state) => state.sharedRowAvailable === sharedRowAvailable ? {} : { sharedRowAvailable }),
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
 * Open the dedicated Agent workspace, and change nothing else: no
 * `setExperienceMode`, no `togglePanels`, no `setAllPanelsCollapsed`, no toast
 * announcing a mode the person did not ask for. Closing the workspace hands the
 * right column straight back to whatever dock was already there.
 *
 * ── OAS M4 (ADR 0088, decision 5 of the milestone) — THE ONE DOOR ────────────
 *
 * There were two: this one, which reset `agentRunPosture` to `'reviewed'`, and
 * `openAutopilotWorkspace()`, which set it to `'autopilot'`. The posture chose
 * between two whole surfaces, so which door a person used decided what they
 * could do — and "Focus Automation Panel" silently took one of them away by
 * calling this function. There is one surface now, so there is one door, and
 * it grants, starts and stops nothing (ADR 0088 invariant 5: the door reuses
 * `editor.window.agent-run`; no command id is added or removed).
 *
 * It answers whether the workspace is now open: `false` only when a live Ask
 * assignment refused to navigate. Every existing caller ignores the value and
 * behaves exactly as before; Ask's own door reads it, because it is the one
 * caller that has a refusal sentence to show.
 */
export function openAgentWorkspace(): boolean {
  const state = useAgentWorkspaceStore.getState();
  if (state.surface === 'ask' && state.askLegacyNavigation && !state.askLegacyNavigation()) return false;
  const next = useAgentWorkspaceStore.getState();
  if (next.surface !== 'legacy') next.setSurface('legacy');
  next.openWorkspace();
  return true;
}

export function closeAgentWorkspace(): void {
  useAgentWorkspaceStore.getState().closeWorkspace();
}
