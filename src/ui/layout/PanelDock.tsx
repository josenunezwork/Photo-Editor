import { WaitRows } from '@/ui/primitives/Waiting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { PhotoOnItsWay } from './PhotoOnItsWay';
import { revealEffectEditor, revealProPanelDockTarget } from './proPanelDockReveal';
import { FullResolutionEditControls } from './FullResolutionEditControls';
import * as ScrollArea from '@radix-ui/react-scroll-area';
import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';
import * as Tabs from '@radix-ui/react-tabs';
import { clsx } from 'clsx';
import { PanelRightClose } from 'lucide-react';
import {
  Suspense,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type CSSProperties,
  type Ref,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { activeLayerOf } from '@/model/Layer';
import { documentRedoEndedSnapshot, subscribeCanvasDraftUndo, visibleDocumentRedoStack } from '@/lib/shell/canvasDraftUndo';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { countNoun } from '@/lib/shell/copyFormat';
import { historyMemoryUsageMeta } from '@/lib/history/historySummary';
import { navigatorViewSummary } from '@/lib/shell/navigator';
import {
  BUILT_IN_AUTOMATION_RECIPES,
  CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
  loadCustomAutomationRecipes,
} from '@/lib/automation/recipe/recipes';
import {
  AUTOMATION_PANEL_COMMAND_EVENT,
  DEFAULT_PANEL_DOCK_LAYOUT,
  DEFAULT_PANEL_ORDER,
  DOCK_PANELS,
  ESSENTIAL_PANEL_DOCK_PANEL_IDS,
  type EssentialPanelDockPanelId,
  essentialPanelDockPanelLabel,
  hasSavedProPanelDockSplit,
  isAutomationPanelCommandEventDetail,
  isDefaultPanelOrder,
  isEssentialPanelDockPanelId,
  loadAutomationPanelCollapsed,
  movedPanelOrder,
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  PANEL_DOCK_PANEL_IDS,
  type PanelColumnId,
  panelColumnLabel,
  type PanelDockBadgeInput,
  type PanelDockBadgeMeta,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
  visiblePanelDockPanelIds,
} from '@/lib/shell/panelDock';
import { panelColumnGroups } from '@/lib/shell/panelColumnPlan';
import {
  clampProPanelDockSplitPercent,
  clearProPanelDockSplitPercent,
  loadProPanelDockSplitPercent,
  panelDockBadgeMeta,
  persistAutomationPanelCollapsed,
  persistProPanelDockSplitPercent,
  PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP,
  PRO_PANEL_DOCK_KEYBOARD_STEP,
  PRO_PANEL_DOCK_MIN_SPLIT_PERCENT,
} from '@/lib/shell/panelDockView';
import { ColorPanel as ColorPanelBody } from '@/ui/panels/ColorPanel';
import { HistoryPanel as HistoryPanelBody } from '@/ui/panels/HistoryPanel';
import { LayersPanel as LayersPanelBody } from '@/ui/panels/LayersPanel';
import { AdjustPanel as AdjustPanelBody } from '@/ui/panels/AdjustPanel';
import { channelBadgeDetail, channelBadgeLabel } from '@/lib/shell/channelsMeta';
import { useStartingPointPicture } from '@/ui/panels/useStartingPointPicture';
import { Panel as PanelFrame, Tooltip, type DropdownItem } from '@/ui/primitives';
import { BUTTON_ICON, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import type { PanelProps } from '@/ui/primitives/Panel';
import { DockFoldMotion } from '@/ui/primitives/layoutMotion';
import { useGlidingMark } from '@/ui/primitives/useGlidingMark';
import { DockPanelBoundary } from './DockPanelBoundary';
import { PANEL_DOCK_COPY } from './panelDockCopy';
import { PANEL_ICONS, PanelStrip } from './PanelStrip';
import { usePanelColumn } from './usePanelColumn';
import { usePanelDrag } from './usePanelDrag';

// The dock re-renders for its own badges and labels (layer, history and colour
// counts, the active panel), and every mounted panel used to re-render with it:
// ~2,000 renders for a colour pick. Each panel reads its own store slices, so
// it is memoised here and re-renders only for what it shows.
const ColorPanel = memo(ColorPanelBody);
const HistoryPanel = memo(HistoryPanelBody);
const LayersPanel = memo(LayersPanelBody);
const AdjustPanel = memo(AdjustPanelBody);

// The AutomationPanel statically pulls in the whole `src/lib/automation/` stack
// (~483 KB of source, including the OpenAI-driven recipe runner). Loading it lazily
// keeps that code out of the eager main chunk: Rollup emits it as its own dynamic
// chunk that is fetched only when the (default-collapsed) Automation panel is first
// expanded. Mirrors the HostedAccessGate lazy() pattern used for @supabase.
const AutomationPanel = retryableSurface(async () => ({ default: (await import('@/ui/panels/AutomationPanel')).AutomationPanel }),
  'Automation', 'inline');

// Few people open these: the worker stores them in the background (`menu-rare-scopes`, `menu-rare-navigator`), not at install.
const ScopesPanel = retryableSurface(async () => ({ default: (await import('@/ui/panels/ScopesPanel')).ScopesPanel }), 'Scopes', 'inline');
const ChannelsPanel = memo(retryableSurface(async () => ({ default: (await import('@/ui/panels/ChannelsPanel')).ChannelsPanel }), 'Channels', 'inline'));
const NavigatorPanel = memo(retryableSurface(async () => ({ default: (await import('@/ui/panels/NavigatorPanel')).NavigatorPanel }), 'Navigator', 'inline'));

// The Pro-only ProjectPanel pulls in the IMP6 library layer (libraryStore +
// IndexedDB helpers). It is loaded lazily behind a fixed-size placeholder for the
// same reason the AutomationPanel is: keep the library code out of the eager main
// chunk and avoid a layout shift that could disturb the Playwright canary suite.
const ProjectPanel = retryableSurface(async () => ({ default: (await import('@/ui/panels/ProjectPanel')).ProjectPanel }),
  'Project', 'inline');

const ADJUST_BODY = '[data-dock-panel="properties"] > [data-pro-dock-scroll]';

function canFocusPanelDockTarget<T extends Element>(target: T | null | undefined): target is T {
  return Boolean(
    target
    && target.isConnected
    && !target.closest('[aria-hidden="true"], [hidden], [inert]'),
  );
}

/** What holds a value of its own. The color channels of Levels and Curves only choose what the settings edit, as most menus do. */
const EFFECT_SETTINGS = '[role="slider"], [role="radio"][aria-checked="true"]:not([data-tone-channels] *), [role="switch"], [role="checkbox"], [data-curve-point-id]';

/**
 * The adjustment's first setting; on a plot (Curves) that is its first point. One with none in sight (Invert, Desaturate,
 * 3D LUT) gives its first menu or button instead: focus on the whole section would put a heavy frame round it.
 */
function firstEffectControl(editor: HTMLElement): HTMLElement | SVGElement | null {
  const first = (controls: string) => Array.from(editor.querySelectorAll<HTMLElement | SVGElement>(controls))
    .find(control => canFocusPanelDockTarget(control) && !control.hasAttribute('disabled'));
  return first(EFFECT_SETTINGS) ?? first('button') ?? null;
}

/** Every docked panel fails inside its own seat with a Try Again (see DockPanelBoundary). */
function Panel({ children, ...props }: PanelProps) {
  return <PanelFrame {...props}><DockPanelBoundary name={props.title}>{children}</DockPanelBoundary></PanelFrame>;
}

// The selector runs on every store change; this walks the History stacks only when
// History or the thumbnail cache (identity or version) changed.
const historyMemoryLabels = new WeakMap<object, { cache: object; version: number; label: string }>();
function historyMemoryPercentLabelOf(state: ReturnType<typeof useEditorStore.getState>): string {
  const memo = historyMemoryLabels.get(state.history);
  if (memo && memo.cache === state.historyThumbnailCache && memo.version === state.historyThumbnailVersion) return memo.label;
  const label = historyMemoryUsageMeta(state.history, state.historyThumbnailCache.memoryBytes).percentLabel;
  historyMemoryLabels.set(state.history, { cache: state.historyThumbnailCache, version: state.historyThumbnailVersion, label });
  return label;
}

export function PanelDock({
  consumeAutomationShow,
  automationShowSurface,
}: {
  consumeAutomationShow?: (surface: 'wide' | 'narrow') => boolean;
  automationShowSurface?: 'wide' | 'narrow';
}) {
  useStartingPointPicture();
  const experienceMode = useEditorStore((state) => state.experienceMode);
  // The dock renders badges out of a handful of scalars, so it subscribes to those
  // scalars and nothing else. Subscribing to whole `document` / `history` / `viewport` /
  // `canvasSize` objects re-rendered the dock on every stroke and every pan tick, and a
  // dock render is a render of all eight panel bodies. Each selector below MUST return a
  // primitive: a fresh object or array fails Zustand's Object.is on every store publish
  // and makes the waste worse than the whole-object subscription it replaced.
  const hasDocument = useEditorStore((state) => state.document !== null);
  const activeLayerId = useEditorStore((state) => state.activeLayerId);
  const selectedEffectId = useEditorStore((state) => state.selectedEffectId);
  const layerCount = useEditorStore((state) => state.document?.layers.length ?? 0);
  const visibleLayerCount = useEditorStore((state) =>
    state.document
      ? state.document.layers.reduce(
          (count, layer) => (layer.visible ? count + 1 : count),
          0,
        )
      : 0,
  );
  const activeLayerKind = useEditorStore(
    (state): PanelDockBadgeInput['activeLayerKind'] => {
      const activeLayer = activeLayerOf(state.document);
      return activeLayer?.text ? 'text' : (activeLayer?.type ?? null);
    },
  );
  const activeLayerName = useEditorStore(
    (state) => activeLayerOf(state.document)?.name ?? null,
  );
  const activeLayerEffectCount = useEditorStore(
    (state) => activeLayerOf(state.document)?.effects.length ?? 0,
  );
  const activeLayerStyleCount = useEditorStore(
    (state) => activeLayerOf(state.document)?.styles.length ?? 0,
  );
  const historyUndoCount = useEditorStore(
    (state) => state.history.undoStack.length,
  );
  const historyRedoStack = useEditorStore((state) => state.history.redoStack);
  const endedRedoVersion = useSyncExternalStore(subscribeCanvasDraftUndo, documentRedoEndedSnapshot);
  const historyRedoCount = endedRedoVersion >= 0 ? visibleDocumentRedoStack(historyRedoStack).length : 0;
  const historyMemoryPercentLabel = useEditorStore(historyMemoryPercentLabelOf);
  // The thumbnail cache is mutated in place, so its own identity never changes; the
  // version counter is what publishes a redraw. Kept as a bare subscription.
  useEditorStore((state) => state.historyThumbnailVersion);
  const savedColorCount = useEditorStore((state) => state.savedColors.length);
  const recentColorCount = useEditorStore((state) => state.recentColors.length);
  const activeEssentialPanel = useEditorStore(
    (state) => state.activeEssentialPanel,
  );
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const focusPanel = useEditorStore((state) => state.focusPanel);
  const setAllPanelsCollapsed = useEditorStore((state) => state.setAllPanelsCollapsed);
  const panelDockFocusRequest = useEditorStore((state) => state.panelDockFocusRequest);
  const togglePanel = useEditorStore((state) => state.togglePanel);
  const panelOrder = useEditorStore((state) => state.panelOrder);
  const hiddenPanels = useEditorStore((state) => state.hiddenPanels);
  const movePanel = useEditorStore((state) => state.movePanel);
  const hidePanel = useEditorStore((state) => state.hidePanel);
  const showPanel = useEditorStore((state) => state.showPanel);
  const resetPanels = useEditorStore((state) => state.resetPanels);
  const projectCount = useLibraryStore((state) => state.projects.length);
  const [automationCollapsed, setAutomationCollapsed] = useState(
    loadAutomationPanelCollapsed,
  );
  const [automationRecipeCount, setAutomationRecipeCount] = useState(
    () =>
      BUILT_IN_AUTOMATION_RECIPES.length + loadCustomAutomationRecipes().length,
  );
  const [proSplitPercent, setProSplitPercent] = useState(
    loadProPanelDockSplitPercent,
  );
  const [customProSplit, setCustomProSplit] = useState(hasSavedProPanelDockSplit);
  const [splitDragging, setSplitDragging] = useState(false);
  const [splitResets, setSplitResets] = useState(0);
  const proDockRef = useRef<HTMLElement | null>(null);
  const columnRef = useRef<HTMLDivElement | null>(null);
  const plateRef = useRef<HTMLDivElement | null>(null);
  const isPro = experienceMode !== 'essentials';
  const isOpen = (id: PanelColumnId) => id === 'automation' ? !automationCollapsed : !collapsedPanels[id];
  const groups = panelColumnGroups(panelOrder);
  const upper = groups.upper.filter(isOpen);
  const lower = groups.lower.filter(isOpen);
  const openIds = [...upper, ...lower];
  // The one panel just opened, or gone to, is the one the column makes room for. Kept while rendering, so no layout is
  // ever planned with the panel opened before it, which would fold the new one to make room for the old.
  const openKey = isPro ? DEFAULT_PANEL_ORDER.filter(isOpen).join() : null;
  const [opened, setOpened] = useState<{ key: string | null; focus: PanelColumnId | null; request: number }>({ key: openKey, focus: null, request: 0 });
  let roomFocus = opened.focus;
  const request = panelDockFocusRequest;
  if (opened.key !== openKey || (request && !request.target && request.generation !== opened.request)) {
    const before = opened.key?.split(',') ?? null;
    const arrived = before && openKey !== null ? openIds.filter((id) => !before.includes(id)) : [];
    if (arrived.length > 0) roomFocus = arrived.length === 1 ? arrived[0]! : null;
    else if (roomFocus && !openIds.includes(roomFocus)) roomFocus = null;
    if (request && !request.target && openIds.includes(request.panel)) roomFocus = request.panel;
    setOpened({ key: openKey, focus: roomFocus, request: request?.generation ?? opened.request });
  }
  const arrangement = `${experienceMode}:${upper.join()}|${lower.join()}:${String(splitResets)}`;
  const { plan, heights, setAside, bringBack, percent: shownSplit, room } = usePanelColumn(columnRef, {
    arrangement, upper, lower, layerCount, hasDocument, focus: roomFocus,
    split: customProSplit ? proSplitPercent : null,
    // An unsaved divider gives the selected adjustment's main controls their height.
    adjustmentSelected: !customProSplit && !collapsedPanels.properties && activeLayerKind !== 'text' && activeLayerEffectCount > 0,
  });
  const isShown = (id: PanelColumnId) => isOpen(id) && !(setAside && (id === 'history' || id === 'color'));
  const shownUpper = upper.filter(isShown);
  const shownLower = lower.filter(isShown);
  const shownIds = [...shownUpper, ...shownLower];
  // Neither the column nor Adjust scrolls sideways: a focus scroll after an overflowing field cut every label's start.
  useEffect(() => {
    const dock = proDockRef.current;
    if (!dock) return;
    const unscroll = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.scrollLeft !== 0
        && target.matches('[data-dock-column], [data-pro-dock-scroll="inspector"]')) target.scrollLeft = 0;
    };
    dock.addEventListener('scroll', unscroll, true);
    return () => dock.removeEventListener('scroll', unscroll, true);
  }, [experienceMode]);
  useLayoutEffect(() => {
    if (customProSplit) return;
    const viewport = columnRef.current?.querySelector<HTMLElement>(ADJUST_BODY);
    // A different layer starts at its first section rather than inheriting the previous layer's scroll.
    if (viewport) viewport.scrollTop = 0;
  }, [activeLayerId, customProSplit, experienceMode]);
  const adjustPlanned = plan?.heights.properties;
  useLayoutEffect(() => {
    if (customProSplit || collapsedPanels.properties) return;
    const viewport = columnRef.current?.querySelector<HTMLElement>(ADJUST_BODY);
    const editor = viewport?.querySelector<HTMLElement>('[data-inspector-primary="effects"] [data-effect-editor]');
    if (viewport && editor) revealEffectEditor(viewport, editor);
  }, [customProSplit, experienceMode, collapsedPanels.properties, activeLayerId, selectedEffectId, activeLayerEffectCount, adjustPlanned]);
  // An adjustment that goes away (Undo, Delete) leaves the panel scrolled to where its controls were, partway down
  // whatever is left. Show what the person is on: the focused control, else the open adjustment, else the top.
  const effectCountRef = useRef({ layerId: activeLayerId, count: activeLayerEffectCount });
  useLayoutEffect(() => {
    const previous = effectCountRef.current;
    effectCountRef.current = { layerId: activeLayerId, count: activeLayerEffectCount };
    if (previous.layerId !== activeLayerId || activeLayerEffectCount >= previous.count) return;
    const viewport = document.querySelector<HTMLElement>(experienceMode === 'essentials'
      ? '#editor-panel-dock [data-essential-panel-scroll="properties"]' : '#editor-panel-dock ' + ADJUST_BODY);
    if (!viewport) return;
    const focused = document.activeElement;
    const editor = viewport.querySelector<HTMLElement>('[data-effect-editor]');
    if (focused instanceof HTMLElement && focused !== viewport && viewport.contains(focused)) revealProPanelDockTarget(viewport, focused, 0);
    else if (editor) revealEffectEditor(viewport, editor);
    else viewport.scrollTop = 0;
  }, [activeLayerId, activeLayerEffectCount, experienceMode]);
  const panelHeaderRefs = useRef<Partial<Record<PanelColumnId, HTMLButtonElement | null>>>({});
  // What no longer fits beside the panel just opened folds, for good: it is one click away in the strip.
  const mustFold = plan?.fold.join() ?? '';
  useLayoutEffect(() => {
    if (!mustFold) return;
    const state = useEditorStore.getState();
    for (const id of mustFold.split(',') as PanelColumnId[]) {
      if (id === 'automation') { setAutomationCollapsed(true); persistAutomationPanelCollapsed(true); } else if (!state.collapsedPanels[id]) togglePanel(id);
    }
  }, [mustFold, togglePanel]);
  // Automation's own state lives outside the store, so opening it, from anywhere, is what ends its being hidden.
  const automationHidden = hiddenPanels.includes('automation');
  useEffect(() => {
    if (!automationCollapsed && automationHidden) showPanel('automation');
  }, [automationCollapsed, automationHidden, showPanel]);
  // A column too short for everything open scrolls; the panel just opened comes into view.
  const fits = plan?.fits !== false;
  useLayoutEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    if (fits) { column.scrollTop = 0; return; }
    const section = roomFocus && column.querySelector<HTMLElement>(`:scope > [data-dock-panel="${roomFocus}"]`);
    if (section && !useEditorStore.getState().panelDockFocusRequest?.target) revealProPanelDockTarget(column, section, 0);
  }, [fits, roomFocus, openKey]);
  // Moving a header in the page drops its focus, and folding takes the header away: the focus follows the panel.
  const focusNextRef = useRef<{ id: PanelColumnId; at: 'header' | 'glyph' } | null>(null);
  useLayoutEffect(() => {
    const next = focusNextRef.current;
    if (!next) return;
    const target = next.at === 'header' ? panelHeaderRefs.current[next.id]
      : proDockRef.current?.querySelector<HTMLElement>(`[data-dock-glyph="${next.id}"]`) ?? proDockRef.current?.querySelector<HTMLElement>('[data-dock-glyph]') ?? proDockRef.current;
    if (!target) return;
    focusNextRef.current = null;
    target.focus({ preventScroll: true });
  });
  const [moved, setMoved] = useState('');
  const placePanel = (id: PanelColumnId, beside: PanelColumnId, side: 'before' | 'after') => {
    const next = movedPanelOrder(panelOrder, id, beside, side);
    if (next === panelOrder) return;
    // Layers and Adjust changed places: a divider the person set goes with the panels it was set for.
    const swapped = next.indexOf('layers') < next.indexOf('properties') !== panelOrder.indexOf('layers') < panelOrder.indexOf('properties');
    if (swapped && customProSplit) updateProSplitPercent(100 - proSplitPercent);
    focusNextRef.current = { id, at: 'header' };
    movePanel(id, beside, side);
    const { upper: above, lower: below } = panelColumnGroups(next);
    const now = [...above, ...below].filter(isShown);
    setMoved(PANEL_DOCK_COPY.moved(panelColumnLabel(id), now.indexOf(id) + 1, now.length));
  };
  const { drag, onPointerDown: startPanelDrag, swallowsClick } = usePanelDrag(columnRef, plateRef, placePanel);
  const stepPanel = (id: PanelColumnId, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    // Without this the canvas nudges the layer.
    event.preventDefault();
    if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const up = event.key === 'ArrowUp';
    const beside = shownIds[shownIds.indexOf(id) + (up ? -1 : 1)];
    if (!beside) return;
    placePanel(id, beside, up ? 'before' : 'after');
  };
  const effectiveSplitPercent = Math.round(splitDragging ? proSplitPercent : shownSplit ?? proSplitPercent);
  const essentialPanelTabRefs = useRef<Partial<Record<EssentialPanelDockPanelId, HTMLButtonElement | null>>>({});
  const proSplitDragRef = useRef<{
    height: number;
    pointerId: number;
    startPercent: number;
    startY: number;
    /** Null until the pointer has really moved: a press, or the first half of a double-click, places nothing. */
    percent: number | null;
  } | null>(null);
  const hiddenLayerCount = hasDocument ? layerCount - visibleLayerCount : 0;
  const channelView = useEditorStore((state) => state.channelView);
  const channelTarget = useEditorStore((state) => state.channelTarget);
  const badgeInput: PanelDockBadgeInput = {
    activeLayerKind,
    activeLayerName,
    channelDetailLabel: channelBadgeDetail(channelView, channelTarget),
    channelSummaryLabel: channelBadgeLabel(channelView, channelTarget),
    effectCount: activeLayerEffectCount,
    hasDocument,
    hiddenLayerCount,
    historyMemoryPercentLabel,
    historyRedoCount,
    historyUndoCount,
    layerCount,
    navigatorCoverageLabel: null,
    recentColorCount,
    savedColorCount,
    styleCount: activeLayerStyleCount,
    visibleLayerCount,
  };
  const setAutomationPanelCollapsed = useCallback((collapsed: boolean) => {
    setAutomationCollapsed(collapsed);
    persistAutomationPanelCollapsed(collapsed);
  }, [setAutomationCollapsed]);
  const showOnlyPanel = (id: PanelColumnId) => {
    // Automation is not one of the store's panels, so `focusPanel` cannot reach it.
    if (id === 'automation') setAllPanelsCollapsed(true);
    else focusPanel(id);
    setAutomationPanelCollapsed(id !== 'automation');
  };
  const toggleAutomationPanel = useCallback(() =>
    setAutomationCollapsed((collapsed) => {
      const next = !collapsed;
      persistAutomationPanelCollapsed(next);
      return next;
    }), [setAutomationCollapsed]);
  const foldOrOpen = (id: PanelColumnId, event: MouseEvent<HTMLButtonElement>) => {
    if (event.altKey) showOnlyPanel(id);
    // Folded only while Adjust has the room: its glyph brings it back.
    else if (isOpen(id) && !isShown(id)) bringBack();
    else if (id === 'automation') toggleAutomationPanel();
    else togglePanel(id);
  };
  const foldFromHeader = (id: PanelColumnId, event: MouseEvent<HTMLButtonElement>) => {
    if (swallowsClick(event.detail)) return;
    if (!event.altKey) focusNextRef.current = { id, at: 'glyph' };
    foldOrOpen(id, event);
  };
  const isArranged = !isDefaultPanelOrder(panelOrder) || hiddenPanels.length > 0 || customProSplit || !automationCollapsed
    || PANEL_DOCK_PANEL_IDS.some((id) => collapsedPanels[id] !== DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels[id]);
  const panelMenu = (id: PanelColumnId): DropdownItem[] => [
    { label: PANEL_DOCK_COPY.hide, onSelect: () => {
      focusNextRef.current = { id, at: 'glyph' };
      if (id === 'automation') setAutomationPanelCollapsed(true);
      hidePanel(id);
    } },
    { label: isShown(id) ? PANEL_DOCK_COPY.foldOthers : PANEL_DOCK_COPY.openAlone, disabled: shownIds.length === 1 && isShown(id), onSelect: () => showOnlyPanel(id) },
    { label: '-' },
    { label: PANEL_DOCK_COPY.reset, disabled: !isArranged, onSelect: () => {
      focusNextRef.current = { id, at: 'glyph' };
      resetPanels();
    } },
  ];
  const updateProSplitPercent = (percent: number) => {
    const next = clampProPanelDockSplitPercent(percent);
    setProSplitPercent(next);
    setCustomProSplit(true);
    persistProPanelDockSplitPercent(next);
  };
  // Double-click means "reset": forget the saved divider rather than saving the default as one.
  const resetProSplitPercent = () => {
    clearProPanelDockSplitPercent();
    setProSplitPercent(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT);
    setCustomProSplit(false);
    setSplitResets(count => count + 1);
  };
  const handleProSplitPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const height = plan?.divided?.both ?? 0;

    if (height <= 0 || event.button !== 0) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    proSplitDragRef.current = {
      height,
      pointerId: event.pointerId,
      startPercent: shownSplit ?? proSplitPercent,
      startY: event.clientY,
      percent: null,
    };
    setSplitDragging(true);
    event.preventDefault();
  };
  const handleProSplitPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = proSplitDragRef.current;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    const moved = event.clientY - drag.startY;
    if (drag.percent === null && Math.abs(moved) < 2) return;
    // Not rounded while held: a whole percent is six or seven pixels, and the divider would step after the pointer.
    drag.percent = Math.min(PRO_PANEL_DOCK_MAX_SPLIT_PERCENT, Math.max(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT, drag.startPercent + (moved / drag.height) * 100));
    setProSplitPercent(drag.percent);
    setCustomProSplit(true);
  };
  const endProSplitPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const placed = proSplitDragRef.current?.percent ?? null;
    proSplitDragRef.current = null;
    setSplitDragging(false);
    if (placed !== null) persistProPanelDockSplitPercent(placed);
  };
  const handleProSplitKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey
      ? PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP
      : PRO_PANEL_DOCK_KEYBOARD_STEP;
    let next: number | null = null;

    if (event.key === 'ArrowUp') {
      next = effectiveSplitPercent - step;
    } else if (event.key === 'ArrowDown') {
      next = effectiveSplitPercent + step;
    } else if (event.key === 'Home') {
      next = PRO_PANEL_DOCK_MIN_SPLIT_PERCENT;
    } else if (event.key === 'End') {
      next = PRO_PANEL_DOCK_MAX_SPLIT_PERCENT;
    }

    if (next !== null) {
      updateProSplitPercent(next);
      event.preventDefault();
    }
  };

  useEffect(() => {
    const resetAuxiliaryLayout = () => {
      setAutomationCollapsed(true);
      setProSplitPercent(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT);
      setCustomProSplit(false);
    };
    window.addEventListener(
      PANEL_DOCK_AUXILIARY_RESET_EVENT,
      resetAuxiliaryLayout,
    );
    return () =>
      window.removeEventListener(
        PANEL_DOCK_AUXILIARY_RESET_EVENT,
        resetAuxiliaryLayout,
      );
  }, []);

  useEffect(() => {
    if (!panelDockFocusRequest) {
      return;
    }

    const requestGeneration = panelDockFocusRequest.generation;
    const focusRequestedPanel = () => {
      const state = useEditorStore.getState();
      const request = state.panelDockFocusRequest;

      if (!request || request.generation !== requestGeneration) {
        return true;
      }

      if (!visiblePanelDockPanelIds(state.experienceMode).includes(request.panel)) {
        state.acknowledgePanelDockFocus(requestGeneration);
        return true;
      }

      const target = state.experienceMode === 'essentials'
        ? isEssentialPanelDockPanelId(request.panel)
          && state.activeEssentialPanel === request.panel
          ? essentialPanelTabRefs.current[request.panel]
          : null
        : !state.collapsedPanels[request.panel]
          ? panelHeaderRefs.current[request.panel]
          : null;

      // `focusPanel` has already revealed the requested panel before this
      // request is published. A later layout or mode change supersedes it;
      // only an otherwise-valid target hidden by the narrow drawer should wait.
      if (!target && (
        state.experienceMode === 'essentials'
          ? !isEssentialPanelDockPanelId(request.panel)
            || state.activeEssentialPanel !== request.panel
          : state.collapsedPanels[request.panel]
      )) {
        state.acknowledgePanelDockFocus(requestGeneration);
        return true;
      }

      const destination = request.target;
      if (destination) {
        if (state.document?.id !== destination.documentId || state.activeLayerId !== destination.layerId
          || (destination.kind === 'effect' && state.selectedEffectId !== destination.nodeId)) {
          state.acknowledgePanelDockFocus(requestGeneration);
          return true;
        }
        const dock = target?.closest('#editor-panel-dock');
        if (destination.kind === 'layer-control') {
          const layers = dock?.querySelector<HTMLElement>('[data-testid="drive-layers-panel"]');
          if (!layers) return false;
          const control = layers.querySelector<HTMLElement>(
            destination.control === 'opacity'
              ? '[data-layer-opacity-control="true"] [role="slider"]'
              : '[data-layer-blend-mode-control="true"] button',
          );
          const focusTarget = control && canFocusPanelDockTarget(control) && !control.matches(':disabled, [aria-disabled="true"]')
            ? control : target;
          if (!canFocusPanelDockTarget(focusTarget)) return false;
          focusTarget.focus({ preventScroll: true });
          if (document.activeElement !== focusTarget) return false;
          const section = focusTarget.closest<HTMLElement>('[data-dock-panel]');
          if (section?.parentElement) revealProPanelDockTarget(section.parentElement, section, 0);
          state.acknowledgePanelDockFocus(requestGeneration);
          return true;
        }
        const viewport = dock?.querySelector<HTMLElement>(
          state.experienceMode === 'essentials' ? '[data-essential-panel-scroll="properties"]' : ADJUST_BODY,
        );
        if (!viewport) return false;

        if (destination.kind === 'effect') {
          const editor = viewport.querySelector<HTMLElement>('[data-effect-editor]');
          if (!canFocusPanelDockTarget(editor) || editor.dataset.effectEditor !== destination.nodeId) return false;
          const control = (destination.firstControl ? firstEffectControl(editor) : null) ?? editor;
          control.focus({ preventScroll: true });
          if (document.activeElement !== control) return false;
          revealEffectEditor(viewport, editor);
        } else {
          const disclosure = viewport.querySelector<HTMLElement>(`[data-inspector-section="${destination.id}"]`);
          const button = disclosure?.querySelector<HTMLButtonElement>(':scope > button[aria-expanded="true"]');
          if (!disclosure || !canFocusPanelDockTarget(button)) return false;
          const field = destination.field
            ? disclosure.querySelector<HTMLInputElement>(`input[data-transform-field="${destination.field}"]:not(:disabled)`)
            : null;
          const focusTarget = field && canFocusPanelDockTarget(field) ? field : button;
          focusTarget.focus({ preventScroll: true });
          if (document.activeElement !== focusTarget) return false;
          if (focusTarget === field) field.select();
          revealProPanelDockTarget(viewport, disclosure, state.experienceMode === 'essentials' ? 0 : undefined);
        }
        state.acknowledgePanelDockFocus(requestGeneration);
        return true;
      }

      if (!canFocusPanelDockTarget(target)) {
        return false;
      }

      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'nearest' });
      // The nearest scroll can stop at the header's own edge; going to a panel shows what is in it.
      const section = target.closest<HTMLElement>('[data-dock-panel]');
      if (section?.parentElement) revealProPanelDockTarget(section.parentElement, section, 0);
      state.acknowledgePanelDockFocus(requestGeneration);
      return true;
    };

    if (focusRequestedPanel()) {
      return;
    }

    // A narrow dock remains mounted inside its closed drawer. Observe only while
    // this request is outstanding so it can wait for that drawer to become
    // accessible, never focus its inert background, and never poll indefinitely.
    const observer = new MutationObserver(() => {
      if (focusRequestedPanel()) {
        observer.disconnect();
      }
    });
    observer.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    return () => observer.disconnect();
  }, [panelDockFocusRequest]);

  const panelHeaderRef = (panel: PanelColumnId) => (element: HTMLButtonElement | null) => {
    panelHeaderRefs.current[panel] = element;
  };
  const essentialPanelTabRef = (panel: EssentialPanelDockPanelId) => (element: HTMLButtonElement | null) => {
    essentialPanelTabRefs.current[panel] = element;
  };

  useEffect(() => {
    const refreshAutomationRecipeCount = () => {
      setAutomationRecipeCount(
        BUILT_IN_AUTOMATION_RECIPES.length +
          loadCustomAutomationRecipes().length,
      );
    };
    window.addEventListener(
      CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
      refreshAutomationRecipeCount,
    );
    return () =>
      window.removeEventListener(
        CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
        refreshAutomationRecipeCount,
      );
  }, []);

  useEffect(() => {
    const handleAutomationPanelCommand = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!isAutomationPanelCommandEventDetail(detail)) {
        return;
      }

      if (detail.command === 'focus') {
        // Since IMP30 the Agent Run goal lives in the dedicated Agent
        // workspace, which `dispatchAutomationPanelCommand("focus")` opens
        // before this event fires; the workspace's own opening-focus handoff
        // claims the goal field. In an agent build the dock does nothing; in a
        // legacy build without that workspace it keeps only the panel reveal.
        // It never collapses every other panel, rewrites the split, or retries
        // focus on a field it stopped hosting (the dead handoff the IMP47 e2e
        // pass recorded).
        if (!__AGENT_RUNS__) {
          setAutomationPanelCollapsed(false);
        }
        return;
      }

      if (detail.command === 'show') {
        if (!consumeAutomationShow || (automationShowSurface && consumeAutomationShow(automationShowSurface))) {
          setAutomationPanelCollapsed(false);
        }
        return;
      }

      if (detail.command === 'hide') {
        setAutomationPanelCollapsed(true);
        return;
      }

      toggleAutomationPanel();
    };

    window.addEventListener(
      AUTOMATION_PANEL_COMMAND_EVENT,
      handleAutomationPanelCommand,
    );
    if (consumeAutomationShow && automationShowSurface && consumeAutomationShow(automationShowSurface)) {
      setAutomationPanelCollapsed(false);
    }
    return () =>
      window.removeEventListener(
        AUTOMATION_PANEL_COMMAND_EVENT,
        handleAutomationPanelCommand,
      );
  }, [automationShowSurface, consumeAutomationShow, setAutomationPanelCollapsed, toggleAutomationPanel]);

  if (experienceMode === 'essentials') {
    return (
      <EssentialsFocusDock
        activePanel={activeEssentialPanel}
        badgeInput={badgeInput}
        panelTabRef={essentialPanelTabRef}
        onPanelChange={(panel) => focusPanel(panel)}
      />
    );
  }

  const recipes = countNoun(automationRecipeCount, 'automation recipe');
  const projects = countNoun(projectCount, 'saved project');
  const badges: Record<PanelColumnId, PanelDockBadgeMeta> = {
    layers: panelDockBadgeMeta('layers', badgeInput),
    properties: panelDockBadgeMeta('properties', badgeInput),
    history: panelDockBadgeMeta('history', badgeInput),
    color: panelDockBadgeMeta('color', badgeInput),
    // The number of recipes on offer, not of anything running, so the header does not print it.
    automation: { ariaLabel: recipes + ' available', label: String(automationRecipeCount), tone: 'muted', tooltip: recipes },
    scopes: panelDockBadgeMeta('scopes', badgeInput),
    navigator: panelDockBadgeMeta('navigator', badgeInput),
    channels: panelDockBadgeMeta('channels', badgeInput),
    project: { ariaLabel: projects, label: String(projectCount), tone: projectCount > 0 ? 'active' : 'muted', tooltip: projects + LIBRARY_STORAGE_COPY.dockFragment },
  };
  const line = drag?.place?.line;
  const renderPanel = (id: PanelColumnId) => {
    const at = shownIds.indexOf(id);
    const dropAt = drag?.place ? shownIds.indexOf(drag.place.beside) + (drag.place.side === 'after' ? 1 : 0) : -1;
    const props: Omit<PanelProps, 'children'> = {
      id,
      title: panelColumnLabel(id),
      badge: badges[id],
      height: heights[id],
      drag: drag ? { held: drag.id === id, shift: dropAt === -1 || drag.id === id ? 0 : at < dropAt ? -MAKE_WAY_PX : MAKE_WAY_PX } : undefined,
      scrollGroup: id !== 'automation' && DOCK_PANELS[id].proGroup === 'stack' ? 'stack' : 'inspector',
      menu: panelMenu(id),
      headerButtonRef: panelHeaderRef(id),
      onFold: (event) => foldFromHeader(id, event),
      onHeaderKeyDown: (event) => stepPanel(id, event),
      onHeaderPointerDown: (event) => startPanelDrag(id, event),
    };
    return id === 'navigator' ? <NavigatorDockPanel badgeInput={badgeInput} key={id} {...props} />
      : <Panel key={id} {...props}>{proPanelBody(id, heights.history)}</Panel>;
  };
  const strip = panelOrder.filter((id) => !hiddenPanels.includes(id) || isOpen(id));
  // The button goes as it is pressed. Folded panels keep the order a person gave them; only hidden ones need a reset.
  const openFirst = () => {
    const [first] = strip;
    focusNextRef.current = { id: first ?? 'layers', at: 'glyph' };
    if (!first) resetPanels();
    else if (first === 'automation') setAutomationPanelCollapsed(false);
    else togglePanel(first);
  };
  const DragIcon = drag ? PANEL_ICONS[drag.id] : null;
  const names = (ids: readonly PanelColumnId[]) => ids.map(panelColumnLabel).join(', ');
  // One keyed list, so a panel dragged past the divider keeps its search, its scroll and its drafts.
  const column = [
    ...shownUpper.map(renderPanel),
    ...(shownUpper.length > 0 && shownLower.length > 0 ? [
      <div className="h-3 shrink-0 bg-app [@media(pointer:coarse)]:h-11" data-dock-item="divider" key="divider">
        <Tooltip content="Drag to resize. Double-click to reset." side="left">
          <div
            aria-label={`Resize panel groups: ${String(effectiveSplitPercent)}% ${names(shownUpper)}; ${String(100 - effectiveSplitPercent)}% ${names(shownLower)}`}
            aria-orientation="horizontal"
            aria-valuemax={PRO_PANEL_DOCK_MAX_SPLIT_PERCENT}
            aria-valuemin={PRO_PANEL_DOCK_MIN_SPLIT_PERCENT}
            aria-valuenow={effectiveSplitPercent}
            className="group focus-ring relative z-10 mx-2 grid h-full cursor-row-resize touch-none place-items-center rounded"
            data-dragging={splitDragging || undefined}
            data-pro-dock-split-handle="true"
            // The mirror of the dock width handle's gap (see AppShell.tsx). This
            // one owns ArrowUp/ArrowDown/Home/End, so its *horizontal* arrows fell
            // through to the canvas's window-level Move-tool nudge: focusing this
            // separator and pressing ArrowLeft moved the active layer (measured:
            // x 0 -> -1) while correctly leaving the split alone.
            // Inset horizontally so its 24x24 target spacing clears the vertical dock resize handle.
            data-automation-workspace-host="true"
            onDoubleClick={resetProSplitPercent}
            onKeyDown={handleProSplitKeyDown}
            onPointerCancel={endProSplitPointer}
            onPointerDown={handleProSplitPointerDown}
            onPointerMove={handleProSplitPointerMove}
            onPointerUp={endProSplitPointer}
            role="separator"
            tabIndex={0}
          >
            <span aria-hidden="true" className="h-[3px] w-8 rounded-full bg-accent opacity-60 transition-opacity duration-[var(--mo-hover)] group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[dragging]:opacity-100" />
            {/* The whole seam lights: a hint under the pointer, full ink while it is held. */}
            <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 rounded-full bg-accent opacity-0 transition-opacity duration-[var(--mo-hover)] group-hover:opacity-40 group-focus-visible:opacity-40 group-data-[dragging]:!opacity-100" />
          </div>
        </Tooltip>
      </div>,
    ] : []),
    ...shownLower.map(renderPanel),
  ];

  return (
    <aside
      aria-label="Pro workspace panel dock"
      className="relative flex min-h-0 min-w-0 w-full flex-col overflow-hidden transition-none graphite-dock border-l border-strong bg-panel"
      data-experience-mode={experienceMode}
      data-pro-panel-dock="split"
      data-pro-dock-custom-split={customProSplit}
      id="editor-panel-dock"
      ref={proDockRef}
      tabIndex={-1}
    >
      <PhotoOnItsWay place="panels" />
      <div className={clsx('relative isolate flex min-h-0 flex-1 flex-col overscroll-contain bg-app', fits ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden', drag && 'cursor-grabbing [&>*]:pointer-events-none')} data-dock-column="true" ref={columnRef}>
        {column}
        <DockFoldMotion change={`${arrangement}:${shownIds.join()}:${room}`} of={columnRef} open={shownIds} />
        {shownIds.length === 0 ? (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 bg-panel px-6 text-center text-[12px] text-secondary">
            <p>{strip.length > 0 ? PANEL_DOCK_COPY.allFolded : PANEL_DOCK_COPY.allHidden}</p>
            <button className={BUTTON_SECONDARY} onClick={openFirst} type="button">{strip[0] ? PANEL_DOCK_COPY.open(panelColumnLabel(strip[0])) : PANEL_DOCK_COPY.reset}</button>
          </div>
        ) : null}
        {line === undefined ? null : <span aria-hidden="true" className="pointer-events-none absolute inset-x-1 z-20 h-0.5 rounded-full bg-accent" data-dock-drop-line="true" style={{ top: line }} />}
      </div>
      {strip.length > 0 ? <PanelStrip items={strip.map((id) => ({ id, open: isShown(id), badge: badges[id], menu: panelMenu(id) }))} onToggle={foldOrOpen} /> : null}
      <span aria-live="polite" className="sr-only">{moved}</span>
      {drag && DragIcon ? createPortal(
        <div aria-hidden="true" className="pointer-events-none fixed top-0 z-dialog flex h-8 items-center gap-2 rounded-panel border border-hairline bg-panel-raised px-3 text-[12px] font-medium text-primary shadow-floating"
          data-dock-drag-plate="true" ref={plateRef} style={plateSeat(columnRef.current, panelHeaderRefs.current[drag.id])}>
          <DragIcon className="h-4 w-4" />{panelColumnLabel(drag.id)}
        </div>, document.body) : null}
    </aside>
  );
}

/** How far a panel steps aside for the line that shows where the one in the hand will stand. */
const MAKE_WAY_PX = 5;

/** The plate starts over the header it stands for. */
function plateSeat(column: HTMLElement | null, header: HTMLElement | null | undefined): CSSProperties {
  const box = column?.getBoundingClientRect();
  return box ? { left: box.left + 8, width: box.width - 16, transform: `translateY(${String(header?.getBoundingClientRect().top ?? box.top)}px)` } : {};
}

function proPanelBody(id: Exclude<PanelColumnId, 'navigator'>, historyHeight: number | undefined): ReactNode {
  switch (id) {
    case 'layers': return <FullResolutionEditControls><LayersPanel /></FullResolutionEditControls>;
    case 'history': return <FullResolutionEditControls><HistoryPanel dockHeight={historyHeight} /></FullResolutionEditControls>;
    case 'color': return <ColorPanel />;
    case 'properties': return <FullResolutionEditControls><AdjustPanel /></FullResolutionEditControls>;
    case 'automation': return <Suspense fallback={<WaitRows name="automation" rows={4} />}><AutomationPanel /></Suspense>;
    case 'scopes': return <Suspense fallback={<WaitRows name="scopes" rows={4} />}><ScopesPanel /></Suspense>;
    case 'channels': return <FullResolutionEditControls><Suspense fallback={<WaitRows name="channels" rows={4} />}><ChannelsPanel /></Suspense></FullResolutionEditControls>;
    case 'project': return <Suspense fallback={<WaitRows name="projects" rows={4} rowClassName="h-10" />}><ProjectPanel /></Suspense>;
  }
}

function NavigatorDockPanel({ badgeInput, ...panel }: Omit<PanelProps, 'children'> & { badgeInput: PanelDockBadgeInput }) {
  // Viewport coverage updates on zoom and edge pans; subscribing here instead
  // of at the PanelDock root avoids re-rendering Layers, Inspector, History,
  // and Color on every zoom step.
  const navigatorCoverageLabel = useEditorStore((state) =>
    state.document
      ? navigatorViewSummary(
          state.document.width,
          state.document.height,
          state.canvasSize.width,
          state.canvasSize.height,
          state.viewport,
        ).coverageLabel
      : null,
  );
  return <Panel {...panel} badge={panelDockBadgeMeta('navigator', { ...badgeInput, navigatorCoverageLabel })}><Suspense fallback={<WaitRows name="the navigator" rows={4} />}><NavigatorPanel /></Suspense></Panel>;
}

interface EssentialsFocusDockProps {
  activePanel: EssentialPanelDockPanelId;
  badgeInput: PanelDockBadgeInput;
  onPanelChange: (panel: EssentialPanelDockPanelId) => void;
  panelTabRef: (panel: EssentialPanelDockPanelId) => Ref<HTMLButtonElement>;
}

function EssentialsFocusDock({
  activePanel,
  badgeInput,
  onPanelChange,
  panelTabRef,
}: EssentialsFocusDockProps) {
  const panelHintId = useId();
  const tabRowRef = useRef<HTMLDivElement | null>(null);
  const tabMarkRef = useRef<HTMLSpanElement | null>(null);
  // Beside Ask the dock is a temporary unfold of the 48px rail; this is its way back without crossing into Ask.
  const besideAsk = useAgentWorkspaceStore(state => state.sharedRowAvailable && state.askDockExpanded);

  useGlidingMark(tabRowRef, tabMarkRef, activePanel, String(besideAsk));

  return (
    <aside
      aria-label="Essentials workspace panel dock"
      className="relative min-h-0 graphite-dock border-l border-strong bg-panel"
      data-essential-focus-dock="true"
      data-essential-panel={activePanel}
      data-experience-mode="essentials"
      // The same skip-link target as the Pro dock: only one of the two roots is
      // ever mounted, so "Skip to panels" resolves in both experience modes and
      // the id is never duplicated in the document.
      id="editor-panel-dock"
      tabIndex={-1}
    >
      <PhotoOnItsWay place="panels" />
      <Tabs.Root
        className="flex h-full min-h-0 flex-col"
        onValueChange={(value) => {
          if (isEssentialPanelDockPanelId(value)) {
            onPanelChange(value);
          }
        }}
        orientation="horizontal"
        value={activePanel}
      >
        <div className="graphite-dock-divider border-b border-strong bg-panel px-2 py-1">
          {/*
            The tab strip already says "Focus dock" by being one, and the
            keyboard affordance is the only part of that row worth keeping. It
            stays in the accessibility tree; the ~20px it used to take, and the
            ~36px of the header that repeated the active tab's own label and
            badge, go back to the panel body — a full extra Layers row.
          */}
          <span className="sr-only" id={panelHintId}>Arrow keys switch panels</span>
          {/* The fold button sits beside, not inside, the tablist: a tablist may only own tabs. */}
          <div className={clsx('relative', besideAsk && 'grid grid-cols-[minmax(0,1fr)_28px] items-center gap-1')} ref={tabRowRef}>
          <span aria-hidden="true" className="pointer-events-none absolute left-0 top-0 rounded bg-button-fill-hover opacity-0 transition-transform duration-[var(--mo-move)] ease-pro" ref={tabMarkRef} />
          <Tabs.List
            aria-describedby={panelHintId}
            aria-label="Essentials panels"
            className="grid grid-cols-4 gap-1"
            // Radix uses Left/Right here; Up, Down, Delete and Backspace would
            // otherwise reach the canvas and nudge or clear the layer.
            onKeyDown={(event) => {
              if (!event.altKey && !event.ctrlKey && !event.metaKey
                && ['ArrowUp', 'ArrowDown', 'Delete', 'Backspace'].includes(event.key)) event.preventDefault();
            }}
          >
            {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map((panel) => (
              <EssentialPanelTab
                badge={panelDockBadgeMeta(panel, badgeInput)}
                key={panel}
                panel={panel}
                panelTabRef={panelTabRef(panel)}
              />
            ))}
          </Tabs.List>
          {besideAsk ? <Tooltip content={ASK_ENTRY_COPY.hidePanels} side="left">
            <button type="button" aria-label={ASK_ENTRY_COPY.hidePanels} data-essential-dock-fold="true"
              className={BUTTON_ICON}
              onClick={() => {
                useAgentWorkspaceStore.setState({ askDockExpanded: false });
                // The dock unmounts under the focus; hand it to the rail seat that reopens this same panel.
                requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-ask-panel-rail-button="${activePanel}"]`)?.focus());
              }}>
              <PanelRightClose aria-hidden="true" className="h-4 w-4" />
            </button>
          </Tooltip> : null}
          </div>
        </div>

        <div className="min-h-0 flex-1">
          {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map((panel) => (
            <Tabs.Content
              className="focus-ring h-full min-h-0 data-[state=inactive]:hidden"
              data-essential-panel-content={panel}
              forceMount
              key={panel}
              // Tab goes from the strip to the panel's first control; Radix would stop on the empty frame between.
              tabIndex={-1}
              value={panel}
            >
              <ScrollArea.Root className="h-full" type="auto">
                <ScrollArea.Viewport
                  // Layers fills the dock so its action row sits at the panel foot; its list scrolls itself.
                  className={clsx('h-full min-w-0 w-full [&>div]:!block [&>div]:min-w-0 [&>div]:w-full', panel === 'layers' && '[&>div]:!h-full')}
                  data-essential-panel-scroll={panel}
                >
                  <EssentialPanelContent
                    active={panel === activePanel}
                    panel={panel}
                  />
                </ScrollArea.Viewport>
                <ScrollArea.Scrollbar
                  className="flex w-2.5 touch-none select-none bg-panel p-0.5"
                  orientation="vertical"
                >
                  <ScrollArea.Thumb className="relative flex-1 rounded-full bg-[var(--scroll-thumb)]" />
                </ScrollArea.Scrollbar>
              </ScrollArea.Root>
            </Tabs.Content>
          ))}
        </div>
      </Tabs.Root>
    </aside>
  );
}

function EssentialPanelTab({
  badge,
  panel,
  panelTabRef,
}: {
  badge: PanelDockBadgeMeta;
  panel: EssentialPanelDockPanelId;
  panelTabRef: Ref<HTMLButtonElement>;
}) {
  const Icon = PANEL_ICONS[panel];
  const label = essentialPanelDockPanelLabel(panel);

  return (
    <Tooltip content={label + ' · ' + badge.tooltip} side="left">
      <Tabs.Trigger
        aria-label={label + ' panel. ' + badge.ariaLabel}
        className={clsx(
          // Icon + label; the active tab is primary text over the strip's one gliding fill. The count lives in the
          // tooltip and the accessible name (no badge), so nothing here is smaller than 11px.
          'focus-ring group relative flex h-10 min-w-0 flex-col items-center justify-center gap-0.5 rounded px-1 text-[11px] font-medium text-secondary transition-colors duration-[var(--mo-hover)] [@media(pointer:coarse)]:h-11',
          'hover:text-primary [&:not([aria-selected=true]):hover]:bg-button-fill active:bg-active',
          // `aria-selected`, not `data-state`: the Tooltip wrapping this trigger owns data-state while it is open.
          'aria-selected:text-primary',
        )}
        data-essential-panel-tab={panel}
        data-glide-target={panel}
        ref={panelTabRef}
        value={panel}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
        <span className="max-w-full truncate">{label}</span>
      </Tabs.Trigger>
    </Tooltip>
  );
}

const ESSENTIAL_PANEL_NAMES: Record<EssentialPanelDockPanelId, string> = { layers: 'Layers', properties: 'Adjust', history: 'History', color: 'Color' };

function EssentialPanelContent(props: { active: boolean; panel: EssentialPanelDockPanelId }) {
  return <DockPanelBoundary name={ESSENTIAL_PANEL_NAMES[props.panel]}><EssentialPanelBody {...props} /></DockPanelBoundary>;
}

function EssentialPanelBody({
  active,
  panel,
}: {
  active: boolean;
  panel: EssentialPanelDockPanelId;
}) {
  if (panel === 'layers') {
    return <FullResolutionEditControls><LayersPanel /></FullResolutionEditControls>;
  }

  if (panel === 'properties') {
    return <FullResolutionEditControls><AdjustPanel active={active} /></FullResolutionEditControls>;
  }

  if (panel === 'history') {
    return <FullResolutionEditControls><HistoryPanel active={active} /></FullResolutionEditControls>;
  }

  return <ColorPanel />;
}
