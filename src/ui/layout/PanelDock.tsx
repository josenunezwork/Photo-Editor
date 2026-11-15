import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { revealProPanelDockTarget } from './proPanelDockReveal';
import * as ScrollArea from '@radix-ui/react-scroll-area';
import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';
import * as Tabs from '@radix-ui/react-tabs';
import { clsx } from 'clsx';
import {
  History as HistoryIcon,
  Layers3,
  Palette,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type Ref,
  type ReactNode,
} from 'react';

import { activeLayerOf } from '@/model/Layer';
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
  PANEL_DOCK_AUXILIARY_RESET_EVENT,
  PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT,
  PRO_PANEL_DOCK_KEYBOARD_LARGE_STEP,
  PRO_PANEL_DOCK_KEYBOARD_STEP,
  PRO_PANEL_DOCK_MAX_SPLIT_PERCENT,
  PRO_PANEL_DOCK_MIN_SPLIT_PERCENT,
  clampProPanelDockSplitPercent,
  defaultProPanelDockStackHeight,
  hasSavedProPanelDockSplit,
  essentialPanelDockPanelLabel,
  isAutomationPanelCommandEventDetail,
  isEssentialPanelDockPanelId,
  loadAutomationPanelCollapsed,
  loadProPanelDockSplitPercent,
  panelDockBadgeMeta,
  panelDockBadgeShowsLabel,
  persistAutomationPanelCollapsed,
  persistProPanelDockSplitPercent,
  visiblePanelDockPanelIds,
  type EssentialPanelDockPanelId,
  type PanelDockBadgeInput,
  type PanelDockBadgeMeta,
  type PanelDockPanelId,
} from '@/lib/shell/panelDock';
import { ColorPanel } from '@/ui/panels/ColorPanel';
import { HistoryPanel } from '@/ui/panels/HistoryPanel';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { NavigatorPanel } from '@/ui/panels/NavigatorPanel';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { channelBadgeLabel } from '@/lib/shell/channelsMeta';
import { ChannelsPanel } from '@/ui/panels/ChannelsPanel';
import { ScopesPanel } from '@/ui/panels/ScopesPanel';
import { Panel, Tooltip } from '@/ui/primitives';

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

// Fallback shown while the AutomationPanel chunk loads. It matches the panel body's
// padding/typography so there is no layout shift that could disturb screenshots or
// selector timing in the Playwright canary suite.
function AutomationPanelPending() {
  return (
    <div
      className="space-y-3 p-3 text-[12px] text-secondary"
      data-automation-panel-pending="true"
    >
      <p aria-live="polite" role="status">
        Loading automation…
      </p>
    </div>
  );
}

// Fixed-size fallback for the lazy ProjectPanel chunk; mirrors AutomationPanelPending.
function ProjectPanelPending() {
  return (
    <div
      className="space-y-3 p-3 text-[12px] text-secondary"
      data-project-panel-pending="true"
    >
      <p aria-live="polite" role="status">
        Loading projects…
      </p>
    </div>
  );
}

const ESSENTIAL_PANEL_ICONS: Record<EssentialPanelDockPanelId, LucideIcon> = {
  layers: Layers3,
  properties: SlidersHorizontal,
  history: HistoryIcon,
  color: Palette,
};

// Saved divider positions retain the existing two-row floor and Inspector cap.
// The default instead measures its chrome and row height before rounding the stack.
const PRO_DOCK_LAYER_ROW_PX = 53;
const PRO_DOCK_LAYER_ROW_FLOOR = 2;
const PRO_DOCK_STACK_CHROME_PX = 208;
const PRO_DOCK_STACK_FLOOR_PX =
  PRO_DOCK_STACK_CHROME_PX + PRO_DOCK_LAYER_ROW_FLOOR * PRO_DOCK_LAYER_ROW_PX;
// …and the floor never takes the Inspector group below 40% of the dock.
// `max(0px, …)` keeps the track valid on a dock too short for any floor.
const PRO_DOCK_STACK_MIN_TRACK = `max(0px, min(${PRO_DOCK_STACK_FLOOR_PX}px, 60% - var(--pro-dock-split-handle-size)))`;

function canFocusPanelDockTarget(target: HTMLButtonElement | null | undefined): target is HTMLButtonElement {
  return Boolean(
    target
    && target.isConnected
    && !target.closest('[aria-hidden="true"], [hidden], [inert]'),
  );
}

export function PanelDock({
  consumeAutomationShow,
  automationShowSurface,
}: {
  consumeAutomationShow?: (surface: 'wide' | 'narrow') => boolean;
  automationShowSurface?: 'wide' | 'narrow';
}) {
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
  const historyMemoryPercentLabel = useEditorStore(
    (state) =>
      historyMemoryUsageMeta(
        state.history,
        state.historyThumbnailCache.memoryBytes,
      ).percentLabel,
  );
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
  const [defaultStackHeight, setDefaultStackHeight] = useState<number | null>(null);
  const [defaultSplitPercent, setDefaultSplitPercent] = useState(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT);
  const effectiveSplitPercent = customProSplit ? proSplitPercent : defaultSplitPercent;
  const proDockRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const dock = proDockRef.current;
    if (!dock || customProSplit || collapsedPanels.layers) return;
    const measure = () => {
      const list = dock.querySelector<HTMLElement>('[role="treegrid"][aria-label="Layers"]');
      const row = list?.querySelector<HTMLElement>('[data-layer-id]');
      const panel = list?.closest<HTMLElement>('[data-layer-search-query]');
      const footer = panel?.querySelector<HTMLElement>('.sticky.bottom-0');
      const viewport = list?.closest<HTMLElement>('[data-pro-dock-scroll]');
      if (!list || !row || !panel || !footer || !viewport) return;
      const listBox = list.closest('[data-layer-list-scroll]')?.parentElement ?? list.parentElement!;
      const chrome = listBox.getBoundingClientRect().top + 1 - dock.getBoundingClientRect().top
        + viewport.scrollTop + footer.getBoundingClientRect().height
        + parseFloat(getComputedStyle(panel).rowGap) + 1;
      const handle = dock.querySelector<HTMLElement>('[data-pro-dock-split-handle]')?.getBoundingClientRect().height ?? 24;
      const rowHeight = row.getBoundingClientRect().height;
      const height = defaultProPanelDockStackHeight(dock.clientHeight, handle, chrome, rowHeight, layerCount);
      setDefaultStackHeight(height);
      setDefaultSplitPercent(clampProPanelDockSplitPercent(height / (dock.clientHeight - handle) * 100));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    const panel = dock.querySelector<HTMLElement>('[data-layer-search-query]');
    if (panel) observer.observe(panel);
    return () => observer.disconnect();
  }, [customProSplit, experienceMode, collapsedPanels.layers, hasDocument, layerCount, activeLayerId]);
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
    if (viewport && editor) revealProPanelDockTarget(viewport, editor);
  }, [customProSplit, experienceMode, collapsedPanels.properties, activeLayerId, selectedEffectId, activeLayerEffectCount, defaultStackHeight]);
  const panelHeaderRefs = useRef<Partial<Record<PanelDockPanelId, HTMLButtonElement | null>>>({});
  const essentialPanelTabRefs = useRef<Partial<Record<EssentialPanelDockPanelId, HTMLButtonElement | null>>>({});
  const proSplitDragRef = useRef<{
    height: number;
    pointerId: number;
    startPercent: number;
    startY: number;
  } | null>(null);
  const hiddenLayerCount = hasDocument ? layerCount - visibleLayerCount : 0;
  const channelView = useEditorStore((state) => state.channelView);
  const channelTarget = useEditorStore((state) => state.channelTarget);
  const badgeInput: PanelDockBadgeInput = {
    activeLayerKind,
    activeLayerName,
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
      if (event.altKey) {
        setAutomationPanelCollapsed(true);
        focusPanel(panel);
        return;
      }

      togglePanel(panel);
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
      setAllPanelsCollapsed(true);
      setAutomationPanelCollapsed(false);
      return;
    }

    toggleAutomationPanel();
  };
  const updateProSplitPercent = (percent: number) => {
    const next = clampProPanelDockSplitPercent(percent);
    setProSplitPercent(next);
    setCustomProSplit(true);
    persistProPanelDockSplitPercent(next);
  };
  const handleProSplitPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const dock = proDockRef.current;
    const handleHeight = event.currentTarget.getBoundingClientRect().height;
    const height = (dock?.getBoundingClientRect().height ?? 0) - handleHeight;

    if (height <= 0) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    proSplitDragRef.current = {
      height,
      pointerId: event.pointerId,
      startPercent: ((dock?.querySelector('[data-pro-dock-group="stack"]')?.getBoundingClientRect().height ?? 0) / height) * 100,
      startY: event.clientY,
    };
    event.preventDefault();
  };
  const handleProSplitPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = proSplitDragRef.current;

    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    updateProSplitPercent(
      drag.startPercent + ((event.clientY - drag.startY) / drag.height) * 100,
    );
  };
  const endProSplitPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    proSplitDragRef.current = null;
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

      if (!canFocusPanelDockTarget(target)) {
        return false;
      }

      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'nearest' });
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
      className="grid min-h-0 min-w-0 w-full overflow-hidden graphite-dock border-l border-strong bg-panel [--pro-dock-split-handle-size:24px] [@media(pointer:coarse)]:[--pro-dock-split-handle-size:44px]"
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
        gridTemplateRows: collapsedPanels.layers && collapsedPanels.history && collapsedPanels.color
          ? 'auto var(--pro-dock-split-handle-size) minmax(0, 1fr)'
          : collapsedPanels.properties && automationCollapsed && collapsedPanels.scopes
            && collapsedPanels.navigator && collapsedPanels.channels && collapsedPanels.project
            ? 'minmax(0, 1fr) var(--pro-dock-split-handle-size) auto'
            : !customProSplit && defaultStackHeight !== null && !collapsedPanels.layers
              ? `${defaultStackHeight}px var(--pro-dock-split-handle-size) minmax(0, 1fr)`
            : `minmax(${
              collapsedPanels.layers ? '0px' : PRO_DOCK_STACK_MIN_TRACK
            }, ${proSplitPercent}fr) var(--pro-dock-split-handle-size) minmax(0, ${100 - proSplitPercent}fr)`,
      }}
    >
      <ProDockGroup
        detail="Keep Layers visible while you tune the Inspector"
        label="Stack, history & color"
        name="stack"
      >
        <Panel
          badge={panelDockBadgeMeta('layers', badgeInput)}
          collapsed={collapsedPanels.layers}
          headerButtonRef={panelHeaderRef('layers')}
          onToggle={togglePanelHeader('layers')}
          title="Layers"
        >
          <LayersPanel />
        </Panel>
        <Panel
          badge={panelDockBadgeMeta('history', badgeInput)}
          collapsed={collapsedPanels.history}
          headerButtonRef={panelHeaderRef('history')}
          onToggle={togglePanelHeader('history')}
          title="History"
        >
          <HistoryPanel />
        </Panel>
        <Panel
          badge={panelDockBadgeMeta('color', badgeInput)}
          collapsed={collapsedPanels.color}
          headerButtonRef={panelHeaderRef('color')}
          onToggle={togglePanelHeader('color')}
          title="Color"
        >
          <ColorPanel />
        </Panel>
      </ProDockGroup>
      <div className="relative h-full">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 graphite-dock-divider border-y border-strong bg-panel-raised"
        />
        <Tooltip
          content="Drag to resize the two Pro dock groups. Arrow keys adjust the split."
          side="left"
        >
          <div
            aria-label={`Resize Pro dock groups, ${effectiveSplitPercent}% stack and ${100 - effectiveSplitPercent}% Inspector`}
            aria-orientation="horizontal"
            aria-valuemax={PRO_PANEL_DOCK_MAX_SPLIT_PERCENT}
            aria-valuemin={PRO_PANEL_DOCK_MIN_SPLIT_PERCENT}
            aria-valuenow={effectiveSplitPercent}
            aria-valuetext={`${effectiveSplitPercent}% stack and history, ${100 - effectiveSplitPercent}% Inspector and precision`}
            className="group focus-ring relative z-10 mx-3 grid h-full touch-none cursor-row-resize place-items-center transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
            data-pro-dock-split-handle="true"
            // The mirror of the dock width handle's gap (see AppShell.tsx). This
            // one owns ArrowUp/ArrowDown/Home/End, so its *horizontal* arrows fell
            // through to the canvas's window-level Move-tool nudge: focusing this
            // separator and pressing ArrowLeft moved the active layer (measured:
            // x 0 -> -1) while correctly leaving the split alone.
            // Inset horizontally so its 24x24 target spacing clears the vertical dock resize handle.
            data-automation-workspace-host="true"
            onDoubleClick={() =>
              updateProSplitPercent(PRO_PANEL_DOCK_DEFAULT_SPLIT_PERCENT)
            }
            onKeyDown={handleProSplitKeyDown}
            onPointerCancel={endProSplitPointer}
            onPointerDown={handleProSplitPointerDown}
            onPointerMove={handleProSplitPointerMove}
            onPointerUp={endProSplitPointer}
            role="separator"
            tabIndex={0}
          >
            <span
              aria-hidden="true"
              className="h-0.5 w-10 rounded-full bg-border transition-colors duration-150 ease-pro group-hover:bg-accent group-focus:bg-accent"
            />
          </div>
        </Tooltip>
      </div>
      <ProDockGroup
        detail="Selected-layer controls first; specialist panels stay nearby"
        label="Inspector & precision"
        name="inspector"
      >
        <Panel
          badge={panelDockBadgeMeta('properties', badgeInput)}
          collapsed={collapsedPanels.properties}
          headerButtonRef={panelHeaderRef('properties')}
          onToggle={togglePanelHeader('properties')}
          title="Inspector"
        >
          <PropertiesPanel />
        </Panel>
        <Panel
          badge={{
            ariaLabel:
              automationRecipeCount.toString() +
              ' available automation ' +
              (automationRecipeCount === 1 ? 'recipe' : 'recipes'),
            label: automationRecipeCount.toString(),
            tone: 'active',
            tooltip:
              automationRecipeCount.toString() +
              ' automation ' +
              (automationRecipeCount === 1 ? 'recipe' : 'recipes') +
              ' for repeat design loops',
          }}
          collapsed={automationCollapsed}
          onToggle={toggleAutomationPanelHeader}
          title="Automation"
        >
          <Suspense fallback={<AutomationPanelPending />}>
            <AutomationPanel />
          </Suspense>
        </Panel>
        <Panel
          badge={panelDockBadgeMeta('scopes', badgeInput)}
          collapsed={collapsedPanels.scopes}
          headerButtonRef={panelHeaderRef('scopes')}
          onToggle={togglePanelHeader('scopes')}
          title="Scopes"
        >
          <ScopesPanel />
        </Panel>
        <NavigatorDockPanel
          badgeInput={badgeInput}
          collapsed={collapsedPanels.navigator}
          headerButtonRef={panelHeaderRef('navigator')}
          onToggle={togglePanelHeader('navigator')}
        />
        <Panel
          badge={panelDockBadgeMeta('channels', badgeInput)}
          collapsed={collapsedPanels.channels}
          headerButtonRef={panelHeaderRef('channels')}
          onToggle={togglePanelHeader('channels')}
          title="Channels"
        >
          <ChannelsPanel />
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
          onToggle={togglePanelHeader('project')}
          title="Project"
        >
          <Suspense fallback={<ProjectPanelPending />}>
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
  onToggle,
}: {
  badgeInput: PanelDockBadgeInput;
  collapsed: boolean;
  headerButtonRef: Ref<HTMLButtonElement>;
  onToggle: (event: MouseEvent<HTMLButtonElement>) => void;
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
      onToggle={onToggle}
      title="Navigator"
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
}: {
  children: ReactNode;
  detail: string;
  label: string;
  name: 'stack' | 'inspector';
}) {
  const detailId = useId();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const expandedRef = useRef(new Set<string>());
  const mountedRef = useRef(false);
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const headers = [...viewport.querySelectorAll<HTMLButtonElement>(':scope > div > section > header button[aria-expanded="true"]')];
    const expanded = new Set(headers.map(header => header.getAttribute('aria-controls')!));
    const opened = headers.find(header => !expandedRef.current.has(header.getAttribute('aria-controls')!));
    const mounted = mountedRef.current;
    mountedRef.current = true;
    expandedRef.current = expanded;
    const section = opened?.closest('section');
    // History reveals its exact current row; other disclosures reveal their first controls.
    if (mounted && section && !section.querySelector('[aria-label="History timeline"]')) {
      const body = section.querySelector<HTMLElement>(':scope > div');
      if (body) revealProPanelDockTarget(viewport, body);
    }
  }, [children]);
  return (
    <section
      aria-describedby={detailId}
      aria-label={label}
      className="flex min-h-0 min-w-0 w-full flex-col overflow-hidden"
      data-pro-dock-group={name}
      role="group"
    >
      {/*
        The group's label used to be a 28px header row of its own, in the one
        dock whose Layers list is starved (see PRO_DOCK_STACK_CHROME_PX): at
        1280x720 it left room for one whole layer row. Each panel header already
        says what the group holds, and the split handle's value text names both
        groups, so the label is now the group's accessible name and its blurb
        the description, with no visible row.
      */}
      <span className="sr-only" id={detailId}>{detail}</span>
      {/*
        `type="auto"` rather than Radix's default `type="hover"`: this group
        always overflows (the Layers list is unbounded, and the Inspector group
        ships five collapsed panels below an expanded Inspector), and a bar that
        appears only under a pointer tells a touch user nothing at all. The
        scrollbar is absolutely positioned over the viewport, so the 288px
        column keeps its full content width.
      */}
      <ScrollArea.Root className="min-h-0 min-w-0 w-full flex-1 overflow-hidden" type="auto">
        {/*
          `scroll-pt-9` matches `PanelHeader`'s `h-9` (36px, border-box, so the
          `border-b` is inside it). Without it, a control focused low in a panel
          is scrolled to the very top of this viewport and parks UNDER the
          sticky header the round-3 change put there — WCAG 2.2 SC 2.4.11 Focus
          Not Obscured (Minimum), an AA criterion. Scroll padding changes only
          where the browser chooses to stop; no layout, colour or token moves.
        */}
        <ScrollArea.Viewport
          className="h-full min-w-0 w-full scroll-pt-9 [&>div]:!block [&>div]:min-w-0 [&>div]:w-full"
          data-pro-dock-scroll={name}
          ref={viewportRef}
        >
          {children}
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar
          className="flex w-2.5 touch-none select-none bg-panel p-0.5"
          orientation="vertical"
        >
          <ScrollArea.Thumb className="relative flex-1 rounded-full bg-hover" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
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
        <div className="graphite-dock-divider border-b border-strong bg-panel-raised px-2 pb-2 pt-1.5">
          {/*
            The tab strip already says "Focus dock" by being one, and the
            keyboard affordance is the only part of that row worth keeping. It
            stays in the accessibility tree; the ~20px it used to take, and the
            ~36px of the header that repeated the active tab's own label and
            badge, go back to the panel body — a full extra Layers row.
          */}
          <span className="sr-only" id={panelHintId}>Arrow keys switch panels</span>
          <Tabs.List
            aria-describedby={panelHintId}
            aria-label="Essentials panels"
            className="grid grid-cols-4 gap-1 rounded border border-border bg-input p-1"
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
        </div>

        <div className="min-h-0 flex-1">
          {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map((panel) => (
            <Tabs.Content
              className="focus-ring h-full min-h-0 data-[state=inactive]:hidden"
              data-essential-panel-content={panel}
              forceMount
              key={panel}
              value={panel}
            >
              <ScrollArea.Root className="h-full" type="auto">
                <ScrollArea.Viewport
                  className="h-full min-w-0 w-full [&>div]:!block [&>div]:min-w-0 [&>div]:w-full"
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
                  <ScrollArea.Thumb className="relative flex-1 rounded-full bg-hover" />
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
          'focus-ring group relative flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded border border-transparent px-1 text-[10px] font-medium text-secondary transition-colors duration-150 ease-pro',
          'hover:border-border hover:bg-hover hover:text-primary',
          // Tinted rather than the full `bg-accent-muted` the rest of the app
          // uses for an active chip: the count badge below is itself
          // `bg-accent-muted` when active, and the two must not merge.
          'data-[state=active]:border-accent-muted data-[state=active]:bg-accent-surface-strong data-[state=active]:text-primary',
        )}
        data-essential-panel-tab={panel}
        ref={panelTabRef}
        value={panel}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
        <span className="max-w-full truncate">{label}</span>
        {panelDockBadgeShowsLabel(badge) ? (
          <span
            aria-hidden="true"
            className="numeric absolute right-0.5 top-0.5 max-w-[30px] truncate rounded bg-panel px-1 text-[8px] leading-3 text-muted group-data-[state=active]:bg-accent-muted group-data-[state=active]:text-primary"
          >
            {badge.label}
          </span>
        ) : null}
      </Tabs.Trigger>
    </Tooltip>
  );
}

function EssentialPanelContent({
  active,
  panel,
}: {
  active: boolean;
  panel: EssentialPanelDockPanelId;
}) {
  if (panel === 'layers') {
    return <LayersPanel />;
  }

  if (panel === 'properties') {
    return <PropertiesPanel active={active} />;
  }

  if (panel === 'history') {
    return <HistoryPanel active={active} />;
  }

  return <ColorPanel />;
}
