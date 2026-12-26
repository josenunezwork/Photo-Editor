/*
 * The Agent workspace's layout state: its own surface, with its own open/closed
 * state, resizable column width and ledger drawer.
 *
 * **It is deliberately independent of `experienceMode`** — opening the agent
 * never rewrites the Essentials/Pro switch, and closing it restores exactly the
 * dock the person had before.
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
 * Column sizing: a 380 px floor, a 460 px default and a 640 px ceiling.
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
 * the uncompacted header does not fit it. Measured at 1440 px wide: the
 * compacted header needs 167 px and gets 132 at a height of 500 px; the
 * uncompacted one needs 248 px, which it has from a height of 775 px.
 */
export const AGENT_WORKSPACE_SHORT_MAX_HEIGHT = 640;

export const ASK_PHOTO_OPEN_KEY = 'gimpshop:showAskOnPhotoOpen';

export function loadShowAskOnPhotoOpen(): boolean {
  try {
    const saved = localStorage.getItem(ASK_PHOTO_OPEN_KEY);
    return saved !== 'false';
  } catch { return true; }
}

const AGENT_WORKSPACE_WIDTH_KEY = 'gimpshop:agentWorkspaceWidth';
const AGENT_WORKSPACE_LEDGER_KEY = 'gimpshop:agentWorkspaceLedgerOpen';
const AGENT_WORKSPACE_SHARED_WIDTH_KEY = 'gimpshop:agentWorkspaceSharedWidth';
const AGENT_WORKSPACE_DOCK_BESIDE_ASK_KEY = 'gimpshop:agentWorkspaceDockBesideAsk';

/** Script twin of `--toolbar-w` (`3.25rem`) at 16 px root text; the same in Essentials and Pro. */
export const TOOL_RAIL_WIDTH = 52;

/** Live pixel width of `--toolbar-w`, scaling with the browser's root text size. */
export function readToolRailWidth(): number {
  if (typeof document === 'undefined') return TOOL_RAIL_WIDTH;
  const rootSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(rootSize) && rootSize > 0 ? Math.round((TOOL_RAIL_WIDTH / 16) * rootSize) : TOOL_RAIL_WIDTH;
}

/*
 * Ask and the panel dock share a desktop row when the photo keeps a usable width:
 * rail | canvas | 4 px | Ask | 4 px | dock. The separate shared-width preference
 * keeps resizing this row from overwriting the ordinary column's width.
 * At 1280 px, a 360 px Ask and 240 px dock leave 620 px for the photo. Wider panels fall back to the single column
 * whenever they would leave less than 560 px for the photo.
 */
export const AGENT_WORKSPACE_SHARED_ROW_MIN_VIEWPORT_WIDTH = 1280;
export const AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH = 560;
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
  /** The tool rail's width (`TOOL_RAIL_WIDTH`). */
  readonly toolbarWidth: number;
  /** The dock's own (persisted) width. */
  readonly dockWidth: number;
  /** Ask's persisted shared-row width. */
  readonly preferredWidth: number;
}

/**
 * The largest column Ask may take beside the dock while the canvas keeps its
 * 560 px, or `null` when the row cannot hold Ask's 360 px floor, the dock and
 * that canvas at all (or the window is under 1280 px) — then today's layout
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
  /** Older layout preference retained for compatibility; entry always leaves the panel rail reachable. */
  readonly dockBesideAsk: boolean;
}

/**
 * Where the workspace sits, in one place. `shared-row` is Ask visible in a
 * column with the dock beside it — Ask's canvas card belongs to
 * `editor-panels` only (Ask hidden), so it can never also appear there.
 * `sharedRowAvailable` says whether Show Editor Panels expands the session-only
 * rail beside Ask (true) or hides Ask behind the manual dock (false).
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
    seating: sharedRowAvailable ? 'shared-row' : 'column',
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
  state: Pick<AgentWorkspaceLayoutState, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk' | 'askDockExpanded'>,
): boolean {
  return !state.open || state.editorPanelsVisible || (state.sharedRowAvailable && state.askDockExpanded);
}

/** The fields `agentWorkspaceLeavesDockShown` reads changed. */
export function agentWorkspaceDockPresentationChanged(
  next: Pick<AgentWorkspaceLayoutState, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk' | 'askDockExpanded'>,
  previous: Pick<AgentWorkspaceLayoutState, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk' | 'askDockExpanded'>,
): boolean {
  return next.open !== previous.open || next.editorPanelsVisible !== previous.editorPanelsVisible
    || next.sharedRowAvailable !== previous.sharedRowAvailable || next.askDockExpanded !== previous.askDockExpanded;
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

export interface SavedEditorAskContext {
  readonly open: boolean;
  readonly surface: 'legacy' | 'ask';
  readonly showAskOnPhotoOpen: boolean;
  readonly editorPanelsVisible: boolean;
  readonly askDockExpanded: boolean;
  readonly projectScopeId: string | null;
}

interface AgentWorkspaceLayoutState {
  /** Whether the dedicated agent workspace occupies the right column. */
  open: boolean;
  retained: boolean;
  automatic: boolean;
  pendingPhotoId: string | null;
  /** Session-only project scope captured by an explicit Ask navigation from the Library. */
  projectScopeId: string | null;
  /** Session-only project whose Ask seat is open beside the Project Hub; retired when leaving that project or the Hub. */
  hubAskProjectId: string | null;
  /** Editor Ask state captured when Hub Ask opens, restored when Hub Ask ends. */
  editorAskBeforeHub: SavedEditorAskContext | null;
  /** Active transient Keep/Inspect leases started from Hub Ask so temporary document tabs do not retire Hub Ask. */
  hubAskTransientLeaseCount: number;
  /** Ask Keeps running from a project page, each saving its photos behind it: the page stays in reach but writes nothing. */
  hubKeepCount: number;
  showAskOnPhotoOpen: boolean;
  /** Ask and the legacy workspace share one shell; this preference grants no work. */
  surface: 'legacy' | 'ask';
  /** Restores the manual dock without unmounting the live Ask assignment. */
  editorPanelsVisible: boolean;
  /** Persisted column width in CSS px, always within the clamp. */
  width: number;
  /** MAGIC2 W — Ask's persisted width while it shares the row with the dock. */
  sharedWidth: number;
  /** Older persisted preference retained for automatic-photo-open eligibility. */
  dockBesideAsk: boolean;
  /**
   * MAGIC2 W — published by AppShell from `agentWorkspaceSeating`: the row can
   * hold Ask and the dock right now. Presentation state only; it decides what
   * Show Editor Panels does and grants nothing.
   */
  sharedRowAvailable: boolean;
  /** Session-only: a person has opened the dock beside Ask. Folding never edits the panel layout. */
  askDockExpanded: boolean;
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
  reservePhoto: (documentId: string | null) => void;
  revealPhoto: (documentId: string) => void;
  setShowAskOnPhotoOpen: (show: boolean) => void;
  openWorkspace: () => void;
  closeWorkspace: () => void;
  openHubProjectAsk: (projectId: string) => boolean;
  retireHubProjectAsk: () => void;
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
  retained: false,
  automatic: false,
  pendingPhotoId: null,
  projectScopeId: null,
  hubAskProjectId: null,
  editorAskBeforeHub: null,
  hubAskTransientLeaseCount: 0,
  hubKeepCount: 0,
  showAskOnPhotoOpen: loadShowAskOnPhotoOpen(),
  surface: 'ask',
  editorPanelsVisible: false,
  width: loadAgentWorkspaceWidth(),
  sharedWidth: loadAgentWorkspaceSharedWidth(),
  dockBesideAsk: loadAgentWorkspaceDockBesideAsk(),
  sharedRowAvailable: false,
  askDockExpanded: false,
  ledgerOpen: loadAgentWorkspaceLedgerOpen(),
  ledgerHost: null,
  focusRequest: 0,
  liveRunGuard: false,
  requestedLiveRunGuard: false,
  autopilotPreparationCount: 0,
  askLegacyNavigation: null,
  parkable: false,
  parkRun: null,
  reservePhoto: (pendingPhotoId) => set((state) => {
    const before = state.editorAskBeforeHub;
    return {
      ...(before
        ? {
            open: before.open,
            surface: before.surface,
            showAskOnPhotoOpen: before.showAskOnPhotoOpen,
            editorPanelsVisible: before.editorPanelsVisible,
            askDockExpanded: before.askDockExpanded,
          }
        : state.hubAskProjectId !== null
          ? { open: false, editorPanelsVisible: false, askDockExpanded: false }
          : {}),
      hubAskProjectId: null,
      editorAskBeforeHub: null,
      pendingPhotoId,
      projectScopeId: null,
    };
  }),
  revealPhoto: (documentId) => set(state => state.pendingPhotoId === documentId && state.showAskOnPhotoOpen
    ? { pendingPhotoId: null, open: true, retained: true, automatic: true, editorPanelsVisible: false, askDockExpanded: false } : {}),
  setShowAskOnPhotoOpen: (showAskOnPhotoOpen) => {
    persistAgentWorkspaceLayoutValue(ASK_PHOTO_OPEN_KEY, String(showAskOnPhotoOpen));
    set({ showAskOnPhotoOpen, pendingPhotoId: null });
  },
  openWorkspace: () => {
    persistAgentWorkspaceLayoutValue(ASK_PHOTO_OPEN_KEY, 'true');
    set((state) => ({ hubAskProjectId: null, editorAskBeforeHub: null, open: true, retained: true, automatic: false, pendingPhotoId: null, showAskOnPhotoOpen: true, editorPanelsVisible: false, focusRequest: state.focusRequest + 1, askDockExpanded: state.open && state.hubAskProjectId === null ? state.askDockExpanded : false }));
  },
  closeWorkspace: () => {
    persistAgentWorkspaceLayoutValue(ASK_PHOTO_OPEN_KEY, 'false');
    set({ hubAskProjectId: null, editorAskBeforeHub: null, open: false, pendingPhotoId: null, showAskOnPhotoOpen: false, editorPanelsVisible: false, askDockExpanded: false });
  },
  openHubProjectAsk: (projectId) => {
    let opened = false;
    set((state) => {
      if (state.liveRunGuard) return {};
      opened = true;
      const editorAskBeforeHub = state.editorAskBeforeHub ?? Object.freeze({
        open: state.open,
        surface: state.surface,
        showAskOnPhotoOpen: state.showAskOnPhotoOpen,
        editorPanelsVisible: state.editorPanelsVisible,
        askDockExpanded: state.askDockExpanded,
        projectScopeId: state.projectScopeId,
      });
      return {
        editorAskBeforeHub,
        hubAskProjectId: projectId,
        projectScopeId: projectId,
        open: true,
        retained: true,
        automatic: false,
        pendingPhotoId: null,
        surface: 'ask',
        editorPanelsVisible: false,
        askDockExpanded: false,
        focusRequest: state.focusRequest + 1,
      };
    });
    return opened;
  },
  retireHubProjectAsk: () => set((state) => {
    if (state.hubAskProjectId === null && state.editorAskBeforeHub === null) return {};
    const before = state.editorAskBeforeHub;
    return {
      hubAskProjectId: null,
      editorAskBeforeHub: null,
      open: before ? before.open : false,
      surface: before ? before.surface : state.surface,
      showAskOnPhotoOpen: before ? before.showAskOnPhotoOpen : state.showAskOnPhotoOpen,
      editorPanelsVisible: before ? before.editorPanelsVisible : false,
      askDockExpanded: before ? before.askDockExpanded : false,
      projectScopeId: before ? before.projectScopeId : null,
    };
  }),
  setSurface: (surface) => set((state) => ({ surface, automatic: false, pendingPhotoId: null, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
  // The rail and full dock share a seat. This temporary choice never overwrites the saved panel layout.
  showEditorPanels: () => set((state) => {
    if (!state.open || state.surface !== 'ask') return {};
    if (!state.sharedRowAvailable) return { editorPanelsVisible: true };
    return { askDockExpanded: !state.askDockExpanded };
  }),
  returnToWorkspace: () => set((state) => ({ automatic: false, pendingPhotoId: null, editorPanelsVisible: false, focusRequest: state.focusRequest + 1 })),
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

export function acquireHubAskTransientLease(): () => void {
  let released = false;
  useAgentWorkspaceStore.setState((state) => ({
    hubAskTransientLeaseCount: state.hubAskTransientLeaseCount + 1,
  }));
  return () => {
    if (released) return;
    released = true;
    useAgentWorkspaceStore.setState((state) => ({
      hubAskTransientLeaseCount: Math.max(0, state.hubAskTransientLeaseCount - 1),
    }));
  };
}

/** Holds the project page for one Keep, or for a whole Keep All so the page does not flicker between its photos. */
export function beginHubKeep(): () => void {
  let released = false;
  useAgentWorkspaceStore.setState((state) => ({ hubKeepCount: state.hubKeepCount + 1 }));
  return () => {
    if (released) return;
    released = true;
    useAgentWorkspaceStore.setState((state) => ({ hubKeepCount: Math.max(0, state.hubKeepCount - 1) }));
  };
}

/** Said when a press or chord outside the project page is refused while Ask keeps photos behind it. */
export const HUB_KEEP_WAIT = 'Ask is still keeping photos. Try again when it finishes.';

export function hubKeepRunning(): boolean {
  return useAgentWorkspaceStore.getState().hubKeepCount > 0;
}

/**
 * Input the busy fences let through while a Keep runs behind the project page: presses and plain keys on the page
 * itself, which refuses its own writes meanwhile. Drops, pastes and the app's chords still wait.
 */
export function hubKeepLetsThrough(event: Event): boolean {
  if (!hubKeepRunning()) return false;
  if (!(event.target instanceof Element) || !event.target.closest('[data-project-detail]')) return false;
  if (event.type !== 'keydown') return event.type === 'click' || event.type === 'pointerdown' || event.type === 'contextmenu';
  const key = event as KeyboardEvent;
  return !key.ctrlKey && !key.metaKey && !key.altKey;
}

/** Open Ask without changing the editor's dock or starting work. */
export function openAgentWorkspace(): boolean {
  const state = useAgentWorkspaceStore.getState();
  if (state.surface !== 'ask') state.setSurface('ask');
  useAgentWorkspaceStore.getState().openWorkspace();
  return true;
}

export function closeAgentWorkspace(): void {
  useAgentWorkspaceStore.getState().closeWorkspace();
}

/** Reveals the panel dock when Ask is covering it, leaving Hub and Zen untouched when editor state is passed. */
export function revealEditorDockFromAsk(state?: Readonly<{ hubOpen?: boolean; zenMode?: boolean }>): void {
  if (!__AGENT_RUNS__ || state?.hubOpen || state?.zenMode) return;
  const ask = useAgentWorkspaceStore.getState();
  if (!agentWorkspaceLeavesDockShown(ask)) ask.showEditorPanels();
}
