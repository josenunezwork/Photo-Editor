import { WaitBlock, WaitLine } from '@/ui/primitives/Waiting';
import { WAITING_COPY } from '@/ui/primitives/waitingCopy';
import { isolatedImageWorkMessage } from '@/ui/canvas/busyOverlayCopy';
import { AskPanelRail, ASK_PANEL_RAIL_WIDTH } from './AskPanelRail';
import { useAfterFirstScreen } from './useAfterFirstScreen';
import { ScheduledRunsSeat } from './ScheduledRunsSeat';
import { SystemMenuSeat } from './SystemMenuSeat';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { useAskStageFit } from './useAskStageFit';
import { useLostFocusReturn } from './useLostFocusReturn';
import { usePhotoPressFocus } from './usePhotoPressFocus';
import { loadAskAtIdle, preloadAskOnProjectSelection } from '@/lib/shell/askPhotoOpen';
import { Minimize2, PanelsLeftRight, X } from 'lucide-react';
import {
  Suspense,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MutableRefObject,
  type PointerEvent,
  type RefObject,
} from 'react';

import { conditionNotificationPolicy } from '@/lib/platform/notifications';
import { LazySurfaceBoundary, retryableSurface, SurfaceGroup } from './LazySurfaceBoundary';
import { LazyBoundary } from '@/ui/LazyBoundary';
import { CanvasView } from '@/ui/canvas/CanvasView';
import { NEXT_STEPS_STRIP_PORTAL_ID } from '@/ui/canvas/overlay/NextStepsStrip';
import { ProjectEditorPhotoConflictNotice, ProjectPhotoConflictCanvasContext } from '@/ui/projects/projectPhotoConflictPlacement';
import { dismissAskSeatForSendingRun, hasLiveGroupEngineRun, useAskSeatForSendingRun } from '@/ui/projects/group-engine/groupEngineBoard';
import { CanvasActionsProvider, useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import type {
  AgentWorkspaceSheetMode,
  AgentWorkspaceSheetModeRequest,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { MenuBar } from '@/ui/layout/MenuBar';
import { TWO_UP_WIDTH_VARIABLE, useTwoUpStore } from '@/state/twoUpStore';
import { TwoUpSeat } from '@/ui/layout/TwoUpSeat';
import { AskWorkspaceLoadBoundary, retryableLazy } from '@/ui/layout/AskWorkspaceLoadBoundary';
import { AgentWorkspaceModalFrame } from '@/ui/layout/AgentWorkspaceModalFrame';
import { EditorSurfacesSkeleton } from '@/ui/layout/EditorSurfacesSkeleton';
import { EditorNotice, EditorNoticeContentContext, EditorNoticeSeatContext } from './EditorNoticeSeat';
import { isNarrowPanelOwnedFocus } from './narrowPanelFocus';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { Dialog } from '@/ui/primitives/Dialog';
import { IconButton } from '@/ui/primitives/IconButton';
import { Tooltip } from '@/ui/primitives/Tooltip';
import {
  PANEL_DOCK_DEFAULT_WIDTH,
  PANEL_DOCK_KEYBOARD_LARGE_STEP,
  PANEL_DOCK_KEYBOARD_STEP,
  PANEL_DOCK_MAX_WIDTH,
  PANEL_DOCK_MIN_WIDTH,
  clampPanelDockWidth,
  dispatchAutomationPanelCommand,
  AUTOMATION_PANEL_COMMAND_EVENT,
  AUTOMATION_PANEL_VISIBILITY_EVENT,
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  isAutomationPanelCommandEventDetail,
  isAutomationPanelVisibilityEventDetail,
  isNarrowPanelDockWorkspace,
  panelDockRestoreLabel,
  panelDockRestoreTooltip,
  type AutomationPanelCommand,
} from '@/lib/shell/panelDock';
import {
  AGENT_WORKSPACE_KEYBOARD_LARGE_STEP,
  AGENT_WORKSPACE_KEYBOARD_STEP,
  AGENT_WORKSPACE_MAX_WIDTH,
  AGENT_WORKSPACE_MIN_WIDTH,
  AGENT_WORKSPACE_DEFAULT_WIDTH,
  AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH,
  AGENT_WORKSPACE_SHARED_MIN_WIDTH,
  AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH,
  TOOL_RAIL_WIDTH,
  agentWorkspaceDockPresentationChanged,
  agentWorkspaceLeavesDockShown,
  agentWorkspaceSeating,
  agentWorkspaceSharedRowMaxWidth,
  clampAgentWorkspaceSharedWidth,
  agentWorkspaceUsesSheet,
  useAgentWorkspaceStore,
  hubKeepLetsThrough,
} from '@/lib/shell/agentWorkspaceLayout';
import { openAskOnEngineLinkArrival } from '@/lib/shell/askEntryRouting';
import { useHubAskRetirement } from '@/lib/shell/useHubAskRetirement';
import { registerEditorEntryWarmup, warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { mayStoreInBackground } from '@/lib/platform/offlineWarm';
import { flushRecoveryCheckpoint } from '@/lib/platform/recoveryCheckpointPort';
import {
  registerServiceWorkerUpdateReload,
  reloadForServiceWorkerUpdate,
  SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
  useServiceWorkerUpdateStore,
} from '@/lib/platform/swUpdate';
import { guardExportDeparture } from '@/lib/shell/exportDepartureGuard';
import { isAutomationWorkspaceTarget, isLocalShortcutBoundary, useGlobalKeymap } from '@/lib/shell/keymap';
import {
  hasActiveAutomationJobInTab,
  useAutomationJobCoordinatorPublished,
} from '@/automationRuntime/automationJobCoordinatorStore';
import { isCreativeStudioPublicationRecoveryRequired, useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import {
  useEditorStore,
  type AutomationIsolationQuarantine,
  type StudioPublicationTransitionQuarantine,
} from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { nextRedoLabel, nextUndoLabel } from '@/state/history';
import {
  APP_SHELL_HISTORY_COPY,
  HISTORY_ANNOUNCEMENT_REPEAT_MARK,
} from '@/ui/layout/appShellHistoryCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Lazy Runtime and Chrome Boundaries — Automation, editor chrome, Agent Run, and Studio stay behind deliberate load seams.
//   2. Recovery and Isolation Primitives  — Geometry, keyboard, and inert ownership helpers define modal recovery safety.
//   3. Agent Workspace Loading Surface    — The dedicated loading shell preserves focus and workspace layout while code arrives.
//   4. Shell State and Composition        — Hub/editor routing, providers, canvas, lazy regions, and isolation share app state.
//   5. Automation Recovery Guard          — Quarantine and reload UI stay coupled to the automation failure boundary.
//   6. Isolation and Update Overlays      — Recovery sizing, isolation interception, and service-worker notices share top chrome.
//   7. Responsive Workspace Controls      — Narrow Agent and panel-dock hooks, sheets, and resize controls share viewport policy.
//   8. Dock Resize and Restore Controls   — Wide-layout dock affordances retain one keyboard and pointer interaction contract.
//   9. Zen Mode Chrome                    — The final canvas-only escape surface remains local to the application frame.
// Search for "── N." to jump. Readers that parse this file as text: AppShell.test.tsx.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Lazy Runtime and Chrome Boundaries ─────────────────────────────────────

const AutomationWorkspaceHost = retryableSurface(async () => ({
  default: (await import('@/automationRuntime/AutomationWorkspaceHost'))
    .AutomationWorkspaceHost,
}), 'Automation Workspace', 'corner');

// The job coordinator and the automation bridge are invisible infrastructure —
// neither renders UI. Importing them statically pinned the whole
// `src/lib/automation` graph (recipes, jobs database, agent + responses
// protocols, AI-treatment planner) into the entry chunk for every cold boot,
// including boots that never touch automation. They mount on every visit, right
// after the first screen is drawn (`useAfterFirstScreen`), so
// `window.gimpshopAutomation` still appears and queued jobs still resume
// without user interaction, and evaluating them never holds up the Hub. Browser automation clients wait for the global before using it.
const AutomationRoot = retryableSurface(async () => ({
  default: (await import('@/automationRuntime/AutomationRoot')).AutomationRoot,
// A defect here still reaches the application boundary: this root owns document isolation, and an editor left
// isolated with nothing to end the isolation offers no way out but the reload that screen gives.
}), 'Automation', 'corner', false, { catches: 'loads' });

// All five lazy seats share the lazyEditorSurfaces barrel. Hub actions that open the
// editor start that import on hover, focus or press while preparing the
// document, and once the Hub has painted one idle callback starts it too
// (`scheduleIdleEditorEntryWarmup`), so the first open does not wait on the
// chunk. Save-Data, 2G and background tabs skip the idle run and keep the old
// fetch-on-intent behaviour.
//
// Offline cost depends on the build. The offline/static build registers the
// service worker, which precaches every chunk at install, so the boundary is
// free there. A hosted build has no service worker at all — main.tsx actively
// unregisters any worker and deletes the `gimpshop-*` caches — so a hosted user
// on a dead network genuinely cannot reach an unfetched chunk. That is what
// `LazyBoundary` below is for.
let editorSurfacesImport: Promise<typeof import('@/ui/layout/lazyEditorSurfaces')> | null = null;
const importEditorSurfaces = () => {
  editorSurfacesImport ??= import('@/ui/layout/lazyEditorSurfaces').catch((error: unknown) => {
    editorSurfacesImport = null;
    throw error;
  });
  return editorSurfacesImport;
};
// One file holds all five, so a missing file is one notice with one Try Again, not five.
const editingTools = new SurfaceGroup('Editing Tools');
const ToolOptionsBar = retryableSurface(async () => ({
  default: (await importEditorSurfaces()).ToolOptionsBar,
}), 'Tool Options', 'seat-below', false, { group: editingTools });
const Toolbar = retryableSurface(async () => ({
  default: (await importEditorSurfaces()).Toolbar,
}), 'Toolbar', 'seat-below', false, { group: editingTools });
const DocumentTabStrip = retryableSurface(async () => ({
  default: (await importEditorSurfaces()).DocumentTabStrip,
}), 'Document Tabs', 'seat-below', false, { group: editingTools });
const StatusBar = retryableSurface(async () => ({
  default: (await importEditorSurfaces()).StatusBar,
}), 'Status Bar', 'seat-above', false, { group: editingTools });
const PanelDock = retryableSurface(async () => ({
  default: (await importEditorSurfaces()).PanelDock,
}), 'Panels', 'inline', false, { group: editingTools });
const warmEditorSurfaces = (): void => {
  void Promise.all([
    ToolOptionsBar.preload(),
    Toolbar.preload(),
    DocumentTabStrip.preload(),
    StatusBar.preload(),
    PanelDock.preload(),
  ]);
};

/** Idle callbacks may wait this long before the browser runs them anyway. */
const IDLE_EDITOR_WARMUP_TIMEOUT_MS = 3000;

// Same network rule as the offline worker's background download (ADR 0287): nothing under data saver or on 2G.
function editorWarmupShouldSkip(): boolean {
  const connection = (navigator as Navigator & { connection?: Parameters<typeof mayStoreInBackground>[0] }).connection;
  return !mayStoreInBackground(connection) || document.visibilityState === 'hidden';
}

/**
 * After the Hub's first painted frame, one idle callback runs the registered
 * editor-entry warm-ups. Returns a canceller; `onSettled` fires once the run
 * happened or was skipped (Save-Data, 2G, hidden page).
 */
function scheduleIdleEditorEntryWarmup(onSettled: () => void): () => void {
  let frame = null as number | null;
  let idle = null as number | null;
  let timer = null as number | null;
  const run = () => {
    idle = null;
    timer = null;
    onSettled();
    if (!editorWarmupShouldSkip()) warmEditorEntry();
  };
  if (editorWarmupShouldSkip()) {
    onSettled();
    return () => undefined;
  }
  frame = window.requestAnimationFrame(() => {
    frame = null;
    if (typeof window.requestIdleCallback === 'function') {
      idle = window.requestIdleCallback(run, { timeout: IDLE_EDITOR_WARMUP_TIMEOUT_MS });
    } else {
      timer = window.setTimeout(run, 1000);
    }
  });
  return () => {
    if (frame !== null) window.cancelAnimationFrame(frame);
    if (idle !== null) window.cancelIdleCallback(idle);
    if (timer !== null) window.clearTimeout(timer);
  };
}

// The dedicated Agent workspace. It replaces the right column while it is open
// and hands the column straight back on close, so it never rewrites the
// person's experience mode, panel visibility or dock layout.
//
// Lazy for the same reason as everything else agent-shaped: ADR 0024 keeps the
// whole agent graph in the on-demand `agent-lazy/` segment, and a static import
// from this file — which is on the eager boot path — would pull ~200 kB gzip
// into every cold boot. The layout *state* it reads lives in
// `@/lib/shell/agentWorkspaceLayout`, deliberately outside `src/ui/automation`, so
// AppShell can know whether the workspace is open without reaching the graph.
const importAskWorkspace = () => import('@/ui/automation/agentRun/workspace/AgentWorkspaceShell');
// Ask on a project selection also shows its set starting points, which load as their own small chunk.
const importAskForSelection = () => Promise.all([
  importAskWorkspace(),
  import('@/ui/automation/agentRun/creative/partner/AskSetStartingPoints'),
]);
const AgentWorkspaceShell = __AGENT_RUNS__
  ? retryableLazy(async () => ({
      default: (
        await importAskWorkspace()
      ).AgentWorkspaceShell,
    }))
  : null;
const CreativeStudioRoot = retryableSurface(async () => ({
  default: (await import('@/ui/creativeStudio/CreativeStudioRoot')).CreativeStudioRoot,
}), 'Creative Studio', 'dialog', false);

// ── 2. Recovery and Isolation Primitives ──────────────────────────────────────

export const AUTOMATION_ISOLATION_GUARD_CLASS =
  'pointer-events-none fixed inset-0 z-notice flex items-end justify-center bg-black/20 p-4';
export const reloadRecoveryPage = (): void => window.location.reload();

export function recoveryDialogSurfaceStyle(
  viewportWidth: number,
  viewportHeight: number,
  rootZoom = 1,
): CSSProperties {
  const zoom = Number.isFinite(rootZoom) && rootZoom > 0 ? rootZoom : 1;
  const margin = 12 / zoom;
  return {
    width: Math.min(420, Math.max(0, viewportWidth / zoom - margin * 2)),
    maxHeight: Math.max(0, viewportHeight / zoom - margin * 2),
  };
}
export function shouldBlockAutomationIsolationKey(
  event: Pick<globalThis.KeyboardEvent, 'key' | 'target'>,
): boolean {
  // A modal surface opened by automation portals to `document.body`, so it is a
  // SIBLING of the automation boundary, not a descendant. Blocking its keys left
  // a keyboard user unable to answer a confirmation while a batch runs (R116,
  // measured on the shipped artifact: Enter on a focused Cancel Batch control was
  // cancelled). The editor keymap already yields to these dialog roles, so
  // nothing an isolated document owns becomes reachable by exempting them.
  return (
    event.key !== 'Tab' &&
    !isAutomationWorkspaceTarget(event.target) &&
    !isLocalShortcutBoundary(event.target)
  );
}

const AGENT_WORKSPACE_INERT_OWNER_ATTRIBUTE =
  'data-agent-workspace-inert-owned';
const AGENT_WORKSPACE_MODAL_LAYER_ATTRIBUTE =
  'data-agent-workspace-modal-layer';

/**
 * CR1 — the one sheet snapshot AppShell owns. `insetPx` is the peek strip's
 * measured border-box block size, published as a CSS variable so every canvas
 * overlay that owns a bottom corner avoids the strip by its real height.
 */
type AgentSheetModeState = Readonly<{ mode: AgentWorkspaceSheetMode; insetPx: number }>;
const REVIEW_SHEET_MODE: AgentSheetModeState = Object.freeze({ mode: 'review' as const, insetPx: 0 });

/*
 * `pointer-events-auto` on the link, `pointer-events-none` on the row that holds it.
 *
 * The single skip link this replaced was itself the absolutely positioned element, so
 * `-translate-y-16` moved its hit box off-screen with it. Three links need a row, and a
 * transform on the CHILDREN does not move the PARENT's box: the row stayed at the top-left
 * corner at its children's untranslated size — measured 331 x 30 px — over the home button
 * and the File menu, swallowing every click there while showing nothing. A skip link that
 * is out of view must not be hit-testable; when focus brings it back it must be clickable.
 */
/** Ask's composer is a lazily mounted textarea with a generated id, so its skip link focuses it directly. */
function focusAskComposer(event: { preventDefault: () => void }): void {
  const composer = document.querySelector<HTMLTextAreaElement>('[data-ask-composer="true"]');
  if (!composer) return;
  event.preventDefault();
  composer.focus();
}

/** The grid's one tab stop is a windowed tile with no id, so its skip link looks for it. A filter that hides every photo leaves the page itself. */
function focusProjectPhoto(event: { preventDefault: () => void }): void {
  event.preventDefault();
  const hub = document.querySelector<HTMLElement>('#project-hub');
  (hub?.querySelector<HTMLElement>('[data-project-photo-target][tabindex="0"]') ?? hub?.querySelector<HTMLElement>('[data-project-detail]') ?? hub)?.focus();
}

const SKIP_LINK_ROW_CLASS = 'pointer-events-none absolute left-3 top-2 z-dialog flex gap-2';

/*
 * Off-screen until focused, then it slides into the top-left corner. The strip
 * that wraps the links owns the position, so this string carries only the look
 * and the reveal — repeating ~230 characters once per link would be bytes spent
 * on nothing.
 */
const SKIP_LINK_CLASS =
  'focus-ring pointer-events-auto -translate-y-16 rounded border border-border bg-panel px-3 py-1.5 text-[12px] font-medium text-primary shadow-floating transition-transform duration-150 ease-pro focus:translate-y-0';

/**
 * Isolate every sibling branch around the active Agent sheet without ever
 * making an ancestor of the sheet inert. The ownership marker matters because
 * automation recovery has an independent inert boundary: cleanup removes only
 * attributes this scope added itself.
 */
export function isolateAgentWorkspaceModalBackground(
  host: HTMLElement,
): () => void {
  const levels: Array<{ branch: HTMLElement; parent: HTMLElement }> = [];
  const owned = new Set<HTMLElement>();
  let branch: HTMLElement | null = host;

  while (branch?.parentElement && branch.parentElement !== document.body) {
    levels.push({ branch, parent: branch.parentElement });
    branch = branch.parentElement;
  }

  const isolate = () => {
    for (const level of levels) {
      for (const sibling of Array.from(level.parent.children)) {
        if (
          sibling === level.branch ||
          !(sibling instanceof HTMLElement) ||
          sibling.hasAttribute(AGENT_WORKSPACE_MODAL_LAYER_ATTRIBUTE) ||
          sibling.hasAttribute('inert')
        ) {
          continue;
        }
        sibling.setAttribute('inert', '');
        sibling.setAttribute(AGENT_WORKSPACE_INERT_OWNER_ATTRIBUTE, 'true');
        owned.add(sibling);
      }
    }
  };

  isolate();
  const observers =
    typeof MutationObserver === 'undefined'
      ? []
      : levels.map(({ parent }) => {
          const observer = new MutationObserver(isolate);
          observer.observe(parent, { childList: true });
          return observer;
        });

  return () => {
    for (const observer of observers) observer.disconnect();
    for (const element of owned) {
      if (element.getAttribute(AGENT_WORKSPACE_INERT_OWNER_ATTRIBUTE) !== 'true')
        continue;
      element.removeAttribute(AGENT_WORKSPACE_INERT_OWNER_ATTRIBUTE);
      element.removeAttribute('inert');
    }
  };
}

// ── 3. Agent Workspace Loading Surface ────────────────────────────────────────

interface AgentWorkspaceLoadingSurfaceProps {
  readonly active: boolean;
  readonly onClose: () => void;
  readonly presentation: 'column' | 'sheet';
  readonly returnFocusRef: MutableRefObject<HTMLElement | null>;
}

/**
 * The first on-demand Agent chunk can be genuinely cold in a hosted build.
 * The narrow editor is already isolated at that point, so Suspense must own a
 * real, focusable modal instead of leaving a dimmed inert app with no surface.
 */
export function AgentWorkspaceLoadingSurface({
  active,
  onClose,
  presentation,
  returnFocusRef: _returnFocusRef,
}: AgentWorkspaceLoadingSurfaceProps) {
  const modalActive = active && presentation === 'sheet';
  // ASK6 — one shell hosts both surfaces; name the one that is opening.
  const loadingSurface = useAgentWorkspaceStore((state) => state.surface);
  const loadingName = loadingSurface === 'ask' ? 'Ask' : 'Agent Run';

  return (
    <div
      aria-busy="true"
      aria-label={modalActive ? undefined : 'Agent workspace loading'}
      className={
        presentation === 'sheet'
          ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
          : 'flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-strong bg-panel'
      }
      data-agent-workspace-loading="true"
      data-automation-workspace-host="true"
      onKeyDown={(event) => {
        if (!modalActive) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
      }}
      role="region"
    >
      <header className="flex min-h-11 shrink-0 items-center justify-between border-b border-strong bg-app pl-4">
        <span className="text-[12px] font-medium text-primary" id="agent-workspace-modal-title">{loadingName}</span>
        <Tooltip content={`Cancel opening ${loadingName}`} side="bottom">
          <IconButton
            label={`Cancel opening ${loadingName}`}
            onClick={onClose}
            size="lg"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      </header>
      {/* A conversation: words above, the box to type in along the bottom. */}
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div aria-hidden="true" className="wait-quiet flex min-h-0 flex-1 flex-col gap-3">
          <WaitBlock className="h-4 w-3/4" /><WaitBlock className="h-4 w-1/2" index={1} />
          <WaitBlock className="mt-auto h-24 shrink-0 !rounded-lg" index={2} />
        </div>
        <WaitLine className="mt-2" long={WAITING_COPY.longLoad(loadingName)} status={WAITING_COPY.loading(loadingName)} />
      </div>
    </div>
  );
}

/**
 * E8-2 — the Creative Studio chunk can be just as cold, and by the time this
 * renders the canvas stage and the automation host are already `inert`, the
 * toolbar is unmounted and the stage is hidden. A bare sentence over that left
 * the user with no cancel, no Escape and no way back to their document on a
 * flaky network, so the fallback owns the same header, Escape handler and
 * cancel control the Agent surface above already ships.
 */
export function CreativeStudioLoadingSurface({ onClose }: { onClose: () => void }) {
  return (
    <div
      aria-busy="true"
      className="wait-quiet fixed inset-0 z-dialog flex flex-col bg-app"
      data-creative-studio-loading="true"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      role="region"
    >
      <header className="flex min-h-11 shrink-0 items-center justify-between border-b border-strong bg-app pl-4">
        <span className="text-[12px] font-medium text-primary">Creative Studio</span>
        <Tooltip content="Cancel opening Creative Studio" side="bottom">
          <IconButton
            autoFocus
            label="Cancel opening Creative Studio"
            onClick={onClose}
            size="lg"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </IconButton>
        </Tooltip>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        <div aria-hidden="true" className="flex min-h-0 flex-1">
          <div className="hidden w-52 shrink-0 space-y-2 bg-panel p-3 sm:block"><WaitBlock className="h-8" /><WaitBlock className="h-8" index={1} /><WaitBlock className="h-8" index={2} /></div>
          <div className="min-w-0 flex-1 p-6"><WaitBlock className="h-5 w-56" /><WaitBlock className="mt-4 h-64" index={1} /></div>
        </div>
        <WaitLine className="p-3" long={`${WAITING_COPY.longLoad('Creative Studio')} ${WAITING_COPY.escCancels}`} status={WAITING_COPY.loading('Creative Studio')} />
      </div>
    </div>
  );
}

/**
 * The recovery alertdialog remains the active safety boundary when its nested
 * reload confirmation closes. Only restore focus after this particular
 * confirmation was opened, so initially mounting recovery does not steal
 * focus from Radix's alertdialog setup.
 */
// ── 4. Shell State and Composition ────────────────────────────────────────────

export function shouldRestoreRecoveryReloadFocus(
  confirmReloadOpen: boolean,
  restoreRequested: boolean,
  recoveryOpen: boolean,
): boolean {
  return !confirmReloadOpen && restoreRequested && recoveryOpen;
}

type AutomationShowSurface = 'wide' | 'narrow';
interface AutomationShowRequest {
  generation: number;
  surface: AutomationShowSurface;
  consumed: boolean;
  awaitingVisibility: boolean;
  unsubscribe: (() => void)[];
}
interface AutomationShowLifecycle {
  generation: number;
  current: AutomationShowRequest | null;
}
type PendingNarrowAutomationFocus = Readonly<{
  command: Extract<AutomationPanelCommand, 'focus'>;
  showGeneration: number;
}>;

function isAutomationShowEligible(
  editor: Pick<ReturnType<typeof useEditorStore.getState>, 'experienceMode' | 'hubOpen' | 'zenMode' | 'showPanels'>,
  agent: Pick<ReturnType<typeof useAgentWorkspaceStore.getState>, 'open' | 'editorPanelsVisible' | 'sharedRowAvailable' | 'dockBesideAsk' | 'askDockExpanded'>,
  studio: Pick<ReturnType<typeof useCreativeStudioLayoutStore.getState>, 'open'>,
): boolean {
  const agentMounted = __AGENT_RUNS__ && agent.open;
  const agentLeavesDock = agentWorkspaceLeavesDockShown(agent);
  return editor.experienceMode === 'pro'
    && !editor.hubOpen
    && !editor.zenMode
    && !studio.open
    && (!agentMounted || agentLeavesDock)
    && (editor.showPanels || (agentMounted && agent.editorPanelsVisible));
}

export function AppShell() {
  const automationDocumentIsolationActive = useEditorStore(
    (state) => state.automationDocumentIsolationActive,
  );
  const automationIsolationQuarantine = useEditorStore(
    (state) => state.automationIsolationQuarantine,
  );
  const studioPublicationTransitionQuarantine = useEditorStore(
    (state) => state.studioPublicationTransitionQuarantine,
  );
  const showPanels = useEditorStore((state) => state.showPanels);
  const panelWidth = useEditorStore((state) => state.panelWidth);
  const setPanelWidth = useEditorStore((state) => state.setPanelWidth);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const zenMode = useEditorStore((state) => state.zenMode);
  const setZenMode = useEditorStore((state) => state.setZenMode);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const panelDockFocusRequestGeneration = useEditorStore(
    (state) => state.panelDockFocusRequest?.generation ?? null,
  );
  const narrowWorkspace = useNarrowPanelDockWorkspace();
  // The agent's own home, independent of Essentials/Pro.
  const agentWorkspaceOpen = useAgentWorkspaceStore((state) => state.open);
  const agentWorkspaceRetained = useAgentWorkspaceStore((state) => state.retained);
  const agentHubAskProjectId = useAgentWorkspaceStore((state) => state.hubAskProjectId);
  const agentHubAskTransientLease = useAgentWorkspaceStore((state) => state.hubAskTransientLeaseCount > 0);
  // Ask is saving photos behind the project page: the page stays lit and in reach (it refuses its own writes meanwhile).
  const projectPageOpen = useLibraryStore((state) => state.hubSection === 'projects' && state.hubProjectId !== null);
  const keepBehindPage = useAgentWorkspaceStore((state) => state.hubKeepCount > 0) && hubOpen && projectPageOpen;
  const hubProjectMatch = useLibraryStore((state) =>
    state.hubSection === 'projects' && state.hubProjectId !== null && state.hubProjectId === agentHubAskProjectId);
  const pendingPhotoId = useAgentWorkspaceStore((state) => state.pendingPhotoId);
  const photoDocumentId = useEditorStore((state) => state.document?.id);
  const agentEditorPanelsVisible = useAgentWorkspaceStore((state) => state.editorPanelsVisible);
  const creativeStudioOpen = useCreativeStudioLayoutStore((state) => state.open);
  const creativeStudioFocusRequest = useCreativeStudioLayoutStore((state) => state.focusRequest);
  const creativeStudioReturnFocus = useCreativeStudioLayoutStore((state) => state.returnFocus);
  const studioPublicationRecoverySignal = useCreativeStudioLayoutStore((state) => state.publicationRecoveryRequired);
  const studioPublicationRecoveryRequired = studioPublicationRecoverySignal || isCreativeStudioPublicationRecoveryRequired();
  const closeCreativeStudio = useCreativeStudioLayoutStore((state) => state.closeWorkspace);
  const [creativeStudioMounted, setCreativeStudioMounted] = useState(false);
  const agentWorkspaceSoloWidth = useAgentWorkspaceStore((state) => state.width);
  const setAgentWorkspaceSoloWidth = useAgentWorkspaceStore((state) => state.setWidth);
  const agentWorkspaceSurface = useAgentWorkspaceStore((state) => state.surface);
  const agentWorkspaceSharedWidth = useAgentWorkspaceStore((state) => state.sharedWidth);
  const setAgentWorkspaceSharedWidth = useAgentWorkspaceStore((state) => state.setSharedWidth);
  const askDockExpanded = useAgentWorkspaceStore((state) => state.askDockExpanded);
  const agentDockBesideAsk = useAgentWorkspaceStore((state) => state.dockBesideAsk);
  const closeAgentWorkspace = useCallback(() => {
    const state = useAgentWorkspaceStore.getState();
    if (state.hubAskProjectId !== null) {
      dismissAskSeatForSendingRun();
      state.retireHubProjectAsk();
    } else if (useEditorStore.getState().hubOpen && hasLiveGroupEngineRun()) {
      dismissAskSeatForSendingRun();
    } else {
      state.closeWorkspace();
    }
  }, []);
  const effectiveStudioPublicationQuarantine: StudioPublicationTransitionQuarantine | null = studioPublicationTransitionQuarantine
    ?? (studioPublicationRecoveryRequired ? Object.freeze({
      kind: 'studio-publication' as const,
      phase: 'restoring' as const,
      reason: 'publication-integrity-failed' as const,
      documentId: null,
      documentReplacementEpoch: useEditorStore.getState().documentReplacementEpoch,
    }) : null);
  const agentSheetViewport = useAgentSheetViewport();
  const askSeatForSendingRun = useAskSeatForSendingRun();
  const agentWorkspaceMounted =
    AgentWorkspaceShell !== null && (agentWorkspaceOpen || agentWorkspaceRetained || askSeatForSendingRun);
  const photoEligible = __AGENT_RUNS__ && !zenMode && showPanels && agentDockBesideAsk
    && !agentSheetViewport && agentWorkspaceSharedRowMaxWidth({ viewportWidth: window.innerWidth,
      toolbarWidth: TOOL_RAIL_WIDTH, dockWidth: ASK_PANEL_RAIL_WIDTH }) !== null;
  const photoReserved = pendingPhotoId !== null && photoEligible;
  useLayoutEffect(() => {
    if (!photoReserved || hubOpen || photoDocumentId !== pendingPhotoId) return;
    const rect = document.getElementById('canvas-workspace')?.getBoundingClientRect();
    if (rect) useEditorStore.getState().setCanvasSize({ width: rect.width, height: rect.height, dpr: window.devicePixelRatio || 1 });
  }, [photoReserved, hubOpen, photoDocumentId, pendingPhotoId]);
  useEffect(() => (__AGENT_RUNS__ ? preloadAskOnProjectSelection(importAskForSelection) : undefined), []);
  useEffect(() => {
    if (!pendingPhotoId) return;
    const state = useAgentWorkspaceStore.getState();
    if (!photoEligible || creativeStudioOpen) {
      state.reservePhoto(null); return;
    }
    if (photoDocumentId !== pendingPhotoId || hubOpen) {
      queueMicrotask(() => {
        if (useAgentWorkspaceStore.getState().pendingPhotoId === pendingPhotoId
          && useEditorStore.getState().document?.id !== pendingPhotoId) state.reservePhoto(null);
      });
      return;
    }
    const cancel = loadAskAtIdle(importAskWorkspace, available => {
      const editor = useEditorStore.getState();
      const ask = useAgentWorkspaceStore.getState();
      if (available && editor.document?.id === pendingPhotoId && !editor.hubOpen && !editor.zenMode
        && editor.showPanels && ask.dockBesideAsk && !useCreativeStudioLayoutStore.getState().open
        && !agentWorkspaceUsesSheet(window.innerWidth, window.innerHeight)
        && agentWorkspaceSharedRowMaxWidth({ viewportWidth: window.innerWidth,
          toolbarWidth: TOOL_RAIL_WIDTH, dockWidth: ASK_PANEL_RAIL_WIDTH }) !== null) ask.revealPhoto(pendingPhotoId);
      else if (ask.pendingPhotoId === pendingPhotoId) ask.reservePhoto(null);
    });
    return () => {
      cancel();
      const editor = useEditorStore.getState();
      if (useAgentWorkspaceStore.getState().pendingPhotoId === pendingPhotoId
        && (editor.hubOpen || editor.document?.id !== pendingPhotoId)) state.reservePhoto(null);
    };
  }, [pendingPhotoId, photoEligible, photoDocumentId, hubOpen, creativeStudioOpen]);
  const hubTransientLease =
    agentHubAskProjectId !== null && (agentHubAskTransientLease || automationDocumentIsolationActive);
  useHubAskRetirement();
  const effectiveHubOpen = hubOpen || hubTransientLease;
  // Beside the project page it was opened for, or anywhere in the hub while a group run is sending (its Stop in reach).
  const hubProjectAskActive = effectiveHubOpen && (
    (agentWorkspaceOpen && agentWorkspaceSurface === 'ask' && agentHubAskProjectId !== null && hubProjectMatch)
    || askSeatForSendingRun
  );
  const AgentWorkspaceMountedVisible = agentWorkspaceOpen || photoReserved;
  const agentWorkspaceActive =
    effectiveHubOpen ? hubProjectAskActive : AgentWorkspaceMountedVisible && !zenMode;
  const agentWorkspaceVisible = (agentWorkspaceOpen || askSeatForSendingRun) && agentWorkspaceActive;
  const agentManualPanelsActive = !effectiveHubOpen && agentWorkspaceActive && agentEditorPanelsVisible;
  // Ask reserves only the panel rail on entry. A person may spend that room on a full panel.
  const askDockWidth = askDockExpanded ? panelWidth : ASK_PANEL_RAIL_WIDTH;
  const agentRailRowMaxWidth = useAgentSharedRowMaxWidth(TOOL_RAIL_WIDTH, ASK_PANEL_RAIL_WIDTH);
  const agentDockRowMaxWidth = useAgentSharedRowMaxWidth(TOOL_RAIL_WIDTH, askDockWidth);
  const agentSharedRowMaxWidth = agentRailRowMaxWidth === null ? null
    : agentDockRowMaxWidth ?? AGENT_WORKSPACE_SHARED_MIN_WIDTH;
  const agentWorkspaceSeat = agentWorkspaceSeating({
    active: agentWorkspaceActive && !hubOpen,
    surface: agentWorkspaceSurface,
    editorPanelsVisible: agentEditorPanelsVisible,
    presentation: agentSheetViewport ? 'sheet' : 'column',
    narrowDock: narrowWorkspace,
    showPanels,
    sharedRowWidth: agentSharedRowMaxWidth,
    dockBesideAsk: agentDockBesideAsk,
  });
  const agentSharedRowActive = agentWorkspaceSeat.seating === 'shared-row';
  const agentWorkspaceWidth = agentSharedRowActive && agentSharedRowMaxWidth !== null
    ? clampAgentWorkspaceSharedWidth(agentWorkspaceSharedWidth, agentSharedRowMaxWidth)
    : agentWorkspaceSoloWidth;
  const setAgentWorkspaceWidth = agentSharedRowActive ? setAgentWorkspaceSharedWidth : setAgentWorkspaceSoloWidth;
  // Published before paint, so Show Editor Panels already knows which of its two meanings applies.
  const sharedRowAvailable = agentWorkspaceSeat.sharedRowAvailable;
  useLayoutEffect(() => {
    useAgentWorkspaceStore.getState().setSharedRowAvailable(sharedRowAvailable);
  }, [sharedRowAvailable]);
  // Below ~900 px there is no canvas left to stage beside a 380 px column, and
  // at or below 640 px of height the column cannot hold the header, the one
  // decision and the composer at once, so the workspace presents as a
  // full-height sheet over the canvas instead.
  const agentWorkspacePresentation: 'column' | 'sheet' = agentSheetViewport
    ? 'sheet'
    : 'column';
  /**
   * CR1 — AppShell owns the single effective sheet snapshot. `peek` is the
   * non-modal state a shown canvas proposal asks for; AppShell never derives it
   * on its own, and one state commit changes the backdrop, the background
   * isolation, the mode the Shell renders, and the published avoidance inset
   * together. A passive mirror would let them disagree for a frame, which is
   * exactly when a person can tab into inert content.
   */
  const [agentSheetMode, setAgentSheetMode] = useState<AgentSheetModeState>(REVIEW_SHEET_MODE);
  const requestAgentSheetMode = useCallback((request: AgentWorkspaceSheetModeRequest) => {
    setAgentSheetMode((current: AgentSheetModeState) => (
      request.mode === 'peek'
        ? current.mode === 'peek' && current.insetPx === request.insetPx
          ? current
          : Object.freeze({ mode: 'peek' as const, insetPx: Math.max(0, Math.round(request.insetPx)) })
        : current.mode === 'review' ? current : REVIEW_SHEET_MODE
    ));
  }, []);
  // A wide viewport, a closed workspace, or Hub/Zen taking the stage all ignore
  // a standing peek request: peek exists only inside the narrow sheet.
  const agentSheetPresentationActive =
    agentWorkspaceActive && !agentManualPanelsActive && agentWorkspacePresentation === 'sheet';
  const effectiveAgentSheetMode: AgentWorkspaceSheetMode =
    agentSheetPresentationActive && agentSheetMode.mode === 'peek' ? 'peek' : 'review';
  // D3-3 — every Ask strip that floats over the canvas owes the avoidance
  // inset, not only the one presented as a sheet: the manual strip is `fixed`
  // over the same corner and was silently exempted here, so at 375 px it buried
  // the zoom bar and the bell. Which floating strip is on screen is this
  // shell's question; whether that strip actually reaches the corner is the
  // Shell's, and it reports `0` for the widths where it does not. The MODAL
  // question is a third one and stays with the sheet alone.
  const agentFloatingStripActive =
    agentWorkspaceActive && (agentManualPanelsActive || agentWorkspacePresentation === 'sheet');
  const agentPeekInsetPx =
    agentFloatingStripActive && agentSheetMode.mode === 'peek' ? agentSheetMode.insetPx : 0;
  // UX10 F1 — Ask's manual card is on screen exactly while the Shell asks for peek with the
  // editor panels shown, and the Shell asks only while Ask needs the person or has something to
  // show them. The card then takes the contextual Next strip's place: the strip's portal is
  // hidden (not moved) and returns, unmoved, when the card goes.
  const askManualCardPresent = agentManualPanelsActive && agentSheetMode.mode === 'peek';
  // Automatic Ask owns the space as soon as the photo is reserved. A brief appearance
  // of next steps would add their Fit inset for a frame before Ask takes over.
  const nextStepsHidden = hubOpen || askManualCardPresent || (photoReserved && photoDocumentId === pendingPhotoId);
  const agentWorkspaceModalActive =
    agentSheetPresentationActive && effectiveAgentSheetMode === 'review';
  const agentWorkspaceInColumn =
    agentWorkspaceActive && !agentManualPanelsActive && agentWorkspacePresentation === 'column';
  const twoUpOpen = useTwoUpStore((state) => state.open);
  /**
   * The editor stage's own gutters, published so `fixed` chrome can take a seat
   * inside the canvas instead of in the raw viewport corner. The right gutter
   * MIRRORS the grid template below branch for branch — whatever right dock
   * column that template draws, plus its 4 px handle — so a fixed overlay
   * inset by it can never enter the dock or the Ask column. The bottom gutter
   * is the status-bar row. Zen and Hub draw neither, so both are `0px` there.
   * Two Up's pane, inside the stage's own column, adds its measured width.
   */
  const editorRightGutterPx =
    hubOpen
      ? agentWorkspaceInColumn ? agentWorkspaceWidth + 4 : 0
      : zenMode
        ? 0
        : agentWorkspaceInColumn
          ? agentWorkspaceWidth + 4 + (agentSharedRowActive ? askDockWidth + 4 : 0)
          : narrowWorkspace || (agentWorkspaceActive && !agentManualPanelsActive)
            ? 0
            : showPanels || agentManualPanelsActive
              ? panelWidth + 4
              : 0;
  // Published on BOTH the `.app-chrome` grid and the external automation host
  // wrapper: the fixed Jobs launcher renders in the latter, outside the grid, so
  // a declaration on the grid alone left its `var()` seats at their 0px fallbacks.
  const editorStageGutterStyle = {
    '--agent-canvas-reply-peek-inset': `${agentPeekInsetPx}px`,
    '--editor-bottom-gutter': zenMode || hubOpen ? '0px' : 'var(--statusbar-h)',
    '--editor-right-gutter': twoUpOpen && !hubOpen && !zenMode
      ? `calc(${editorRightGutterPx.toString()}px + var(${TWO_UP_WIDTH_VARIABLE}, 0px))`
      : `${editorRightGutterPx.toString()}px`,
  } as CSSProperties;
  const [narrowPanelSheetOpen, setNarrowPanelSheetOpen] = useState(false);
  const [narrowPanelSheetContext, setNarrowPanelSheetContext] = useState<
    'automation' | 'inspector'
  >('inspector');
  const [pendingNarrowAutomationCommand, setPendingNarrowAutomationCommand] =
    useState<PendingNarrowAutomationFocus | null>(null);
  const appChromeRef = useRef<HTMLDivElement | null>(null);
  const menuSeatRef = useRef<HTMLDivElement | null>(null);
  useLostFocusReturn(appChromeRef);
  usePhotoPressFocus();
  const canvasStageRef = useRef<HTMLDivElement | null>(null);
  const [noticeSeat, setNoticeSeat] = useState<HTMLDivElement | null>(null);
  const outsideNotice = useContext(EditorNoticeContentContext);
  useAskStageFit(!hubOpen && agentWorkspaceActive && agentWorkspaceSurface === 'ask' && !agentSheetViewport, canvasStageRef);
  const agentWorkspaceHostRef = useRef<HTMLDivElement | null>(null);
  const agentWorkspaceModalFrameRef = useRef<HTMLDivElement | null>(null);
  const agentWorkspaceReturnFocusRef = useRef<HTMLElement | null>(null);
  const narrowPanelTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deliveringNarrowAutomationCommandRef = useRef(false);
  const panelDockFocusSurfaceRef = useRef<'narrow' | 'wide' | null>(null);
  const previousNarrowWorkspaceRef = useRef(narrowWorkspace);
  const previousShowPanelsRef = useRef(showPanels);
  const automationShowLifecycleRef = useRef<AutomationShowLifecycle>({ generation: 0, current: null });

  const retireAutomationShow = useCallback((request: AutomationShowRequest | null = automationShowLifecycleRef.current.current): void => {
    if (!request) return;
    if (automationShowLifecycleRef.current.current === request) {
      automationShowLifecycleRef.current.current = null;
    }
    while (request.unsubscribe.length) {
      request.unsubscribe.pop()?.();
    }
  }, []);

  const reserveAutomationShow = useCallback((): void => {
    const generation = ++automationShowLifecycleRef.current.generation;
    retireAutomationShow();
    const editor = useEditorStore.getState();
    const agent = useAgentWorkspaceStore.getState();
    const studio = useCreativeStudioLayoutStore.getState();
    if (!isAutomationShowEligible(editor, agent, studio)) return;

    const surface: AutomationShowSurface = isNarrowPanelDockWorkspace(window.innerWidth) ? 'narrow' : 'wide';
    const request: AutomationShowRequest = {
      generation,
      surface,
      consumed: false,
      awaitingVisibility: surface === 'narrow'
        && (!previousNarrowWorkspaceRef.current || previousShowPanelsRef.current !== editor.showPanels),
      unsubscribe: [],
    };
    automationShowLifecycleRef.current.current = request;
    request.unsubscribe.push(
      useEditorStore.subscribe((next, previous) => {
        if (next.experienceMode === previous.experienceMode
          && next.hubOpen === previous.hubOpen
          && next.zenMode === previous.zenMode
          && next.showPanels === previous.showPanels) return;
        const agent = useAgentWorkspaceStore.getState();
        const studio = useCreativeStudioLayoutStore.getState();
        if (!isAutomationShowEligible(previous, agent, studio)
          || !isAutomationShowEligible(next, agent, studio)
          || (next.showPanels !== previous.showPanels && !next.showPanels)) {
          retireAutomationShow(request);
        }
      }),
      useAgentWorkspaceStore.subscribe((next, previous) => {
        if (!agentWorkspaceDockPresentationChanged(next, previous)) return;
        const editor = useEditorStore.getState();
        const studio = useCreativeStudioLayoutStore.getState();
        if (!isAutomationShowEligible(editor, previous, studio)
          || !isAutomationShowEligible(editor, next, studio)) {
          retireAutomationShow(request);
        }
      }),
      useCreativeStudioLayoutStore.subscribe((next, previous) => {
        if (next.open === previous.open) return;
        const editor = useEditorStore.getState();
        const agent = useAgentWorkspaceStore.getState();
        if (!isAutomationShowEligible(editor, agent, previous)
          || !isAutomationShowEligible(editor, agent, next)) {
          retireAutomationShow(request);
        }
      }),
    );
    if (surface === 'narrow' && automationShowLifecycleRef.current.current === request) {
      setNarrowPanelSheetContext('automation');
      setNarrowPanelSheetOpen(true);
    }
  }, [retireAutomationShow]);

  const consumeAutomationShow = useCallback((hostSurface: AutomationShowSurface): boolean => {
    const request = automationShowLifecycleRef.current.current;
    if (!request) return false;
    const editor = useEditorStore.getState();
    const agent = useAgentWorkspaceStore.getState();
    const studio = useCreativeStudioLayoutStore.getState();
    const surface: AutomationShowSurface = isNarrowPanelDockWorkspace(window.innerWidth) ? 'narrow' : 'wide';
    if (!isAutomationShowEligible(editor, agent, studio) || surface !== request.surface) {
      retireAutomationShow(request);
      return false;
    }
    if (hostSurface !== request.surface || request.consumed
      || automationShowLifecycleRef.current.current !== request) return false;
    request.consumed = true;
    if (!request.awaitingVisibility) retireAutomationShow(request);
    return true;
  }, [retireAutomationShow]);

  const automationRootReady = useAfterFirstScreen(hubOpen);
  useEffect(() => registerEditorEntryWarmup(warmEditorSurfaces), []);
  const idleEditorWarmupSettledRef = useRef(false);
  useEffect(() => {
    if (idleEditorWarmupSettledRef.current) return;
    // Entering the editor mounts the chrome itself; the idle run is only for the Hub.
    if (!hubOpen) {
      idleEditorWarmupSettledRef.current = true;
      return;
    }
    return scheduleIdleEditorEntryWarmup(() => {
      idleEditorWarmupSettledRef.current = true;
    });
  }, [hubOpen]);

  // UX10 F2 — the engine's printed `#engine=` link lands in Ask, as the Start screen's Open Ask does.
  useEffect(() => {
    if (openAskOnEngineLinkArrival(__AGENT_RUNS__)) useEditorStore.getState().leaveHubForAsk();
  }, []);

  useEffect(() => {
    if (!narrowWorkspace) {
      setNarrowPanelSheetOpen(false);
      setNarrowPanelSheetContext('inspector');
    }
  }, [narrowWorkspace]);

  useEffect(() => {
    const rememberPanelDockFocusSurface = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        panelDockFocusSurfaceRef.current = null;
      } else if (target.closest('[data-narrow-panel-sheet], [data-narrow-panel-sheet-trigger]')) {
        panelDockFocusSurfaceRef.current = 'narrow';
      } else if (target.closest('#editor-panel-dock')) {
        panelDockFocusSurfaceRef.current = 'wide';
      } else {
        panelDockFocusSurfaceRef.current = null;
      }
    };

    document.addEventListener('focusin', rememberPanelDockFocusSurface);
    return () => document.removeEventListener('focusin', rememberPanelDockFocusSurface);
  }, []);

  useEffect(() => {
    const wasNarrow = previousNarrowWorkspaceRef.current;
    previousNarrowWorkspaceRef.current = narrowWorkspace;
    if (wasNarrow === narrowWorkspace || !showPanels || zenMode || hubOpen) {
      return;
    }

    const removedSurface = panelDockFocusSurfaceRef.current;
    if (narrowWorkspace && removedSurface === 'wide') {
      const frame = window.requestAnimationFrame(() => {
        const active = document.activeElement;
        const focusWasLost = active === document.body || !(active instanceof HTMLElement) || !active.isConnected;
        if (
          isNarrowPanelDockWorkspace(window.innerWidth) &&
          focusWasLost
        ) {
          narrowPanelTriggerRef.current?.focus({ preventScroll: true });
        }
      });
      return () => window.cancelAnimationFrame(frame);
    }

    if (!narrowWorkspace && removedSurface === 'narrow') {
      const frame = window.requestAnimationFrame(() => {
        const active = document.activeElement;
        const focusWasLost = active === document.body || !(active instanceof HTMLElement) || !active.isConnected;
        if (
          !isNarrowPanelDockWorkspace(window.innerWidth) &&
          focusWasLost
        ) {
          document.getElementById('editor-panel-dock')?.focus({ preventScroll: true });
        }
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [hubOpen, narrowWorkspace, showPanels, zenMode]);

  useEffect(() => {
    const previous = previousShowPanelsRef.current;
    previousShowPanelsRef.current = showPanels;

    const request = automationShowLifecycleRef.current.current;
    if (request?.awaitingVisibility) {
      const editor = useEditorStore.getState();
      const agent = useAgentWorkspaceStore.getState();
      const studio = useCreativeStudioLayoutStore.getState();
      if (!isAutomationShowEligible(editor, agent, studio)
        || !isNarrowPanelDockWorkspace(window.innerWidth)) {
        retireAutomationShow(request);
      } else {
        if (automationShowLifecycleRef.current.current === request
          && request.surface === 'narrow' && narrowWorkspace && showPanels === editor.showPanels) {
          request.awaitingVisibility = false;
          setNarrowPanelSheetContext('automation');
          setNarrowPanelSheetOpen(true);
          if (request.consumed) retireAutomationShow(request);
        }
        return;
      }
    }

    if (!narrowWorkspace) {
      return;
    }

    if (!showPanels) {
      setNarrowPanelSheetOpen(false);
      setNarrowPanelSheetContext('inspector');
    } else if (!previous) {
      // Store-driven panel visibility is a generic inspector action. Do not
      // reopen a previously closed automation context just because the dock
      // became visible again.
      setNarrowPanelSheetContext('inspector');
      setNarrowPanelSheetOpen(true);
    }
  }, [narrowWorkspace, retireAutomationShow, showPanels]);

  // Choosing or collapsing a dock panel opens the narrow Inspector sheet. Read
  // through a store subscription, not a selector: AppShell renders the whole
  // editor, and a selector here re-rendered all of it on every panel tab click.
  useEffect(() => {
    if (!narrowWorkspace || !showPanels) return undefined;
    return useEditorStore.subscribe((state, previous) => {
      if (state.activeEssentialPanel !== previous.activeEssentialPanel || state.collapsedPanels !== previous.collapsedPanels) {
        setNarrowPanelSheetOpen(true);
      }
    });
  }, [narrowWorkspace, showPanels]);

  // A focus request can name the panel that is already selected (Essentials)
  // or isolated (Pro), so it must open the narrow Inspector sheet without
  // relying on layout state changing. The dock consumes and acknowledges the
  // request only after this sheet is no longer inert.
  useEffect(() => {
    if (
      panelDockFocusRequestGeneration !== null
      && narrowWorkspace
      && showPanels
    ) {
      setNarrowPanelSheetContext('inspector');
      setNarrowPanelSheetOpen(true);
    }
  }, [narrowWorkspace, panelDockFocusRequestGeneration, showPanels]);

  // At narrow widths the dock stays mounted behind its temporary sheet, so the
  // command listener can stay subscribed and the panels retain their state
  // while the user temporarily returns to the canvas.
  //
  // Show reserves exact ownership before the dock's bubble listener publishes.
  // Legacy Focus retains its separate frame replay into the mounted drawer.
  useEffect(() => {
    const receiveAutomationPanelCommand = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!isAutomationPanelCommandEventDetail(detail)) return;
      if (detail.command === 'show') {
        setPendingNarrowAutomationCommand(null);
        reserveAutomationShow();
        return;
      }
      retireAutomationShow();
      if (
        detail.command !== 'focus' ||
        !previousNarrowWorkspaceRef.current || deliveringNarrowAutomationCommandRef.current ||
        // In agent builds "focus" opens the dedicated Agent workspace (its
        // narrow presentation is a sheet of its own), so the Inspector drawer
        // must not race it; the drawer only serves "focus" where there is no
        // workspace to open.
        (detail.command === 'focus' && __AGENT_RUNS__)
      ) {
        return;
      }

      setPendingNarrowAutomationCommand({
        command: detail.command,
        showGeneration: automationShowLifecycleRef.current.generation,
      });
      setNarrowPanelSheetContext('automation');
      setNarrowPanelSheetOpen(true);
    };
    const receiveAutomationPanelVisibility = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (isAutomationPanelVisibilityEventDetail(detail) && detail.collapsed) {
        retireAutomationShow();
      }
    };
    const resetAutomationShow = () => retireAutomationShow();

    window.addEventListener(
      AUTOMATION_PANEL_COMMAND_EVENT,
      receiveAutomationPanelCommand,
      true,
    );
    window.addEventListener(AUTOMATION_PANEL_VISIBILITY_EVENT, receiveAutomationPanelVisibility, true);
    window.addEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, resetAutomationShow, true);
    return () => {
      window.removeEventListener(
        AUTOMATION_PANEL_COMMAND_EVENT,
        receiveAutomationPanelCommand,
        true,
      );
      window.removeEventListener(AUTOMATION_PANEL_VISIBILITY_EVENT, receiveAutomationPanelVisibility, true);
      window.removeEventListener(PANEL_DOCK_AUXILIARY_RESET_EVENT, resetAutomationShow, true);
      retireAutomationShow();
    };
  }, [reserveAutomationShow, retireAutomationShow]);

  useEffect(() => {
    if (
      !narrowWorkspace ||
      !narrowPanelSheetOpen ||
      !pendingNarrowAutomationCommand
    ) {
      return;
    }

    const captured = pendingNarrowAutomationCommand;
    const frame = window.requestAnimationFrame(() => {
      if (captured.showGeneration !== automationShowLifecycleRef.current.generation) {
        setPendingNarrowAutomationCommand((current) => current === captured ? null : current);
        return;
      }
      deliveringNarrowAutomationCommandRef.current = true;
      try {
        dispatchAutomationPanelCommand(captured.command);
      } finally {
        deliveringNarrowAutomationCommandRef.current = false;
        setPendingNarrowAutomationCommand((current) => current === captured ? null : current);
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [narrowPanelSheetOpen, narrowWorkspace, pendingNarrowAutomationCommand]);

  useEffect(() => {
    const chrome = appChromeRef.current;

    if (!chrome) {
      return;
    }

    if (
      creativeStudioOpen || !keepBehindPage &&
      (automationDocumentIsolationActive || chrome.dataset.documentTabsBusy === 'true')
    ) {
      chrome.setAttribute('inert', '');
    } else {
      chrome.removeAttribute('inert');
    }
    // The menus act on the open photo, which during such a Keep is the one being saved.
    if (keepBehindPage) menuSeatRef.current?.setAttribute('inert', '');
    else menuSeatRef.current?.removeAttribute('inert');
  }, [automationDocumentIsolationActive, creativeStudioOpen, keepBehindPage]);

  useEffect(() => {
    const stage = canvasStageRef.current;
    if (!stage) return;
    if (creativeStudioOpen) stage.setAttribute('inert', '');
    else stage.removeAttribute('inert');
  }, [creativeStudioOpen]);


  useEffect(() => {
    if (creativeStudioOpen) setCreativeStudioMounted(true);
  }, [creativeStudioOpen]);

  const closeCreativeStudioAndRestoreFocus = (): void => {
    closeCreativeStudio();
    window.requestAnimationFrame(() => creativeStudioReturnFocus?.focus({ preventScroll: true }));
  };
  const closeCreativeStudioToPublishedCanvas = (): void => {
    closeCreativeStudio();
    window.requestAnimationFrame(() => document.getElementById('canvas-workspace')?.focus({ preventScroll: true }));
  };

  const previousAskOpenRef = useRef(agentWorkspaceOpen);
  const previousHubAskProjectIdRef = useRef(agentHubAskProjectId);
  useEffect(() => {
    const previousHubAskProjectId = previousHubAskProjectIdRef.current;
    const editorClosed = !hubOpen && previousAskOpenRef.current && !agentWorkspaceOpen;
    const library = useLibraryStore.getState();
    const hubClosedOnSameProject =
      hubOpen &&
      previousHubAskProjectId !== null &&
      agentHubAskProjectId === null &&
      library.hubSection === 'projects' &&
      library.hubProjectId === previousHubAskProjectId;
    previousAskOpenRef.current = agentWorkspaceOpen;
    previousHubAskProjectIdRef.current = agentHubAskProjectId;
    if ((!editorClosed && !hubClosedOnSameProject) || agentWorkspaceSurface !== 'ask' || agentSheetViewport) return;
    // The sheet frame owns modal focus; a preserved desktop column needs its own close handoff.
    const frame = window.requestAnimationFrame(() => {
      const entry = document.querySelector<HTMLElement>(hubClosedOnSameProject ? '[data-hub-open-ask]' : '[data-agent-run-topbar-shortcut], [data-hub-open-ask]');
      if (entry?.isConnected && !entry.closest('[hidden], [inert], [aria-hidden="true"]')) {
        entry.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [agentHubAskProjectId, agentWorkspaceOpen, agentWorkspaceSurface, agentSheetViewport, hubOpen]);

  const previousHubOpenRef = useRef(hubOpen);
  const previousZenModeRef = useRef(zenMode);

  /*
   * The hub and the Zen toggle both unmount the surface that holds focus —
   * ProjectHub's subtree, or the whole chrome row — and neither hands focus on.
   * Focus is state: filling the hole with the canvas workspace announces the
   * document that just opened and keeps the Tab walk where the user was.
   *
   * Gated on focus already being lost, so this can only ever fill a hole and
   * never steal from a surface that placed focus deliberately.
   */
  useEffect(() => {
    const hubClosed = previousHubOpenRef.current && !hubOpen;
    const zenEntered = !previousZenModeRef.current && zenMode;
    previousHubOpenRef.current = hubOpen;
    previousZenModeRef.current = zenMode;
    if (!hubClosed && !zenEntered) return;
    const active = document.activeElement;
    const focusIsLost =
      active === document.body || !(active instanceof HTMLElement) || !active.isConnected;
    if (!focusIsLost) return;
    const canvas = document.getElementById('canvas-workspace');
    if (!(canvas instanceof HTMLElement)) return;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      const focusRemainsLost =
        active === document.body || !(active instanceof HTMLElement) || !active.isConnected;
      if (focusRemainsLost && canvas.isConnected && !canvas.closest('[inert]')) {
        canvas.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hubOpen, zenMode]);

  useEffect(() => {
    if (!agentWorkspaceModalActive || !agentWorkspaceHostRef.current) return;
    return isolateAgentWorkspaceModalBackground(agentWorkspaceHostRef.current);
  }, [agentWorkspaceModalActive]);

  // Leaving the narrow sheet drops any standing peek request, so returning to
  // phone re-enters peek only through the same guarded transition.
  useEffect(() => {
    if (agentSheetPresentationActive) return;
    setAgentSheetMode((current: AgentSheetModeState) => (current.mode === 'review' ? current : REVIEW_SHEET_MODE));
  }, [agentSheetPresentationActive]);

  /*
   * The two skip-link gates, written against the branches that actually mount
   * the landmarks rather than against a shorter approximation of them: the tool
   * rail is also gone while Creative Studio owns the stage, and the dock id
   * belongs to the Pro/Essentials <aside> — not to the narrow sheet's open
   * button, the restore button, or the agent column that replaces it.
   */
  const toolRailMounted = !creativeStudioOpen && !zenMode && !hubOpen;
  const projectPhotosShown = useLibraryStore(state => state.hubProjectId !== null && (state.projects.find(project => project.id === state.hubProjectId)?.documents.length ?? 0) > 0);
  // Ask's box is the one place a keyboard user types a request; without this link it sat ~48 Tab presses from the top.
  const askSkipLinkMounted = agentWorkspaceActive && ((agentWorkspaceOpen && agentWorkspaceSurface === 'ask') || askSeatForSendingRun);
  const panelDockMounted =
    !hubOpen &&
    !zenMode &&
    !(agentWorkspaceActive && !agentManualPanelsActive && !agentSharedRowActive) &&
    !narrowWorkspace &&
    (showPanels || agentManualPanelsActive);

  const closeNarrowPanelSheet = () => {
    retireAutomationShow();
    setPendingNarrowAutomationCommand(null);
    setNarrowPanelSheetOpen(false);
    setNarrowPanelSheetContext('inspector');
  };

  return (
    <LazyBoundary>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          {automationRootReady ? (
            <Suspense fallback={null}>
              <AutomationRoot />
            </Suspense>
          ) : null}
          <ScheduledRunsSeat />
          {getPlatformHost().window.systemMenu ? <SystemMenuSeat /> : null}
          <EditorNoticeSeatContext.Provider value={noticeSeat}>
            <div
              aria-hidden={creativeStudioOpen || undefined}
              className="app-chrome relative grid h-full w-full overflow-clip bg-app text-primary"
              data-ask-stage={agentSharedRowActive || undefined}
              data-hub-open={hubOpen ? 'true' : 'false'}
              data-zen={zenMode || undefined}
              data-automation-isolated={
                automationDocumentIsolationActive ? 'true' : 'false'
              }
              ref={appChromeRef}
              style={{
                // CR1 — the measured phone-peek strip height, published once
                // for every canvas overlay that owns a bottom corner. `0px`
                // outside peek, so nothing moves in the ordinary case.
                ...editorStageGutterStyle,
                // Hub takes precedence over zen: MenuBar stays as the one global header
                // (topbar row), everything else collapses to the full-bleed workspace.
                gridTemplateRows: hubOpen
                  ? 'var(--topbar-h) var(--hub-notice-row) minmax(0, 1fr)'
                  : zenMode
                    ? 'minmax(0, 1fr)'
                    : 'var(--topbar-h) var(--optionsbar-h) minmax(0, 1fr) var(--statusbar-h)',
              }}
            >
              {/*
                One skip link for a 192-stop page left the 136-stop panel dock
                37 Tab presses away and the tool rail reachable by no route but
                the Window menu. Each link is published only while the landmark
                it names is in the tree, so none of them can land on nothing,
                and the active workspace stays first.
              */}
              <div className={SKIP_LINK_ROW_CLASS}>
                <a className={SKIP_LINK_CLASS} href={hubOpen ? '#project-hub' : '#canvas-workspace'}>
                  {hubOpen ? 'Skip to Projects' : 'Skip to canvas'}
                </a>
                {hubOpen && projectPhotosShown ? (
                  <a className={SKIP_LINK_CLASS} href="#project-hub" onClick={focusProjectPhoto}>
                    Skip to photos
                  </a>
                ) : null}
                {askSkipLinkMounted ? (
                  <a className={SKIP_LINK_CLASS} href="#ask-composer" onClick={focusAskComposer}>
                    Skip to Ask
                  </a>
                ) : null}
                {toolRailMounted ? (
                  <a className={SKIP_LINK_CLASS} href="#editor-tool-rail">
                    Skip to tools
                  </a>
                ) : null}
                {panelDockMounted ? (
                  <a className={SKIP_LINK_CLASS} href="#editor-panel-dock">
                    Skip to panels
                  </a>
                ) : null}
              </div>
              {/* Keep MenuBar mounted in Zen mode so the shared command registry remains available to agents. In the hub it is the one persistent global header, so it renders even when zen is also set. */}
              <div className={zenMode && !hubOpen ? 'hidden' : 'contents'} ref={menuSeatRef}>
                <LazySurfaceBoundary catches="defects" name="Menu Bar" presentation="seat-below" whileBroken={<KeysWithoutMenuBar />}>
                  <MenuBar />
                </LazySurfaceBoundary>
              </div>
              {zenMode || hubOpen ? null : (
                <Suspense fallback={<EditorSurfacesSkeleton seat="options" />}>
                  <ToolOptionsBar />
                </Suspense>
              )}
              <div className="editor-notice-seat" data-editor-notice-seat="true" ref={setNoticeSeat}>{outsideNotice}</div>
              <main
                className="relative grid min-h-0 min-w-0 w-full overflow-hidden"
                data-agent-workspace={
                  agentWorkspaceActive ? agentWorkspacePresentation : 'closed'
                }
                style={{
                  gridTemplateColumns:
                    hubOpen
                      ? agentWorkspaceInColumn
                        ? 'minmax(0, 1fr) 4px ' + agentWorkspaceWidth.toString() + 'px'
                        : 'minmax(0, 1fr)'
                      : zenMode
                        ? 'minmax(0, 1fr)'
                      : agentWorkspaceInColumn
                        ? 'var(--toolbar-w) minmax(0, 1fr) 4px ' +
                          agentWorkspaceWidth.toString() +
                          'px' +
                          (agentSharedRowActive ? ' 4px ' + askDockWidth.toString() + 'px' : '')
                        : // The agent's narrow sheet floats over the canvas, so
                          // the right column collapses away entirely rather
                          // than leaving a dock-shaped hole behind it.
                          narrowWorkspace || (agentWorkspaceActive && !agentManualPanelsActive)
                          ? 'var(--toolbar-w) minmax(0, 1fr)'
                          : showPanels || agentManualPanelsActive
                            ? 'var(--toolbar-w) minmax(0, 1fr) 4px ' +
                              panelWidth.toString() +
                              'px'
                            : 'var(--toolbar-w) minmax(0, 1fr) 0px',
                  // The LEDGER drawer is a second row spanning the stage and the
                  // agent column. Auto-placement keeps the toolbar, canvas,
                  // handle, and column in row 1; the drawer places itself.
                  ...(agentWorkspaceInColumn
                    ? { gridTemplateRows: 'minmax(0, 1fr) auto' }
                    : {}),
                }}
              >
                {creativeStudioOpen ? null : zenMode || hubOpen ? null : (
                  <Suspense fallback={<EditorSurfacesSkeleton seat="rail" />}>
                    <Toolbar />
                  </Suspense>
                )}
                <div aria-hidden={creativeStudioOpen || undefined} className={creativeStudioOpen ? 'hidden' : `flex min-h-0 min-w-0 flex-col overflow-hidden${hubOpen ? ' relative' : ''}`} ref={canvasStageRef}>
                  {zenMode || hubOpen ? null : (
                    <Suspense fallback={<EditorSurfacesSkeleton seat="tabs" />}>
                      <DocumentTabStrip />
                    </Suspense>
                  )}
                  {hubOpen || creativeStudioOpen || agentWorkspaceModalActive ? null : <CanvasProjectPhotoConflict />}
                  {/* Always wrapped, so opening Two Up never remounts the canvas. */}
                  <div className="flex min-h-0 min-w-0 flex-1">
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col"><CanvasView /></div>
                    {zenMode || hubOpen ? null : <TwoUpSeat />}
                  </div>
                </div>
                <div
                  className="pointer-events-none absolute inset-0 z-20"
                  hidden={nextStepsHidden}
                  id={NEXT_STEPS_STRIP_PORTAL_ID}
                />
                {agentWorkspaceModalActive ? (
                  <div
                    aria-hidden="true"
                    className="fixed inset-0 z-cover bg-scrim backdrop-blur-[2px]"
                    data-agent-workspace-modal-layer="backdrop"
                  />
                ) : null}
                {photoReserved && !agentWorkspaceOpen ? <div aria-hidden="true" style={{ gridColumn: 4 }} /> : null}
                {agentWorkspaceMounted && AgentWorkspaceShell ? (
                  // Keep the run component mounted while Hub or Zen temporarily
                  // owns the stage. Unmounting would discard the in-memory run,
                  // receipts, and journal without passing through the shell's
                  // guarded Close action. `hidden` preserves state while making
                  // the inactive workspace absent from layout and accessibility.
                  <div
                    className={agentWorkspaceVisible ? 'contents' : 'hidden'}
                    data-agent-workspace-preserved={
                      agentWorkspaceActive ? 'visible' : 'hidden'
                    }
                    ref={agentWorkspaceHostRef}
                  >
                    {agentWorkspaceInColumn ? (
                      <AgentWorkspaceResizeHandle
                        defaultWidth={agentSharedRowActive ? AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH : AGENT_WORKSPACE_DEFAULT_WIDTH}
                        maxWidth={agentSharedRowActive && agentSharedRowMaxWidth !== null ? agentSharedRowMaxWidth : AGENT_WORKSPACE_MAX_WIDTH}
                        minWidth={agentSharedRowActive ? AGENT_WORKSPACE_SHARED_MIN_WIDTH : AGENT_WORKSPACE_MIN_WIDTH}
                        onWidthChange={setAgentWorkspaceWidth}
                        width={agentWorkspaceWidth}
                      />
                    ) : null}
                    {/* Ask is an optional chunk. A cold offline failure must leave the
                        editor and its unsaved work usable, so the boundary sits inside this
                        preserved host and outside nothing else. Retry resets only the optional
                        workspace loader, preserving the editor and its document. */}
                    <AgentWorkspaceModalFrame
                      frameRef={agentWorkspaceModalFrameRef}
                      modalActive={agentWorkspaceModalActive}
                      returnFocusRef={agentWorkspaceReturnFocusRef}
                    ><AskWorkspaceLoadBoundary
                      onRetry={AgentWorkspaceShell.retry}
                      onReturnToEditor={closeAgentWorkspace}
                      presentation={agentWorkspacePresentation}
                      returnFocusRef={agentWorkspaceReturnFocusRef}
                      visible={agentWorkspaceVisible}
                    >
                      <Suspense
                        fallback={
                          <AgentWorkspaceLoadingSurface
                            active={agentWorkspaceActive}
                            onClose={closeAgentWorkspace}
                            presentation={agentWorkspacePresentation}
                            returnFocusRef={agentWorkspaceReturnFocusRef}
                          />
                        }
                      >
                        <ProjectPhotoConflictCanvasContext.Provider value={!hubOpen && !creativeStudioOpen && !agentWorkspaceModalActive}>
                          <AgentWorkspaceShell
                            active={agentWorkspaceVisible}
                            editorPanelsVisible={agentManualPanelsActive}
                            onClose={closeAgentWorkspace}
                            onRequestSheetMode={requestAgentSheetMode}
                            presentation={agentWorkspacePresentation}
                            returnFocusRef={agentWorkspaceReturnFocusRef}
                            modalFrameRef={agentWorkspaceModalFrameRef}
                            sheetMode={effectiveAgentSheetMode}
                          />
                        </ProjectPhotoConflictCanvasContext.Provider>
                      </Suspense>
                    </AskWorkspaceLoadBoundary></AgentWorkspaceModalFrame>
                  </div>
                ) : null}
                {hubOpen ? null : zenMode ? (
                  <ZenModeChrome onExit={() => setZenMode(false)} />
                ) : agentWorkspaceActive && !agentManualPanelsActive && !agentSharedRowActive ? null : narrowWorkspace ? (
                  showPanels || agentManualPanelsActive ? (
                    <>
                      <NarrowPanelDockOpenButton
                        buttonRef={narrowPanelTriggerRef}
                        onClick={() => {
                          setNarrowPanelSheetContext('inspector');
                          setNarrowPanelSheetOpen(true);
                        }}
                        open={narrowPanelSheetOpen}
                      />
                      <NarrowPanelDockSheet
                        consumeAutomationShow={consumeAutomationShow}
                        context={narrowPanelSheetContext}
                        onClose={closeNarrowPanelSheet}
                        open={narrowPanelSheetOpen}
                        triggerRef={narrowPanelTriggerRef}
                      />
                    </>
                  ) : (
                    <PanelDockRestoreButton onClick={togglePanels} />
                  )
                ) : agentSharedRowActive && !askDockExpanded ? (
                  <AskPanelRail />
                ) : showPanels || agentManualPanelsActive ? (
                  <>
                    <PanelDockResizeHandle
                      onWidthChange={agentSharedRowActive
                        // Beside Ask the dock may widen only while the canvas keeps its 640 px.
                        ? (width) => setPanelWidth(Math.min(width, Math.max(panelWidth,
                          window.innerWidth - TOOL_RAIL_WIDTH - 8 - agentWorkspaceWidth - AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH)))
                        : setPanelWidth}
                      panelWidth={panelWidth}
                    />
                    <Suspense fallback={<EditorSurfacesSkeleton seat="dock" />}>
                      <PanelDock consumeAutomationShow={consumeAutomationShow} automationShowSurface="wide" />
                    </Suspense>
                  </>
                ) : (
                  <PanelDockRestoreButton onClick={togglePanels} />
                )}
              </main>
              {zenMode || hubOpen ? null : (
                <Suspense fallback={<EditorSurfacesSkeleton seat="status" />}>
                  <StatusBar />
                </Suspense>
              )}
              <HistoryTransitionAnnouncer />
              <ServiceWorkerUpdateBanner />
            </div>
            <AutomationIsolationGuard
              active={
                automationDocumentIsolationActive &&
                !automationIsolationQuarantine
              }
              behindPage={keepBehindPage}
            />
            <AutomationRecoveryGuard
              quarantine={automationIsolationQuarantine}
            />
            <AutomationRecoveryGuard
              confirmBody="Reloading may discard unsaved work in this browser session. If you stay, this session remains open but editing remains blocked. Reload restarts GIMPshop Web; it does not save or recover the unpublished Studio result."
              description="GIMPshop Web could not verify that Creative Studio publication rolled back safely. Editing remains blocked to protect this session."
              quarantine={effectiveStudioPublicationQuarantine}
              title="Creative Studio Recovery Required"
            />
            {creativeStudioMounted ? (
              <Suspense fallback={creativeStudioOpen ? <CreativeStudioLoadingSurface onClose={closeCreativeStudioAndRestoreFocus} /> : null}>
                <CreativeStudioRoot
                  active={creativeStudioOpen}
                  focusRequest={creativeStudioFocusRequest}
                  onClose={closeCreativeStudioAndRestoreFocus}
                  onPause={closeCreativeStudioToPublishedCanvas}
                  onPublished={closeCreativeStudioToPublishedCanvas}
                />
              </Suspense>
            ) : null}
          </EditorNoticeSeatContext.Provider>
          {/*
            The host consumes the job coordinator, which now arrives with the lazy
            `AutomationRoot` above rather than from an ancestor provider. Both are
            mounted at boot, so without this gate the host can render first and
            throw on a missing coordinator, taking the tree down through
            `AppErrorBoundary`.
          */}
          {automationIsolationQuarantine || effectiveStudioPublicationQuarantine ? null : (
            <ExternalAutomationHostSeat
              askStage={agentSharedRowActive}
              creativeStudioOpen={creativeStudioOpen}
              gutterStyle={editorStageGutterStyle}
            />
          )}
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </LazyBoundary>
  );
}

/**
 * Mounts the external automation host once the lazy `AutomationRoot` has
 * published its job coordinator. The subscription lives here, not in
 * `AppShell`: the coordinator republishes on every background job-pump pass
 * (a new runner object each time), and each publication re-rendered the whole
 * editor twice, every few seconds, with nothing happening.
 */
const ExternalAutomationHostSeat = memo(function ExternalAutomationHostSeat({ askStage, creativeStudioOpen, gutterStyle }: {
  askStage: boolean;
  creativeStudioOpen: boolean;
  gutterStyle: CSSProperties;
}) {
  const published = useAutomationJobCoordinatorPublished();
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (creativeStudioOpen) host.setAttribute('inert', '');
    else host.removeAttribute('inert');
  }, [published, creativeStudioOpen]);

  if (!published) return null;
  return (
    <div
      aria-hidden={creativeStudioOpen || undefined}
      data-editor-stage-gutters="true"
      ref={hostRef}
      // The Jobs launcher inside is `fixed` and lives OUTSIDE `.app-chrome`, so the
      // stage gutters must be declared here too or its `var()` seats fall back to 0.
      data-ask-stage={askStage || undefined}
      style={gutterStyle}
    >
      <Suspense fallback={null}>
        <AutomationWorkspaceHost />
      </Suspense>
    </div>
  );
});

// ── 5. Automation Recovery Guard ──────────────────────────────────────────────

function AutomationRecoveryGuard({
  quarantine,
  title = 'Automation Recovery Required',
  description = 'GIMPshop Web could not verify that the automation restored safely. Editing remains blocked to protect this session.',
  confirmBody = 'Reloading may discard unsaved work in this browser session. If you stay, this browser session remains open but editing remains blocked. Reload restarts GIMPshop Web; it does not recover the automation.',
}: {
  quarantine: AutomationIsolationQuarantine | StudioPublicationTransitionQuarantine | null;
  title?: string;
  description?: string;
  confirmBody?: string;
}) {
  const [confirmReload, setConfirmReload] = useState(false);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  const restoreReloadFocusRef = useRef(false);
  const [surfaceStyle, setSurfaceStyle] = useState<CSSProperties>(() =>
    recoverySurfaceStyleFromWindow(),
  );

  const handleConfirmReloadOpenChange = (open: boolean) => {
    if (open) restoreReloadFocusRef.current = true;
    setConfirmReload(open);
  };

  useEffect(() => {
    if (
      !shouldRestoreRecoveryReloadFocus(
        confirmReload,
        restoreReloadFocusRef.current,
        quarantine !== null,
      )
    )
      return;

    const frame = window.requestAnimationFrame(() => {
      restoreReloadFocusRef.current = false;
      reloadButtonRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [confirmReload, quarantine]);

  useEffect(() => {
    if (!quarantine) return;
    const update = () => setSurfaceStyle(recoverySurfaceStyleFromWindow());
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
    return () => {
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, [quarantine]);

  return (
    <>
      <Dialog
        description={description}
        dismissable={false}
        initialFocusRef={reloadButtonRef}
        onOpenChange={() => undefined}
        open={quarantine !== null}
        overlayClassName="z-safety"
        role="alertdialog"
        showCloseButton={false}
        surfaceClassName="z-safety"
        surfaceStyle={surfaceStyle}
        title={title}
      >
        <p className="mt-2 text-[12px] leading-5 text-muted">
          Reloading is the only available recovery action and may discard
          unsaved work in this browser session.
        </p>
        <button
          className="btn btn-solid btn-danger focus-ring-danger mo-press mt-4 min-h-11 rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white hover:bg-danger-action-hover"
          onClick={() => handleConfirmReloadOpenChange(true)}
          ref={reloadButtonRef}
          type="button"
        >
          Reload GIMPshop Web…
        </button>
      </Dialog>
      <ConfirmDialog
        body={confirmBody}
        cancelLabel="Stay Blocked"
        confirmLabel="Reload GIMPshop Web"
        onConfirm={reloadRecoveryPage}
        onOpenChange={handleConfirmReloadOpenChange}
        overlayClassName="z-safety-confirm"
        open={confirmReload}
        surfaceClassName="z-safety-confirm"
        surfaceStyle={surfaceStyle}
        title="Reload GIMPshop Web?"
      />
    </>
  );
}

// ── 6. Isolation and Update Overlays ──────────────────────────────────────────

function recoverySurfaceStyleFromWindow(): CSSProperties {
  if (typeof window === 'undefined') return {};
  const viewport = window.visualViewport;
  const width = viewport?.width ?? window.innerWidth;
  const height = viewport?.height ?? window.innerHeight;
  const rootZoom =
    Number.parseFloat(window.getComputedStyle(document.documentElement).zoom) ||
    1;
  return recoveryDialogSurfaceStyle(width, height, rootZoom);
}

function AutomationIsolationGuard({ active, behindPage }: { active: boolean; behindPage: boolean }) {
  useEffect(() => {
    if (!active) {
      return;
    }

    const blockInteractiveShortcut = (event: globalThis.KeyboardEvent) => {
      if (!shouldBlockAutomationIsolationKey(event) || hubKeepLetsThrough(event)) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
    };

    window.addEventListener('keydown', blockInteractiveShortcut, true);
    return () =>
      window.removeEventListener('keydown', blockInteractiveShortcut, true);
  }, [active]);

  // The drafts bar shows a Keep's progress; a dimmed window per photo would strobe over it.
  if (!active || behindPage) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className={AUTOMATION_ISOLATION_GUARD_CLASS}
      data-agent-workspace-modal-layer="automation-isolation"
      role="status"
    >
      <div className="rounded-floating border border-accent bg-panel-raised px-3 py-2 text-[12px] text-primary shadow-floating">
        {isolatedImageWorkMessage}
      </div>
    </div>
  );
}

/*
 * Undo and Redo used to say nothing on any route — keyboard, Edit menu or the
 * History panel's own buttons. This is the one announcement for all three.
 *
 * Its own component so only it re-renders on history churn, and mounted here,
 * outside the `zenMode || hubOpen` conditionals, because the StatusBar — the
 * other plausible host — is unmounted in both. It is mounted at rest with empty
 * text: a live region created together with its text is announced by nothing.
 */
function HistoryTransitionAnnouncer() {
  const history = useEditorStore((state) => state.history);
  const automationDocumentIsolationActive = useEditorStore(
    (state) => state.automationDocumentIsolationActive,
  );
  const previousRef = useRef({
    redoLength: history.redoStack.length,
    redoTop: history.redoStack[history.redoStack.length - 1] ?? null,
    undoLength: history.undoStack.length,
    undoTop: history.undoStack[history.undoStack.length - 1] ?? null,
  });
  const repeatRef = useRef(0);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const previous = previousRef.current;
    const undoLength = history.undoStack.length;
    const redoLength = history.redoStack.length;
    const undoTop = history.undoStack[undoLength - 1] ?? null;
    const redoTop = history.redoStack[redoLength - 1] ?? null;
    previousRef.current = { redoLength, redoTop, undoLength, undoTop };
    // An agent's own revert loop must not narrate itself to the operator.
    if (automationDocumentIsolationActive) return;
    /*
     * Mirrored stack lengths alone are not the signal, and reading them as one
     * makes the announcer lie: a divergent edit made after exactly one undo
     * pushes onto the undo stack and clears a one-entry redo stack, which is
     * arithmetically identical to a redo, and the app would say "Redid Crop."
     * about a command the user never redid.
     *
     * So the guard reads the thing itself — command identity. `undoCommand` and
     * `redoCommand` MOVE the same object between the stacks, and a push always
     * puts a brand-new command on top. The entry that appeared on one stack must
     * be the exact entry that left the other.
     *
     * Every other transition fails this test and stays silent: a push clearing
     * redo, a depth or memory trim, a tombstone sanitize, a branch detach, and a
     * redo that had to trim the far end of the undo stack. For an announcement,
     * quiet is the safe direction to fail in.
     */
    const undone =
      undoLength === previous.undoLength - 1
      && redoLength === previous.redoLength + 1
      && redoTop === previous.undoTop;
    const redone =
      redoLength === previous.redoLength - 1
      && undoLength === previous.undoLength + 1
      && undoTop === previous.redoTop;
    if (!undone && !redone) return;
    // After an undo the reversed command is on top of the redo stack, and after
    // a redo the reapplied one is on top of the undo stack. Neither sentence
    // invents a name the History panel does not already show.
    const label = undone ? nextRedoLabel(history) : nextUndoLabel(history);
    if (!label) return;
    repeatRef.current = (repeatRef.current + 1) % 2;
    setAnnouncement(
      (undone
        ? APP_SHELL_HISTORY_COPY.undone(label)
        : APP_SHELL_HISTORY_COPY.redone(label))
      + (repeatRef.current === 1 ? HISTORY_ANNOUNCEMENT_REPEAT_MARK : ''),
    );
  }, [automationDocumentIsolationActive, history]);

  return (
    <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">
      {announcement}
    </span>
  );
}

const noDialog = (): void => undefined;
const NO_MENU_BAR_DIALOGS: Parameters<typeof useGlobalKeymap>[1] = {
  toggleCommandPalette: noDialog,
  toggleShortcuts: noDialog,
  openNewDocument: noDialog,
  openNewLayer: noDialog,
  openExport: noDialog,
  openMergeDown: noDialog,
  copyEditorHandoffPack: noDialog,
};

/**
 * The Menu Bar mounts the editor's only keymap, so a broken one would take Save and Undo with it while the
 * person goes on editing. The dialogs live in the Menu Bar too, so the keys that open one do nothing.
 */
function KeysWithoutMenuBar() {
  useGlobalKeymap(useOptionalCanvasActions(), NO_MENU_BAR_DIALOGS);
  return null;
}

function CanvasProjectPhotoConflict() {
  const actions = useOptionalCanvasActions();
  return <EditorNotice><ProjectEditorPhotoConflictNotice actions={actions} /></EditorNotice>;
}

/**
 * The update notice is a toast that ends when its condition does: reloading
 * replaces the page, so the toast needs no timer and no separate Later button
 * (the toast's own Dismiss is that exit). It is raised once per session.
 */
export const SERVICE_WORKER_UPDATE_TOAST_MESSAGE = 'A new version of GIMPshop Web is ready. Reload saves a recovery copy of unsaved work first, but clears Undo history.';
export const SERVICE_WORKER_RELOAD_SAVING_TOAST_MESSAGE = 'Saving a recovery copy before reloading…';

/** A recovery write that has not finished by then counts as failed, so a hung database never blocks the update. */
export const SERVICE_WORKER_RELOAD_CHECKPOINT_TIMEOUT_MS = 30_000;

function serviceWorkerReloadWarningBody(
  failedTabs: readonly string[],
  checkpointFailed: boolean,
  activeAskRun: boolean,
  activeBatchJob: boolean,
  timedOut: boolean,
): string {
  const parts: string[] = [];
  if (timedOut) {
    parts.push('Saving a recovery copy of your open work did not finish. Reloading now may discard unsaved edits.');
  } else if (failedTabs.length > 0) {
    const names = failedTabs.map((name) => `“${name}”`).join(', ');
    parts.push(`Could not save a recovery copy for ${names}. Reloading now will discard unsaved edits.`);
  } else if (checkpointFailed) {
    parts.push('Could not save a recovery copy of your open work. Reloading now will discard unsaved edits.');
  }
  if (activeAskRun) {
    parts.push('An Ask run is still in progress. Reloading now will stop it and discard unkept results.');
  }
  if (activeBatchJob) {
    parts.push('A batch run is still in progress. Reloading now will pause it.');
  }
  return parts.join(' ');
}

function ServiceWorkerUpdateBanner() {
  const actions = useOptionalCanvasActions();
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const updateReady = useServiceWorkerUpdateStore((state) => state.updateReady);
  const noticeDismissed = useServiceWorkerUpdateStore((state) => state.noticeDismissed);
  const dismissUpdateNotice = useServiceWorkerUpdateStore((state) => state.dismissUpdateNotice);
  const raised = useRef(false);
  const reloadingRef = useRef(false);
  const confirmedRef = useRef(false);
  const mountedRef = useRef(true);
  const [confirmBody, setConfirmBody] = useState<string | null>(null);
  const requestReloadRef = useRef<() => void>(() => {});

  const showUpdateToast = useCallback(() => {
    actionsRef.current?.showToast(
      SERVICE_WORKER_UPDATE_TOAST_MESSAGE,
      'info',
      {
        label: 'Reload',
        run: () => requestReloadRef.current(),
      },
      undefined,
      {
        ...conditionNotificationPolicy(null, 'service-worker-update'),
        replaceKey: 'service-worker-update',
      },
    );
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      useServiceWorkerUpdateStore.getState().setReloading(false);
    };
  }, []);

  const requestReload = useCallback(() => {
    guardExportDeparture(() => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      useServiceWorkerUpdateStore.getState().setReloading(true);
      actionsRef.current?.showToast(
        SERVICE_WORKER_RELOAD_SAVING_TOAST_MESSAGE,
        'info',
        undefined,
        undefined,
        {
          ...conditionNotificationPolicy(null, SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY),
          replaceKey: SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
        },
      );
      void (async () => {
        try {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const result = await Promise.race([
            flushRecoveryCheckpoint(),
            new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), SERVICE_WORKER_RELOAD_CHECKPOINT_TIMEOUT_MS); }),
          ]).finally(() => clearTimeout(timer));
          if (!mountedRef.current) return;
          const hasDirtyWork = useEditorStore.getState().dirty
            || useDocumentTabsStore.getState().tabs.some((tab) => tab.session?.dirty);
          const timedOut = result === null && hasDirtyWork;
          const checkpointFailed = timedOut || (result !== null && !result.ok && (result.failed.length > 0 || hasDirtyWork));
          const activeAskRun = hasLiveGroupEngineRun() || useEditorStore.getState().automationDocumentIsolationActive;
          const activeBatchJob = hasActiveAutomationJobInTab();
          if (!checkpointFailed && !activeAskRun && !activeBatchJob) {
            reloadForServiceWorkerUpdate();
            return;
          }
          confirmedRef.current = false;
          setConfirmBody(serviceWorkerReloadWarningBody(result?.failed ?? [], checkpointFailed, activeAskRun, activeBatchJob, timedOut));
        } finally {
          reloadingRef.current = false;
          useServiceWorkerUpdateStore.getState().setReloading(false);
        }
      })();
    }, () => {
      if (mountedRef.current && useServiceWorkerUpdateStore.getState().updateReady) {
        showUpdateToast();
      }
    });
  }, [showUpdateToast]);

  requestReloadRef.current = requestReload;

  useEffect(() => registerServiceWorkerUpdateReload(requestReload), [requestReload]);

  useEffect(() => {
    if (!updateReady || noticeDismissed || raised.current || !actions) return;
    raised.current = true;
    // A toast's own dismissal must not bring it back when a second worker waits.
    dismissUpdateNotice();
    showUpdateToast();
  }, [actions, dismissUpdateNotice, noticeDismissed, showUpdateToast, updateReady]);

  if (confirmBody === null) return null;

  return (
    <ConfirmDialog
      body={confirmBody}
      cancelLabel="Stay"
      confirmLabel="Reload Anyway"
      onConfirm={() => {
        confirmedRef.current = true;
        setConfirmBody(null);
        reloadForServiceWorkerUpdate();
      }}
      onOpenChange={(open) => {
        if (!open) {
          setConfirmBody(null);
          if (!confirmedRef.current && useServiceWorkerUpdateStore.getState().updateReady) {
            showUpdateToast();
          }
        }
      }}
      open
      overlayClassName="z-safety-confirm"
      surfaceClassName="z-safety-confirm"
      title="Reload to Update?"
      tone="danger"
    />
  );
}

/**
 * IMP30 Lane A — the agent column's own breakpoint. It is wider than the
 * dock's because the column has a 380 px floor: below ~900 px there is not
 * enough canvas left to be a stage, so the workspace becomes a sheet.
 *
 * R72 (2026-09-07) — and the same question asked vertically. A 1440 × 500
 * desktop is wide enough for the column and too short for what the column has
 * to hold: measured, the header band gave back 35 px of its own controls there
 * rather than push the one decision or the composer off screen. At or below
 * `AGENT_WORKSPACE_SHORT_MAX_HEIGHT` the sheet's full layout height is what
 * satisfies CP1 §3, so the presentation rule reads both axes. `resize` already
 * fires for a height change, so the listener below is unchanged.
 */
// ── 7. Responsive Workspace Controls ──────────────────────────────────────────

function useAgentSheetViewport(): boolean {
  const [sheet, setSheet] = useState(
    () =>
      typeof window !== 'undefined'
      && agentWorkspaceUsesSheet(window.innerWidth, window.innerHeight),
  );

  useEffect(() => {
    const update = () => setSheet(agentWorkspaceUsesSheet(window.innerWidth, window.innerHeight));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return sheet;
}

/**
 * The agent column's resize handle. Deliberately a separate control from the
 * dock's: the two columns have different ranges (380–640 against 240–420) and
 * different persisted widths, so sharing one handle would make one surface's
 * clamp silently rewrite the other's stored preference.
 */
function AgentWorkspaceResizeHandle({
  defaultWidth = AGENT_WORKSPACE_DEFAULT_WIDTH,
  maxWidth = AGENT_WORKSPACE_MAX_WIDTH,
  minWidth = AGENT_WORKSPACE_MIN_WIDTH,
  onWidthChange,
  width,
}: {
  defaultWidth?: number;
  maxWidth?: number;
  minWidth?: number;
  onWidthChange: (width: number) => void;
  width: number;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startWidth: number;
    startX: number;
  } | null>(null);
  const widthLabel = width.toString() + ' px';

  const updateWidth = (next: number) => {
    // Each store clamps again to its own range; this keeps a drag inside the seat it is in.
    onWidthChange(Number.isFinite(next) ? Math.min(maxWidth, Math.max(minWidth, Math.round(next))) : defaultWidth);
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startWidth: width,
      startX: event.clientX,
    };
    event.preventDefault();
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    updateWidth(drag.startWidth + drag.startX - event.clientX);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    dragRef.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey
      ? AGENT_WORKSPACE_KEYBOARD_LARGE_STEP
      : AGENT_WORKSPACE_KEYBOARD_STEP;

    if (event.key === 'ArrowLeft') {
      updateWidth(width + step);
      event.preventDefault();
    }

    if (event.key === 'ArrowRight') {
      updateWidth(width - step);
      event.preventDefault();
    }

    if (event.key === 'Home') {
      updateWidth(minWidth);
      event.preventDefault();
    }

    if (event.key === 'End') {
      updateWidth(maxWidth);
      event.preventDefault();
    }
  };

  return (
    <Tooltip
      content="Drag to resize the Agent workspace. Double-click to reset. Arrow keys adjust width."
      side="left"
    >
      <div
        aria-label={'Resize the Agent workspace, ' + widthLabel + ' wide'}
        aria-orientation="vertical"
        aria-valuemax={maxWidth}
        aria-valuemin={minWidth}
        aria-valuenow={width}
        className="group focus-ring relative grid cursor-col-resize place-items-center graphite-dock-divider border-x border-strong bg-panel-raised transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
        data-agent-workspace-resize-handle="true"
        // This control owns Arrow/Home/End. `preventDefault` stops the browser
        // default but not the editor's window-level keymap listener, so without
        // the automation boundary an ArrowLeft that widens the column would
        // also nudge the active layer. (The dock's own handle just above has
        // the same gap; it predates this lane.)
        data-automation-workspace-host="true"
        onDoubleClick={() => updateWidth(defaultWidth)}
        onKeyDown={handleKeyDown}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        role="separator"
        tabIndex={0}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none h-8 w-0.5 rounded-full bg-border transition-colors duration-150 ease-pro group-hover:bg-accent group-focus:bg-accent"
        />
      </div>
    </Tooltip>
  );
}

/**
 * MAGIC2 W — the widest column Ask may take beside the dock at this window
 * width, or `null` when the row does not hold both (then Ask replaces the dock,
 * as before). Re-renders only when that answer changes, not on every resize.
 */
function useAgentSharedRowMaxWidth(toolbarWidth: number, dockWidth: number): number | null {
  const measure = useCallback(
    () => typeof window === 'undefined'
      ? null
      : agentWorkspaceSharedRowMaxWidth({ viewportWidth: window.innerWidth, toolbarWidth, dockWidth }),
    [dockWidth, toolbarWidth],
  );
  const [max, setMax] = useState(measure);

  useLayoutEffect(() => {
    const update = () => setMax(measure());
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [measure]);

  return max;
}

function useNarrowPanelDockWorkspace(): boolean {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== 'undefined' &&
      isNarrowPanelDockWorkspace(window.innerWidth),
  );

  useEffect(() => {
    const update = () =>
      setNarrow(isNarrowPanelDockWorkspace(window.innerWidth));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return narrow;
}

function NarrowPanelDockSheet({
  consumeAutomationShow,
  context,
  onClose,
  open,
  triggerRef,
}: {
  consumeAutomationShow: (surface: AutomationShowSurface) => boolean;
  context: 'automation' | 'inspector';
  onClose: () => void;
  open: boolean;
  triggerRef: RefObject<HTMLButtonElement>;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(open);
  const title = context === 'automation' ? 'Automation' : 'Adjust';
  const detail =
    context === 'automation'
      ? 'Local workflows, recipes, and handoffs'
      : 'Canvas-first drawer \u00b7 changes stay live';

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    if (open) content.removeAttribute('inert');
    else content.setAttribute('inert', '');
  }, [open]);

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        const frame = window.requestAnimationFrame(() =>
          triggerRef.current?.focus(),
        );
        wasOpenRef.current = false;
        return () => window.cancelAnimationFrame(frame);
      }
      return;
    }

    wasOpenRef.current = true;
    let frame = 0;
    let attempt = 0;
    const focusInitialTarget = () => {
      const content = contentRef.current;
      // The drawer hosts no surface with its own designated first target —
      // Agent Run has its own workspace — so it focuses its own container and
      // lets Tab do the rest.
      const target = content;
      const active = document.activeElement;
      if (
        target &&
        // `attempt === 0` used to focus unconditionally, which meant the first
        // frame took focus back from wherever it had legitimately moved. A
        // person who Tabs inside that one frame — or a focus trap that has
        // already placed focus correctly — was yanked to the sheet container.
        // The remaining disjuncts already cover every state this loop exists to
        // recover from (trigger, body, container, intended target), so the
        // first attempt only needs the same "focus has not gone somewhere
        // deliberate" precondition as the rest.
        ((attempt === 0 && !content?.contains(active)) ||
          active === target ||
          active === content ||
          active === triggerRef.current ||
          active === document.body)
      ) {
        target.focus({ preventScroll: true });
      }
      attempt += 1;
      if (attempt < 12)
        frame = window.requestAnimationFrame(focusInitialTarget);
    };
    frame = window.requestAnimationFrame(focusInitialTarget);
    return () => window.cancelAnimationFrame(frame);
  }, [open, triggerRef]);

  useEffect(() => {
    if (!open) return;
    const containFocus = (event: globalThis.FocusEvent) => {
      const content = contentRef.current;
      const target = event.target;
      if (
        !content ||
        !(target instanceof Element) ||
        isNarrowPanelOwnedFocus(content, target)
      ) {
        return;
      }
      // Marked Select's closing portal retains focus until its own restore.
      // Other outside focus still returns to the drawer.
      content.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', containFocus);
    return () => document.removeEventListener('focusin', containFocus);
  }, [open]);

  const focusableElements = (): HTMLElement[] => {
    const content = contentRef.current;
    if (!content) return [];
    const contentHasLayout = content.getClientRects().length > 0;
    return Array.from(
      content.querySelectorAll<HTMLElement>(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (element) =>
        !element.closest('[inert], [aria-hidden="true"]') &&
        (!contentHasLayout || element.getClientRects().length > 0),
    );
  };

  const containTabFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open || event.key !== 'Tab') return;
    const content = contentRef.current;
    if (!(event.target instanceof Node) || !content?.contains(event.target)) {
      // React events from portaled nested dialogs bubble through their React
      // parent even though the dialog is outside this DOM subtree. Let the
      // nested Radix focus scope own its keyboard traversal.
      return;
    }
    const focusable = focusableElements();
    if (focusable.length === 0) {
      event.preventDefault();
      contentRef.current?.focus({ preventScroll: true });
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === contentRef.current)) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  return (
    <>
      <div
        aria-hidden={!open}
        className={
          'fixed inset-0 z-cover bg-scrim backdrop-blur-[2px] ' +
          (open ? 'animate-fade-in' : 'pointer-events-none invisible')
        }
        data-narrow-panel-sheet-overlay={open ? 'open' : 'closed'}
      />
      <div
        aria-describedby="narrow-panel-dock-detail"
        aria-hidden={!open}
        aria-labelledby="narrow-panel-dock-title"
        aria-modal={open ? 'true' : undefined}
        className={
          'fixed inset-y-0 right-0 z-dialog flex w-[min(340px,calc(100vw-var(--toolbar-w)))] flex-col border-l border-strong bg-panel shadow-dialog outline-none ' +
          (open ? 'animate-slide-up-fade' : 'pointer-events-none invisible')
        }
        data-narrow-panel-sheet={open ? 'open' : 'closed'}
        onKeyDown={(event) => {
          if (
            open &&
            event.key === 'Escape' &&
            event.target instanceof Node &&
            contentRef.current?.contains(event.target)
          ) {
            onClose();
          }
          containTabFocus(event);
        }}
        ref={contentRef}
        role={open ? 'dialog' : undefined}
        tabIndex={-1}
      >
        <header className="flex min-h-11 shrink-0 items-center gap-2 border-b border-strong bg-app px-3">
          <PanelsLeftRight aria-hidden="true" className="h-4 w-4 text-accent" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[12px] font-semibold text-primary">
              <span id="narrow-panel-dock-title">{title}</span>
            </h2>
            <p
              className="truncate text-[11px] text-muted"
              id="narrow-panel-dock-detail"
            >
              {detail}
            </p>
          </div>
          <Tooltip content={`Close ${title} drawer`} side="left">
            <IconButton
              label={`Close ${title} drawer`}
              onClick={onClose}
              size="lg"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </IconButton>
          </Tooltip>
        </header>
        <div className="flex min-h-0 flex-1">
          <Suspense fallback={null}>
            <PanelDock consumeAutomationShow={consumeAutomationShow} automationShowSurface="narrow" />
          </Suspense>
        </div>
      </div>
    </>
  );
}

// ── 8. Dock Resize and Restore Controls ───────────────────────────────────────

/**
 * D5-2 — the stage's floating buttons sit BELOW the document tab strip, never
 * on it. `<main>` is their positioned ancestor and the `h-8` strip is its first
 * row, so the `top-3` these wrappers used to carry put a `min-h-11` trigger's
 * lower half over the strip at `z-page`: a press at the New-tab button's own
 * centre landed on the floating button instead, and at 375 and 480 the whole
 * right end of the tab row — the overflow chevron included — was unreachable.
 * 44 px clears the 32 px strip outright. Nothing else occupies that band: the
 * zoom readout is centred at `top-12` and the selection bar is left-anchored at
 * `top-14`, and all three surfaces are suppressed together in Zen and the Hub.
 */
const STAGE_FLOATING_BUTTON_CLASS = 'absolute right-2 top-11 z-page';

function NarrowPanelDockOpenButton({
  buttonRef,
  onClick,
  open,
}: {
  buttonRef: RefObject<HTMLButtonElement>;
  onClick: () => void;
  open: boolean;
}) {
  return (
    <div
      className={
        open
          ? `pointer-events-none invisible ${STAGE_FLOATING_BUTTON_CLASS}`
          : STAGE_FLOATING_BUTTON_CLASS
      }
    >
      <Tooltip content="Open the Adjust panel as a temporary drawer" side="left">
        <button
          aria-label="Open Adjust drawer"
          className="btn btn-quiet focus-ring mo-press inline-flex min-h-11 items-center gap-1.5 rounded border border-transparent bg-button-fill px-2.5 text-[11px] font-medium text-primary shadow-xl shadow-black/25 backdrop-blur-sm transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          data-narrow-panel-sheet-trigger="true"
          onClick={onClick}
          ref={buttonRef}
          type="button"
        >
          <PanelsLeftRight
            aria-hidden="true"
            className="h-3.5 w-3.5 text-accent"
          />
          Adjust
        </button>
      </Tooltip>
    </div>
  );
}

function PanelDockResizeHandle({
  onWidthChange,
  panelWidth,
}: {
  onWidthChange: (width: number) => void;
  panelWidth: number;
}) {
  const dragRef = useRef<{
    pointerId: number;
    startWidth: number;
    startX: number;
  } | null>(null);
  const widthLabel = panelWidth.toString() + ' px';

  const updateWidth = (width: number) => {
    onWidthChange(clampPanelDockWidth(width));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startWidth: panelWidth,
      startX: event.clientX,
    };
    event.preventDefault();
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    updateWidth(drag.startWidth + drag.startX - event.clientX);
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    dragRef.current = null;
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey
      ? PANEL_DOCK_KEYBOARD_LARGE_STEP
      : PANEL_DOCK_KEYBOARD_STEP;

    if (event.key === 'ArrowLeft') {
      updateWidth(panelWidth + step);
      event.preventDefault();
    }

    if (event.key === 'ArrowRight') {
      updateWidth(panelWidth - step);
      event.preventDefault();
    }

    if (event.key === 'Home') {
      updateWidth(PANEL_DOCK_MIN_WIDTH);
      event.preventDefault();
    }

    if (event.key === 'End') {
      updateWidth(PANEL_DOCK_MAX_WIDTH);
      event.preventDefault();
    }
  };

  return (
    <Tooltip
      content="Drag to resize panels. Double-click to reset. Arrow keys adjust width."
      side="left"
    >
      <div
        aria-label={'Resize panel dock, ' + widthLabel + ' wide'}
        aria-orientation="vertical"
        aria-valuemax={PANEL_DOCK_MAX_WIDTH}
        aria-valuemin={PANEL_DOCK_MIN_WIDTH}
        aria-valuenow={panelWidth}
        className="group focus-ring relative grid cursor-col-resize place-items-center graphite-dock-divider border-x border-strong bg-panel-raised transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
        // This handle owns ArrowLeft/ArrowRight/Home/End and calls
        // `preventDefault`, which the canvas's window-level keydown honours
        // (the `event.defaultPrevented` guards in `useCanvasInteraction`'s
        // global-key hook). ArrowUp/ArrowDown are NOT handled here, so without
        // the boundary attribute below they reach the Move-tool nudge: focusing
        // this separator and pressing ArrowUp moves the active layer by a pixel.
        // The attribute is the general fix — it covers every key this control
        // does not handle, and keeps covering them if the key list here ever
        // changes.
        data-automation-workspace-host="true"
        onDoubleClick={() => updateWidth(PANEL_DOCK_DEFAULT_WIDTH)}
        onKeyDown={handleKeyDown}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        role="separator"
        tabIndex={0}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none h-8 w-0.5 rounded-full bg-border transition-colors duration-150 ease-pro group-hover:bg-accent group-focus:bg-accent"
        />
      </div>
    </Tooltip>
  );
}

function PanelDockRestoreButton({ onClick }: { onClick: () => void }) {
  const experienceMode = useEditorStore((state) => state.experienceMode);

  return (
    <div className={STAGE_FLOATING_BUTTON_CLASS}>
      <Tooltip content={panelDockRestoreTooltip(experienceMode)} side="left">
        <IconButton
          className="border-border bg-panel shadow-xl shadow-black/20 backdrop-blur-sm"
          label={panelDockRestoreLabel()}
          onClick={onClick}
          size="sm"
        >
          <PanelsLeftRight aria-hidden="true" className="h-3.5 w-3.5" />
        </IconButton>
      </Tooltip>
    </div>
  );
}

// Zen keeps a pointer path out in the same chrome as its shortcut hint.
// ── 9. Zen Mode Chrome ─────────────────────────────────────────────────────────

function ZenModeChrome({ onExit }: { onExit: () => void }) {
  const [showHint, setShowHint] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowHint(false), 2600);

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      <EditorNotice>
        <span className="sr-only" role="status">
          {showHint ? 'Zen mode. Press F or Esc to exit.' : ''}
        </span>
      </EditorNotice>
      {/* In the window's own corner: the notice seat is a centred column, so a button in it lands on the photo. */}
      <div className="absolute right-3 top-3 z-page">
        <Tooltip content="Exit Zen Mode (F or Esc)" letterKeys side="left">
          <IconButton
            className="border-border bg-panel opacity-50 shadow-lg shadow-black/20 backdrop-blur-sm transition-opacity duration-150 ease-pro hover:opacity-100 focus-visible:opacity-100"
            label="Exit Zen Mode"
            onClick={onExit}
            size="sm"
          >
            <Minimize2 aria-hidden="true" className="h-3.5 w-3.5" />
          </IconButton>
        </Tooltip>
      </div>
    </>
  );
}
