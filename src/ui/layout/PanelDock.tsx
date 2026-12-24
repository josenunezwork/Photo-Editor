import { WaitRows } from '@/ui/primitives/Waiting';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { revealEffectEditor, revealProPanelDockTarget } from './proPanelDockReveal';
import { useAdjustRoom, type AdjustRoomFit } from './useAdjustRoom';
import { FullResolutionEditControls } from './FullResolutionEditControls';
import * as ScrollArea from '@radix-ui/react-scroll-area';
import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';
import * as Tabs from '@radix-ui/react-tabs';
import { clsx } from 'clsx';
import { History as HistoryIcon, Layers, Palette, PanelRightClose, type LucideIcon } from 'lucide-react';
import { SlidersHorizontal } from '@/ui/icons/startupIcons';
import {
  Suspense,
  Children,
  cloneElement,
  isValidElement,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ComponentProps,
  type Ref,
  type ReactNode,
} from 'react';

import { activeLayerOf } from '@/model/Layer';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { historyMemoryUsageMeta } from '@/lib/history/historySummary';
import { navigatorViewSummary } from '@/lib/shell/navigator';
import {
  BUILT_IN_AUTOMATION_RECIPES,
  CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
  loadCustomAutomationRecipes,
} from '@/lib/automation/recipe/recipes';
import {
  AUTOMATION_PANEL_COMMAND_EVENT,
  ESSENTIAL_PANEL_DOCK_PANEL_IDS,
  type EssentialPanelDockPanelId,
  essentialPanelDockPanelLabel,
  hasSavedProPanelDockSplit,
  isAutomationPanelCommandEventDetail,
  isEssentialPanelDockPanelId,
  loadAutomationPanelCollapsed,
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  PANEL_DOCK_PANEL_IDS,
  PANEL_DOCK_PANEL_LABELS,
  type PanelDockBadgeInput,
  type PanelDockBadgeMeta,
  type PanelDockPanelId,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_LAYER_ROWS,
  PRO_PANEL_DOCK_LAYERS_MIN_PX,
  PRO_PANEL_DOCK_LOWER_PANEL_IDS,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
  PRO_PANEL_DOCK_PANEL_HEADER_PX,
  PRO_PANEL_DOCK_STACK_MIN_ROWS,
  PRO_PANEL_DOCK_TALL_HEIGHT_PX,
  type ProPanelDockLowerPanelId,
  type ProPanelDockRoom,
  visiblePanelDockPanelIds,
} from '@/lib/shell/panelDock';
import {
  clampProPanelDockSplitPercent,
  clearProPanelDockSplitPercent,
  isProPanelDockLowerPanelId,
  loadProPanelDockSplitPercent,
  panelDockBadgeMeta,
  panelDockPanelToReveal,
  persistAutomationPanelCollapsed,
  persistProPanelDockSplitPercent,
  PRO_PANEL_DOCK_HISTORY_FOOTER_PX,
  PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP,
  PRO_PANEL_DOCK_KEYBOARD_STEP,
  PRO_PANEL_DOCK_MIN_SPLIT_PERCENT,
  PRO_PANEL_DOCK_STACK_GAPS_PX,
  proPanelDockBelowHeight,
  proPanelDockColorHeight,
  proPanelDockHistoryHeight,
  proPanelDockHistorySlack,
  proPanelDockRoom,
  proPanelDockStackHeight,
  proPanelDockUserStackMinimum,
} from '@/lib/shell/panelDockView';
import { ColorPanel as ColorPanelBody } from '@/ui/panels/ColorPanel';
import { HistoryPanel as HistoryPanelBody } from '@/ui/panels/HistoryPanel';
import { LayersPanel as LayersPanelBody } from '@/ui/panels/LayersPanel';
import { layerFindHiddenHeight, layerToolsHeight } from '@/ui/panels/layerPanelHeights';
import { NavigatorPanel as NavigatorPanelBody } from '@/ui/panels/NavigatorPanel';
import { AdjustPanel as AdjustPanelBody } from '@/ui/panels/AdjustPanel';
import { channelBadgeDetail, channelBadgeLabel } from '@/lib/shell/channelsMeta';
import { ChannelsPanel as ChannelsPanelBody } from '@/ui/panels/ChannelsPanel';
import { ScopesPanel as ScopesPanelBody } from '@/ui/panels/ScopesPanel';
import { useStartingPointPicture } from '@/ui/panels/useStartingPointPicture';
import { Panel as PanelFrame, Tooltip } from '@/ui/primitives';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { afterDockFold, DockFoldMotion } from '@/ui/primitives/layoutMotion';
import { useGlidingMark } from '@/ui/primitives/useGlidingMark';
import { DockPanelBoundary } from './DockPanelBoundary';

// The dock re-renders for its own badges and labels (layer, history and colour
// counts, the active panel), and every mounted panel used to re-render with it:
// ~2,000 renders for a colour pick. Each panel reads its own store slices, so
// it is memoised here and re-renders only for what it shows.
const ColorPanel = memo(ColorPanelBody);
const HistoryPanel = memo(HistoryPanelBody);
const LayersPanel = memo(LayersPanelBody);
const NavigatorPanel = memo(NavigatorPanelBody);
const AdjustPanel = memo(AdjustPanelBody);
const ChannelsPanel = memo(ChannelsPanelBody);
const ScopesPanel = memo(ScopesPanelBody);

// The AutomationPanel statically pulls in the whole `src/lib/automation/` stack
// (~483 KB of source, including the OpenAI-driven recipe runner). Loading it lazily
// keeps that code out of the eager main chunk: Rollup emits it as its own dynamic
// chunk that is fetched only when the (default-collapsed) Automation panel is first
// expanded. Mirrors the HostedAccessGate lazy() pattern used for @supabase.
const AutomationPanel = retryableSurface(async () => ({ default: (await import('@/ui/panels/AutomationPanel')).AutomationPanel }),
  'Automation', 'inline');

// The Pro-only ProjectPanel pulls in the IMP6 library layer (libraryStore +
// IndexedDB helpers). It is loaded lazily behind a fixed-size placeholder for the
// same reason the AutomationPanel is: keep the library code out of the eager main
// chunk and avoid a layout shift that could disturb the Playwright canary suite.
const ProjectPanel = retryableSurface(async () => ({ default: (await import('@/ui/panels/ProjectPanel')).ProjectPanel }),
  'Project', 'inline');

const ESSENTIAL_PANEL_ICONS: Record<EssentialPanelDockPanelId, LucideIcon> = {
  layers: Layers,
  properties: SlidersHorizontal,
  history: HistoryIcon,
  color: Palette,
};

const PRO_DOCK_UPPER_GROUP_LABEL = 'Layers, History and Color';
const PRO_DOCK_LOWER_GROUP_LABEL = 'Adjust and tools';
/** One folded header and the gap above it. */
const PAIRED_HEADER_PX = PRO_PANEL_DOCK_PANEL_HEADER_PX + 4;

function canFocusPanelDockTarget(target: HTMLElement | null | undefined): target is HTMLElement {
  return Boolean(
    target
    && target.isConnected
    && !target.closest('[aria-hidden="true"], [hidden], [inert]'),
  );
}

/**
 * The adjustment's first setting; null when it has none (3D LUT) or edits on a plot (Curves). Menus are passed over:
 * a focused one takes letters as typeahead, so the next tool key would change its channel instead. So are the color
 * channels of Levels and Curves, which choose what the settings edit.
 */
function firstEffectControl(editor: HTMLElement): HTMLElement | null {
  return Array.from(editor.querySelectorAll<HTMLElement>('[role="slider"], [role="radio"][aria-checked="true"]:not([data-tone-channels] *), [role="switch"], [role="checkbox"]'))
    .find(control => canFocusPanelDockTarget(control) && !control.hasAttribute('disabled')) ?? null;
}

/** Every docked panel fails inside its own seat with a Try Again (see DockPanelBoundary). */
function Panel({ children, ...props }: ComponentProps<typeof PanelFrame>) {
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
  const historyRedoCount = useEditorStore(
    (state) => state.history.redoStack.length,
  );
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
  const [colorHeight, setColorHeight] = useState(232);
  const [historyRowHeight, setHistoryRowHeight] = useState(40);
  const [historyFooterHeight, setHistoryFooterHeight] = useState(PRO_PANEL_DOCK_HISTORY_FOOTER_PX);
  const [defaultStackHeight, setDefaultStackHeight] = useState<number | null>(null);
  /** The stack's height with the everyday layer rows: Adjust opening takes the rows past these and no more. */
  const [layerRowsHeight, setLayerRowsHeight] = useState(0);
  /** The same with Layers' minimum rows: no panel opened below takes more than what is past these. */
  const [layerFloorHeight, setLayerFloorHeight] = useState(0);
  /** Pixels an open History gives up so Layers keeps those rows. */
  const [historyYield, setHistoryYield] = useState(0);
  const [adjustFit, setAdjustFit] = useState<AdjustRoomFit | null>(null);
  const [shortDock, setShortDock] = useState(false);
  const [splitDragging, setSplitDragging] = useState(false);
  const [splitResets, setSplitResets] = useState(0);
  const [defaultSplitPercent, setDefaultSplitPercent] = useState(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT);
  // The lower-group panel just opened, and the room `proPanelDockRoom` made for it.
  const [roomFocus, setRoomFocus] = useState<ProPanelDockLowerPanelId | null>(null);
  const [room, setRoom] = useState<ProPanelDockRoom | null>(null);
  // `roomFocus` as of this commit: the reveal names the opened panel in a layout effect that runs
  // just before the room's, which reads this ref, because the state only updates on the next render.
  const roomFocusRef = useRef<ProPanelDockLowerPanelId | null>(null);
  const roomRevealRef = useRef(false);
  const roomFromHeaderRef = useRef(false);
  // An unsaved split gives the selected adjustment's primary control a continuous viewport;
  // `proPanelDockStackHeight` decides how many layer rows stay beside it.
  const prioritizeAdjustment = !customProSplit && !collapsedPanels.properties && activeLayerKind !== 'text' && activeLayerEffectCount > 0;
  const colorPriority = !customProSplit && !collapsedPanels.color;
  // An open History below an open Layers keeps three whole rows and its counters line at the default
  // split and under a placed divider alike: the divider moves Layers' rows, never History's.
  const historyReserve = !collapsedPanels.layers && !collapsedPanels.history && !colorPriority ? proPanelDockHistoryHeight(historyRowHeight, historyFooterHeight) - (customProSplit ? 0 : historyYield) : null;
  // Folded Layers hands its minimum to Color, so the group keeps its height and the swatches come into view.
  const colorRoom = colorHeight + (collapsedPanels.layers ? PRO_PANEL_DOCK_LAYERS_MIN_PX - PRO_PANEL_DOCK_PANEL_HEADER_PX : 0);
  // In a short dock two folded headers stand side by side, and the row that saves goes to Adjust.
  const pairSaves = shortDock && collapsedPanels.history && collapsedPanels.color ? PAIRED_HEADER_PX : 0;
  const stackMinimum = (collapsedPanels.layers ? PRO_PANEL_DOCK_PANEL_HEADER_PX : PRO_PANEL_DOCK_LAYERS_MIN_PX) + (collapsedPanels.history || colorPriority ? PRO_PANEL_DOCK_PANEL_HEADER_PX : historyReserve ?? 84) + (collapsedPanels.color ? PRO_PANEL_DOCK_PANEL_HEADER_PX : colorRoom) + PRO_PANEL_DOCK_STACK_GAPS_PX - pairSaves;
  // A saved divider never hides an upper header or the Layers footer: the row keeps each panel's
  // own minimum and the lower group scrolls.
  const userStackMinimum = proPanelDockUserStackMinimum({
    layers: !collapsedPanels.layers, history: !collapsedPanels.history, color: !collapsedPanels.color, historyReserve,
  }) - pairSaves;
  const proDockRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const dock = proDockRef.current;
    if (!dock) return;
    const measure = () => {
      const short = dock.clientHeight < PRO_PANEL_DOCK_TALL_HEIGHT_PX;
      setShortDock(short);
      if (collapsedPanels.layers) { setColorHeight(proPanelDockColorHeight(dock.clientHeight)); return; }
      const list = dock.querySelector<HTMLElement>('[role="treegrid"][aria-label="Layers"]');
      const row = list?.querySelector<HTMLElement>('[data-layer-id]');
      const panel = list?.closest<HTMLElement>('[data-layer-search-query]');
      const footer = panel?.querySelector<HTMLElement>('.sticky.bottom-0');
      const viewport = list?.closest<HTMLElement>('[data-pro-dock-scroll]');
      if (!list || !row || !panel || !footer || !viewport) { setColorHeight(proPanelDockColorHeight(dock.clientHeight)); return; }
      const listBox = list.closest('[data-layer-list-scroll]')?.parentElement ?? list.parentElement!;
      const panelStyle = getComputedStyle(panel);
      // Everything in the stack group that is not a layer row: the Layers header and controls
      // above the list, the mask controls and Layer tools below it, footer, padding and rule, and the History and
      // Color headers below.
      // Color reserves its entry controls; History yields its body before Layers yields rows.
      const toolsRow = layerToolsHeight(panel);
      const maskSlot = panel.querySelector<HTMLElement>('[data-layer-mask-slot]')?.getBoundingClientRect().height ?? 0;
      const chrome = listBox.getBoundingClientRect().top + 1 - dock.getBoundingClientRect().top
        + viewport.scrollTop + panel.scrollTop + layerFindHiddenHeight(panel) + footer.getBoundingClientRect().height
        + parseFloat(panelStyle.rowGap) + 1
        + (toolsRow ? toolsRow + 1 + 2 * parseFloat(panelStyle.rowGap) : 0)
        + (maskSlot ? maskSlot + parseFloat(panelStyle.rowGap) : 0)
        + parseFloat(panelStyle.paddingBottom) + 1
        + 2 * PRO_PANEL_DOCK_PANEL_HEADER_PX + PRO_PANEL_DOCK_STACK_GAPS_PX - pairSaves;
      const handle = dock.querySelector<HTMLElement>('[data-pro-dock-split-handle]')?.getBoundingClientRect().height ?? 12;
      const rowHeight = row.getBoundingClientRect().height;
      const historyRow = dock.querySelector<HTMLElement>('[data-pro-dock-scroll][aria-label="History"] [data-history-key]')?.getBoundingClientRect().height;
      const input = {
        height: dock.clientHeight, handle, chrome, row: rowHeight, layerCount,
        floor: stackMinimum, colorOpen: !collapsedPanels.color, adjustmentSelected: prioritizeAdjustment, userSplit: customProSplit,
        historyRow: historyReserve === null ? undefined : historyRow || historyRowHeight,
        historyFooter: historyFooterHeight,
      };
      const rowsHeight = Math.min(PRO_PANEL_DOCK_STACK_MIN_ROWS, layerCount) * rowHeight;
      // A placed divider is the person's: it only stops where Layers' minimum rows would go.
      if (customProSplit) {
        setLayerFloorHeight(Math.ceil(Math.min(dock.clientHeight - handle - PRO_PANEL_DOCK_PANEL_HEADER_PX,
          chrome + rowsHeight + userStackMinimum + pairSaves - proPanelDockUserStackMinimum({ layers: true, history: false, color: false, historyReserve: null }))));
        return;
      }
      const height = proPanelDockStackHeight(input);
      if (height === null) return;
      const below = proPanelDockBelowHeight(input);
      setColorHeight(collapsedPanels.color ? proPanelDockColorHeight(dock.clientHeight) : below);
      setHistoryYield(input.historyRow ? proPanelDockHistoryHeight(input.historyRow, historyFooterHeight) - below : 0);
      const fit: AdjustRoomFit = {
        available: dock.clientHeight - handle, row: rowHeight, layerCount,
        open: chrome + below - PRO_PANEL_DOCK_PANEL_HEADER_PX,
        folded: chrome + pairSaves - (short ? PAIRED_HEADER_PX : 0),
      };
      setAdjustFit(previous => JSON.stringify(previous) === JSON.stringify(fit) ? previous : fit);
      setLayerFloorHeight(Math.min(height, Math.ceil(chrome + below - PRO_PANEL_DOCK_PANEL_HEADER_PX + rowsHeight)));
      setDefaultStackHeight(height);
      setLayerRowsHeight(historyReserve === null && collapsedPanels.color ? Math.min(height, Math.ceil(chrome + Math.min(PRO_PANEL_DOCK_LAYER_ROWS, layerCount) * rowHeight)) : 0);
      setDefaultSplitPercent(clampProPanelDockSplitPercent(height / (dock.clientHeight - handle) * 100));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    const panel = dock.querySelector<HTMLElement>('[data-layer-search-query]');
    if (!panel) return () => observer.disconnect();
    observer.observe(panel);
    // The panel fills its viewport, so its own size says nothing about the rows above the list.
    // Blend guidance, find tools and the selection review come and go as its children.
    const observeChrome = () => { for (const child of panel.children) observer.observe(child); };
    observeChrome();
    const children = new MutationObserver(() => { observeChrome(); measure(); });
    children.observe(panel, { childList: true });
    return () => { observer.disconnect(); children.disconnect(); };
  }, [customProSplit, experienceMode, collapsedPanels.layers, hasDocument, layerCount, activeLayerId, stackMinimum, userStackMinimum, prioritizeAdjustment, collapsedPanels.color, historyReserve, historyRowHeight, historyFooterHeight, pairSaves]);
  // History's row and counters line, measured under a placed divider too: the line wraps in a narrow dock.
  // Color's priority folds History and unmounts its body, so the measure follows that fold as well.
  useLayoutEffect(() => {
    const dock = proDockRef.current;
    if (!dock || collapsedPanels.history || colorPriority) return;
    const measure = () => {
      const viewport = dock.querySelector<HTMLElement>('[data-pro-dock-scroll][aria-label="History"]');
      const row = viewport?.querySelector<HTMLElement>('[data-history-key]')?.getBoundingClientRect().height;
      const footer = viewport?.querySelector<HTMLElement>('[aria-label="History statistics"]')?.getBoundingClientRect().height;
      if (row) setHistoryRowHeight(Math.ceil(row));
      if (footer) setHistoryFooterHeight(Math.ceil(footer));
    };
    measure();
    const footer = dock.querySelector<HTMLElement>('[data-pro-dock-scroll][aria-label="History"] [aria-label="History statistics"]');
    if (!footer) return;
    const observer = new ResizeObserver(measure);
    observer.observe(footer);
    return () => observer.disconnect();
  }, [experienceMode, collapsedPanels.history, colorPriority, collapsedPanels.layers, hasDocument, layerCount]);
  // The Inspector never scrolls sideways: a focus scroll after an overflowing field cut every label's start.
  useEffect(() => {
    const dock = proDockRef.current;
    if (!dock) return;
    const unscroll = (event: Event) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.scrollLeft !== 0
        && target.matches('[data-pro-dock-group="inspector"], [data-pro-dock-group="inspector"] > section > [data-pro-dock-scroll]')) target.scrollLeft = 0;
    };
    dock.addEventListener('scroll', unscroll, true);
    return () => dock.removeEventListener('scroll', unscroll, true);
  }, [experienceMode]);
  useLayoutEffect(() => {
    if (customProSplit) return;
    const viewport = proDockRef.current?.querySelector<HTMLElement>('[data-pro-dock-scroll="inspector"]');
    // A different layer starts at its first section rather than inheriting the previous layer's scroll.
    if (viewport) viewport.scrollTop = 0;
  }, [activeLayerId, customProSplit, experienceMode]);
  useLayoutEffect(() => {
    if (customProSplit || collapsedPanels.properties) return;
    const viewport = proDockRef.current?.querySelector<HTMLElement>('[data-pro-dock-scroll="inspector"]');
    const editor = viewport?.querySelector<HTMLElement>('[data-inspector-primary="effects"] [data-effect-editor]');
    if (viewport && editor) revealEffectEditor(viewport, editor);
  }, [customProSplit, experienceMode, collapsedPanels.properties, activeLayerId, selectedEffectId, activeLayerEffectCount, defaultStackHeight]);
  // An adjustment that goes away (Undo, Delete) leaves the panel scrolled to where its controls were, partway down
  // whatever is left. Show what the person is on: the focused control, else the open adjustment, else the top.
  const effectCountRef = useRef({ layerId: activeLayerId, count: activeLayerEffectCount });
  useLayoutEffect(() => {
    const previous = effectCountRef.current;
    effectCountRef.current = { layerId: activeLayerId, count: activeLayerEffectCount };
    if (previous.layerId !== activeLayerId || activeLayerEffectCount >= previous.count) return;
    const viewport = document.querySelector<HTMLElement>(experienceMode === 'essentials'
      ? '#editor-panel-dock [data-essential-panel-scroll="properties"]' : '#editor-panel-dock [data-pro-dock-scroll="inspector"]');
    if (!viewport) return;
    const focused = document.activeElement;
    const editor = viewport.querySelector<HTMLElement>('[data-effect-editor]');
    if (focused instanceof HTMLElement && focused !== viewport && viewport.contains(focused)) revealProPanelDockTarget(viewport, focused, 0);
    else if (editor) revealEffectEditor(viewport, editor);
    else viewport.scrollTop = 0;
  }, [activeLayerId, activeLayerEffectCount, experienceMode]);
  const panelHeaderRefs = useRef<Partial<Record<PanelDockPanelId, HTMLButtonElement | null>>>({});
  // A panel opened anywhere but its own header (Window ▸ Panels, a shortcut) can land below the
  // visible bottom of its group, so the menu shows a check and nothing visibly changes. Scroll
  // that one panel into view once it has rendered. A click on the header is already in view.
  const revealPreviousCollapsedRef = useRef(collapsedPanels);
  const revealPreviousAutomationRef = useRef(automationCollapsed);
  const headerTogglePanelRef = useRef<PanelDockPanelId | null>(null);
  // A layout effect declared before the room's, so the room sizes the panel opened in this commit
  // rather than the one opened before it (which collapsed the new panel to make room for the old).
  useLayoutEffect(() => {
    const previous = revealPreviousCollapsedRef.current;
    revealPreviousCollapsedRef.current = collapsedPanels;
    const automationOpened = revealPreviousAutomationRef.current && !automationCollapsed;
    revealPreviousAutomationRef.current = automationCollapsed;
    const fromHeader = headerTogglePanelRef.current;
    headerTogglePanelRef.current = null;
    // Opening History, from anywhere, wins its turn below Layers: Color closes, as on History's header.
    if (experienceMode !== 'essentials' && !customProSplit && previous.history && !collapsedPanels.history && !collapsedPanels.color) {
      togglePanel('color');
    }
    // Automation lives outside the store's panels; opening it makes room for it like any lower panel.
    if (automationOpened && experienceMode !== 'essentials') {
      roomFocusRef.current = 'automation';
      setRoomFocus('automation');
      return;
    }
    const panel = panelDockPanelToReveal(previous, collapsedPanels, experienceMode);
    if (panel && isProPanelDockLowerPanelId(panel)) {
      // The room effect sizes this panel first, then scrolls it into view on the new heights.
      roomFromHeaderRef.current = panel === fromHeader;
      roomRevealRef.current = panel !== fromHeader && !useEditorStore.getState().panelDockFocusRequest?.target;
      roomFocusRef.current = panel;
      setRoomFocus(panel);
      return;
    }
    // Several panels opened at once (Show all panels, a reset): no single panel to make room for.
    if (!panel && PRO_PANEL_DOCK_LOWER_PANEL_IDS.some(id => id !== 'automation' && previous[id] && !collapsedPanels[id])) {
      roomFocusRef.current = null;
      setRoomFocus(null);
    }
    // A pending focus request scrolls to its own target; let it.
    if (!panel || panel === fromHeader || useEditorStore.getState().panelDockFocusRequest) return;
    const header = panelHeaderRefs.current[panel];
    const section = header?.closest<HTMLElement>('section');
    // Only the lower group scrolls; the upper one sizes its panels to fit.
    const viewport = section?.parentElement;
    if (!section || viewport?.dataset.proDockGroup !== 'inspector') return;
    const bounds = viewport.getBoundingClientRect();
    const box = section.getBoundingClientRect();
    const shown = Math.min(box.height, PRO_PANEL_DOCK_PANEL_HEADER_PX + 120);
    if (box.top >= bounds.top && box.top + shown <= bounds.bottom) return;
    revealProPanelDockTarget(viewport, section, 0);
  }, [collapsedPanels, experienceMode, automationCollapsed, customProSplit, togglePanel]);
  // Go to Panel on a History that is open but folded under Color: History wins, as above.
  useLayoutEffect(() => {
    if (panelDockFocusRequest?.panel !== 'history' || experienceMode === 'essentials') return;
    if (useEditorStore.getState().collapsedPanels.color || customProSplit) return;
    togglePanel('color');
  }, [panelDockFocusRequest, experienceMode, customProSplit, togglePanel]);
  // Go to Panel on a lower panel that is already open but squeezed: it gets the room a newly opened one gets.
  useLayoutEffect(() => {
    const request = panelDockFocusRequest;
    if (!request || request.target || experienceMode === 'essentials' || customProSplit) return;
    const { panel } = request;
    if (!isProPanelDockLowerPanelId(panel) || useEditorStore.getState().collapsedPanels[panel]) return;
    roomRevealRef.current = true;
    roomFocusRef.current = panel;
    setRoomFocus(panel);
  }, [panelDockFocusRequest, experienceMode, customProSplit]);
  const roomFocusOpen = roomFocus !== null && experienceMode !== 'essentials'
    && !(roomFocus === 'automation' ? automationCollapsed : collapsedPanels[roomFocus as PanelDockPanelId]);
  useEffect(() => {
    if (!roomFocus || roomFocusOpen) return;
    if (roomFocusRef.current === roomFocus) roomFocusRef.current = null;
    setRoomFocus(null);
  }, [roomFocus, roomFocusOpen]);
  // A panel opened into a full lower group gets its usable height: from the panel (or the Layers
  // stack) with the most slack, else by collapsing the lowest other open panel to its header.
  const roomPreviousCollapsedRef = useRef(collapsedPanels);
  useLayoutEffect(() => {
    const dock = proDockRef.current;
    const focus = roomFocusRef.current;
    const opened = roomPreviousCollapsedRef.current;
    roomPreviousCollapsedRef.current = collapsedPanels;
    const focusOpen = focus !== null && experienceMode !== 'essentials'
      && !(focus === 'automation' ? automationCollapsed : collapsedPanels[focus as PanelDockPanelId]);
    if (!dock || !focusOpen) { setRoom(null); return; }
    let live = true;
    const measure = () => {
      const group = dock.querySelector<HTMLElement>('[data-pro-dock-group="inspector"]');
      // Partway through a fold the group's height is not one to plan with; the end of the fold asks again.
      if (!live || !group || afterDockFold(dock, measure)) return;
      const handle = dock.querySelector<HTMLElement>('[data-pro-dock-split-handle]')?.getBoundingClientRect().height ?? 12;
      const stackAll = collapsedPanels.layers && collapsedPanels.history && collapsedPanels.color;
      // The default stack row is fixed pixels, so the group's height before any give is known
      // without reading the group itself, which the give changes.
      const stackRow = !customProSplit && defaultStackHeight !== null && !collapsedPanels.layers && !stackAll
        ? Math.max(defaultStackHeight, stackMinimum) : null;
      const groupHeight = stackRow === null ? group.clientHeight : dock.clientHeight - handle - stackRow;
      const panels = PRO_PANEL_DOCK_LOWER_PANEL_IDS.map(id => {
        const open = id === 'automation' ? !automationCollapsed : !collapsedPanels[id];
        const body = id === 'automation' ? null
          : panelHeaderRefs.current[id]?.closest('section')?.querySelector<HTMLElement>('[data-pro-dock-scroll]');
        const content = body ? Array.from(body.children).reduce((sum, child) => sum + child.getBoundingClientRect().height, 0) : 0;
        // Only content that has rendered says how much the panel needs.
        return { id, open, natural: content > 0 ? PRO_PANEL_DOCK_PANEL_HEADER_PX + content : undefined };
      });
      const next = proPanelDockRoom({ groupHeight, stackSlack: stackRow === null ? 0 : stackRow - Math.max(stackMinimum, layerFloorHeight, focus === 'properties' ? layerRowsHeight : 0),
        historySlack: stackRow === null || historyReserve === null ? 0 : Math.max(0, proPanelDockHistorySlack(historyRowHeight) - historyYield), panels, focus });
      for (const id of next?.collapse ?? []) {
        // Never close a panel the person opened in this very commit.
        if (id !== 'automation' && opened[id] && !collapsedPanels[id]) continue;
        if (id === 'automation') { setAutomationCollapsed(true); persistAutomationPanelCollapsed(true); } else if (!useEditorStore.getState().collapsedPanels[id]) togglePanel(id);
      }
      setRoom(previous => previous && next && JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => { live = false; observer.disconnect(); };
  }, [roomFocus, experienceMode, collapsedPanels, automationCollapsed, customProSplit, defaultStackHeight, layerRowsHeight, layerFloorHeight, stackMinimum, historyReserve, historyRowHeight, historyYield, togglePanel]);
  useLayoutEffect(() => {
    if (!room || !roomFocus) return;
    const viewport = proDockRef.current?.querySelector<HTMLElement>('[data-pro-dock-group="inspector"]');
    const section = roomFocus === 'automation' ? null : panelHeaderRefs.current[roomFocus]?.closest<HTMLElement>('section');
    if (!viewport || !section) return;
    // Everything open fits from the Inspector down; otherwise bring the opened panel into view,
    // once, unless a focus request scrolls instead. Opened by its own header, it moves only as far
    // as its bottom edge needs.
    const revealOnce = roomRevealRef.current, fromHeader = roomFromHeaderRef.current;
    roomRevealRef.current = false;
    roomFromHeaderRef.current = false;
    if (room.fits) viewport.scrollTop = 0;
    else if (revealOnce) revealProPanelDockTarget(viewport, section, 0);
    else if (fromHeader) viewport.scrollTop += Math.max(0, section.getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom);
  }, [room, roomFocus]);
  const foldKey = `${PANEL_DOCK_PANEL_IDS.map(id => Number(collapsedPanels[id])).join('')}:${String(automationCollapsed)}:${String(splitResets)}`;
  const ownStack = customProSplit || defaultStackHeight === null || collapsedPanels.layers
    ? null : Math.max(defaultStackHeight, stackMinimum) - (room?.stackGive ?? 0);
  const ownAdjust = room?.heights.properties;
  // Declared after the layout above has been measured, so it plans with this commit's sizes.
  const { room: adjustRoom, leave: leaveAdjust } = useAdjustRoom(proDockRef, ownStack !== null && adjustFit && experienceMode !== 'essentials' && !collapsedPanels.properties
    ? { ...adjustFit, stack: ownStack, below: ownAdjust === undefined ? 0 : Math.max(0, adjustFit.available - ownStack - ownAdjust) } : null, foldKey);
  const belowFolded = adjustRoom?.fold === true;
  const effectiveSplitPercent = Math.round(customProSplit ? proSplitPercent
    : adjustRoom && adjustFit ? adjustRoom.stack / adjustFit.available * 100 : defaultSplitPercent);
  const roomHeight = (id: ProPanelDockLowerPanelId) => room?.heights[id];
  const historyHeight = historyReserve === null ? undefined : historyReserve - (room?.historyGive ?? 0);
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
  const togglePanelHeader =
    (panel: keyof typeof collapsedPanels) =>
    (event: MouseEvent<HTMLButtonElement>) => {
      headerTogglePanelRef.current = panel;
      if (event.altKey) {
        setAutomationPanelCollapsed(true);
        focusPanel(panel);
        return;
      }

      togglePanel(panel);
    };
  const openPanelCount = (automationCollapsed ? 0 : 1) + visiblePanelDockPanelIds(experienceMode).filter(id => !collapsedPanels[id]).length;
  /** What Option-click on a header does, as a button; it leaves with its own press, so the header takes the focus. */
  const showOnlyPanel = (panel: PanelDockPanelId) => openPanelCount === 1 && !collapsedPanels[panel] ? undefined : () => {
    headerTogglePanelRef.current = panel;
    setAutomationPanelCollapsed(true);
    focusPanel(panel);
    panelHeaderRefs.current[panel]?.focus({ preventScroll: true });
  };
  const toggleAutomationPanel = useCallback(() =>
    setAutomationCollapsed((collapsed) => {
      const next = !collapsed;
      persistAutomationPanelCollapsed(next);
      return next;
    }), [setAutomationCollapsed]);
  const toggleAutomationPanelHeader = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.altKey) {
      // Automation is not a PanelDockPanelId, so `focusPanel` cannot reach it
      // and the shared header promise — "Option-click to show only this
      // panel" — used to do nothing on this one header. Collapse the eight
      // dock panels the way `focusPanel` would, then reveal this one.
      showOnlyAutomationPanel();
      return;
    }

    toggleAutomationPanel();
  };
  const showOnlyAutomationPanel = () => {
    setAllPanelsCollapsed(true);
    setAutomationPanelCollapsed(false);
  };
  const updateProSplitPercent = (percent: number) => {
    const next = clampProPanelDockSplitPercent(percent);
    setProSplitPercent(next);
    setCustomProSplit(true);
    persistProPanelDockSplitPercent(next);
  };
  // With a whole group folded its headers set the height, and there is nothing to divide.
  const upperFolded = collapsedPanels.layers && collapsedPanels.history && collapsedPanels.color;
  const lowerFolded = automationCollapsed && PRO_PANEL_DOCK_LOWER_PANEL_IDS.every(id => id === 'automation' || collapsedPanels[id]);
  const splitFixed = upperFolded || lowerFolded;
  // Double-click means "reset": forget the saved divider rather than saving the default as one.
  const resetProSplitPercent = () => {
    clearProPanelDockSplitPercent();
    setProSplitPercent(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT);
    setCustomProSplit(false);
    setSplitResets(count => count + 1);
  };
  const handleProSplitPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const dock = proDockRef.current;
    const handleHeight = event.currentTarget.getBoundingClientRect().height;
    const height = (dock?.getBoundingClientRect().height ?? 0) - handleHeight;

    if (height <= 0 || splitFixed || event.button !== 0) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    proSplitDragRef.current = {
      height,
      pointerId: event.pointerId,
      startPercent: ((dock?.querySelector('[data-pro-dock-group="stack"]')?.getBoundingClientRect().height ?? 0) / height) * 100,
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
    if (splitFixed) return;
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
        const viewport = dock?.querySelector<HTMLElement>(
          state.experienceMode === 'essentials' ? '[data-essential-panel-scroll="properties"]' : '[data-pro-dock-scroll="inspector"]',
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
          button.focus({ preventScroll: true });
          if (document.activeElement !== button) return false;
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
      const section = target.closest<HTMLElement>('section');
      const group = section?.parentElement;
      if (section && group?.dataset.proDockGroup === 'inspector') revealProPanelDockTarget(group, section, 0);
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

  const panelHeaderRef = (panel: PanelDockPanelId) => (element: HTMLButtonElement | null) => {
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

  return (
    <aside
      aria-label="Pro workspace panel dock"
      className="grid min-h-0 min-w-0 w-full overflow-hidden transition-none graphite-dock border-l border-strong bg-panel [--pro-dock-split-handle-size:12px] [@media(pointer:coarse)]:[--pro-dock-split-handle-size:44px]"
      data-experience-mode={experienceMode}
      data-pro-panel-dock="split"
      data-pro-dock-custom-split={customProSplit}
      id="editor-panel-dock"
      ref={proDockRef}
      tabIndex={-1}
      style={{
        // A collapsed section stays collapsed and claims nothing: the floor is
        // the layer *list's* floor, so it only applies while Layers is open. A
        // group whose panels are all collapsed is only header rows, so it takes
        // their height (`auto`) and the other group gets the rest.
        gridTemplateRows: upperFolded
          ? 'auto var(--pro-dock-split-handle-size) minmax(0, 1fr)'
          : lowerFolded
            // Its headers scroll before they take a layer row that was showing.
            ? `minmax(${!customProSplit && defaultStackHeight !== null && !collapsedPanels.layers ? Math.max(defaultStackHeight, stackMinimum) : 0}px, 1fr) var(--pro-dock-split-handle-size) minmax(0, auto)`
            : ownStack !== null
              ? `${adjustRoom?.stack ?? ownStack}px var(--pro-dock-split-handle-size) minmax(0, 1fr)`
            : `minmax(${
              (customProSplit ? Math.max(userStackMinimum, collapsedPanels.layers ? 0 : layerFloorHeight) : stackMinimum).toString() + 'px'
            }, ${proSplitPercent}fr) var(--pro-dock-split-handle-size) minmax(0, ${100 - proSplitPercent}fr)`,
      }}
    >
      <DockFoldMotion change={foldKey + (adjustRoom ? `:${String(adjustRoom.stack)}` : '')} of={proDockRef} />
      <ProDockGroup
        detail="Layers, History and Color stay visible while you use the Adjust panel"
        label={PRO_DOCK_UPPER_GROUP_LABEL}
        name="stack"
        paired={shortDock && (belowFolded || (collapsedPanels.history && collapsedPanels.color))}
        prioritizeAdjustment={prioritizeAdjustment}
      >
        <Panel
          badge={panelDockBadgeMeta('layers', badgeInput)}
          collapsed={collapsedPanels.layers}
          headerButtonRef={panelHeaderRef('layers')}
          leastHeight={customProSplit ? Math.max(PRO_PANEL_DOCK_LAYERS_MIN_PX, layerFloorHeight - (userStackMinimum - PRO_PANEL_DOCK_LAYERS_MIN_PX)) : undefined}
          onShowOnly={showOnlyPanel('layers')}
          onToggle={togglePanelHeader('layers')}
          title="Layers"
        >
          <FullResolutionEditControls><LayersPanel /></FullResolutionEditControls>
        </Panel>
        <Panel
          badge={panelDockBadgeMeta('history', badgeInput)}
          collapsed={collapsedPanels.history || colorPriority || belowFolded}
          headerButtonRef={panelHeaderRef('history')}
          onShowOnly={showOnlyPanel('history')}
          onToggle={event => {
            // Folded only while Adjust has the room: its header brings it back.
            if (belowFolded && !collapsedPanels.history && !colorPriority && !event.altKey) leaveAdjust();
            else if (colorPriority && !event.altKey) {
              headerTogglePanelRef.current = 'history';
              togglePanel('color');
              if (collapsedPanels.history) togglePanel('history');
            } else togglePanelHeader('history')(event);
          }}
          title="History"
          workingHeight={historyHeight}
        >
          <FullResolutionEditControls><HistoryPanel dockHeight={historyHeight} /></FullResolutionEditControls>
        </Panel>
        <Panel
          badge={panelDockBadgeMeta('color', badgeInput)}
          collapsed={collapsedPanels.color || belowFolded}
          headerButtonRef={panelHeaderRef('color')}
          onShowOnly={showOnlyPanel('color')}
          onToggle={event => { if (belowFolded && !collapsedPanels.color && !event.altKey) leaveAdjust(); else togglePanelHeader('color')(event); }}
          title="Color"
          workingHeight={customProSplit ? undefined : colorRoom}
        >
          <ColorPanel />
        </Panel>
      </ProDockGroup>
      <div className="h-full bg-app">
        <Tooltip
          content="Drag to resize. Double-click to reset."
          side="left"
        >
          <div
            aria-label={`Resize panel groups: ${effectiveSplitPercent}% ${PRO_DOCK_UPPER_GROUP_LABEL}; ${100 - effectiveSplitPercent}% ${PRO_DOCK_LOWER_GROUP_LABEL}`}
            aria-orientation="horizontal"
            aria-valuemax={PRO_PANEL_DOCK_MAX_SPLIT_PERCENT}
            aria-valuemin={PRO_PANEL_DOCK_MIN_SPLIT_PERCENT}
            aria-valuenow={effectiveSplitPercent}
            aria-valuetext={`${effectiveSplitPercent}% ${PRO_DOCK_UPPER_GROUP_LABEL}; ${100 - effectiveSplitPercent}% ${PRO_DOCK_LOWER_GROUP_LABEL}`}
            aria-disabled={splitFixed || undefined}
            className={clsx('group focus-ring relative z-10 mx-2 grid h-full touch-none place-items-center rounded', !splitFixed && 'cursor-row-resize')}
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
            {splitFixed ? null : <>
              <span aria-hidden="true" className="h-[3px] w-8 rounded-full bg-accent opacity-60 transition-opacity duration-[var(--mo-hover)] group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[dragging]:opacity-100" />
              {/* The whole seam lights: a hint under the pointer, full ink while it is held. */}
              <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 rounded-full bg-accent opacity-0 transition-opacity duration-[var(--mo-hover)] group-hover:opacity-40 group-focus-visible:opacity-40 group-data-[dragging]:!opacity-100" />
            </>}
          </div>
        </Tooltip>
      </div>
      <ProDockGroup
        detail="Settings for the selected layer, with other panels below"
        label={PRO_DOCK_LOWER_GROUP_LABEL}
        name="inspector"
        prioritizeAdjustment={prioritizeAdjustment}
      >
        <Panel
          badge={panelDockBadgeMeta('properties', badgeInput)}
          collapsed={collapsedPanels.properties}
          headerButtonRef={panelHeaderRef('properties')}
          onShowOnly={showOnlyPanel('properties')}
          onToggle={togglePanelHeader('properties')}
          title={PANEL_DOCK_PANEL_LABELS.properties}
          workingHeight={ownAdjust === undefined || !adjustRoom || ownStack === null ? ownAdjust : ownAdjust + ownStack - adjustRoom.stack}
        >
          <FullResolutionEditControls><AdjustPanel /></FullResolutionEditControls>
        </Panel>
        <Panel
          badge={{
            ariaLabel:
              automationRecipeCount.toString() +
              ' available automation ' +
              (automationRecipeCount === 1 ? 'recipe' : 'recipes'),
            // The number of recipes on offer, not of anything running, so the header does not print it.
            label: automationRecipeCount.toString(),
            tone: 'muted',
            tooltip:
              automationRecipeCount.toString() +
              ' automation ' +
              (automationRecipeCount === 1 ? 'recipe' : 'recipes') +
              ' for repeat design loops',
          }}
          collapsed={automationCollapsed}
          onShowOnly={openPanelCount === 1 && !automationCollapsed ? undefined : showOnlyAutomationPanel}
          onToggle={toggleAutomationPanelHeader}
          title="Automation"
          workingHeight={roomHeight('automation')}
        >
          <Suspense fallback={<WaitRows name="automation" rows={4} />}>
            <AutomationPanel />
          </Suspense>
        </Panel>
        <Panel
          badge={panelDockBadgeMeta('scopes', badgeInput)}
          collapsed={collapsedPanels.scopes}
          headerButtonRef={panelHeaderRef('scopes')}
          onShowOnly={showOnlyPanel('scopes')}
          onToggle={togglePanelHeader('scopes')}
          title="Scopes"
          workingHeight={roomHeight('scopes')}
        >
          <ScopesPanel />
        </Panel>
        <NavigatorDockPanel
          badgeInput={badgeInput}
          collapsed={collapsedPanels.navigator}
          headerButtonRef={panelHeaderRef('navigator')}
          onShowOnly={showOnlyPanel('navigator')}
          onToggle={togglePanelHeader('navigator')}
          workingHeight={roomHeight('navigator')}
        />
        <Panel
          badge={panelDockBadgeMeta('channels', badgeInput)}
          collapsed={collapsedPanels.channels}
          headerButtonRef={panelHeaderRef('channels')}
          onShowOnly={showOnlyPanel('channels')}
          onToggle={togglePanelHeader('channels')}
          title="Channels"
          workingHeight={roomHeight('channels')}
        >
          <FullResolutionEditControls><ChannelsPanel /></FullResolutionEditControls>
        </Panel>
        <Panel
          badge={{
            ariaLabel:
              projectCount === 1
                ? '1 saved project'
                : projectCount.toString() + ' saved projects',
            label: projectCount.toString(),
            tone: projectCount > 0 ? 'active' : 'muted',
            tooltip:
              (projectCount === 1
                ? '1 saved project'
                : projectCount.toString() + ' saved projects') +
              LIBRARY_STORAGE_COPY.dockFragment,
          }}
          collapsed={collapsedPanels.project}
          headerButtonRef={panelHeaderRef('project')}
          onShowOnly={showOnlyPanel('project')}
          onToggle={togglePanelHeader('project')}
          title="Project"
          workingHeight={roomHeight('project')}
        >
          <Suspense fallback={<WaitRows name="projects" rows={4} rowClassName="h-10" />}>
            <ProjectPanel />
          </Suspense>
        </Panel>
      </ProDockGroup>
    </aside>
  );
}

function NavigatorDockPanel({
  badgeInput,
  collapsed,
  headerButtonRef,
  onShowOnly,
  onToggle,
  scrollGroup,
  workingHeight,
}: {
  badgeInput: PanelDockBadgeInput;
  collapsed: boolean;
  headerButtonRef: Ref<HTMLButtonElement>;
  onShowOnly: (() => void) | undefined;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Set by `ProDockGroup` on its children; without it the collapsed panel shrinks to nothing under its neighbour. */
  scrollGroup?: 'stack' | 'inspector';
  workingHeight?: number;
}) {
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
  const badge = panelDockBadgeMeta('navigator', {
    ...badgeInput,
    navigatorCoverageLabel,
  });

  return (
    <Panel
      badge={badge}
      collapsed={collapsed}
      headerButtonRef={headerButtonRef}
      onShowOnly={onShowOnly}
      onToggle={onToggle}
      scrollGroup={scrollGroup}
      title="Navigator"
      workingHeight={workingHeight}
    >
      <NavigatorPanel />
    </Panel>
  );
}

function ProDockGroup({
  children,
  detail,
  label,
  name,
  paired = false,
  prioritizeAdjustment = false,
}: {
  children: ReactNode;
  detail: string;
  label: string;
  name: 'stack' | 'inspector';
  /** The second and third panels are headers only and share one row; a half has no room for its count. */
  paired?: boolean;
  prioritizeAdjustment?: boolean;
}) {
  const detailId = useId();
  return (
    <section
      aria-describedby={detailId}
      aria-label={label}
      className={clsx('flex min-h-0 min-w-0 w-full flex-col', name === 'inspector' ? 'overflow-y-auto overflow-x-hidden overscroll-contain' : 'overflow-hidden',
        name === 'inspector' && '[&>section:first-of-type]:shrink-0',
        paired && '[&>section+section]:!w-[calc(50%-2px)] [&>section+section_.numeric]:hidden [&>section:last-of-type]:!-mt-[33px] [&>section:last-of-type]:self-end')}
      data-adjustment-priority={prioritizeAdjustment || undefined}
      data-pro-dock-group={name}
      role="group"
    >
      <span className="sr-only" id={detailId}>{detail}</span>
      {Children.map(children, child => isValidElement<{ scrollGroup?: 'stack' | 'inspector' }>(child)
        ? cloneElement(child, { scrollGroup: name }) : child)}
    </section>
  );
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
      className="min-h-0 graphite-dock border-l border-strong bg-panel"
      data-essential-focus-dock="true"
      data-essential-panel={activePanel}
      data-experience-mode="essentials"
      // The same skip-link target as the Pro dock: only one of the two roots is
      // ever mounted, so "Skip to panels" resolves in both experience modes and
      // the id is never duplicated in the document.
      id="editor-panel-dock"
      tabIndex={-1}
    >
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
  const Icon = ESSENTIAL_PANEL_ICONS[panel];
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
