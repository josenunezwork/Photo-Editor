import * as ScrollArea from '@radix-ui/react-scroll-area';
import * as Tabs from '@radix-ui/react-tabs';
import { clsx } from 'clsx';
import { History as HistoryIcon, Layers3, Palette, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { useState, type MouseEvent } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { historyMemoryUsageMeta } from '@/lib/historySummary';
import { navigatorViewSummary } from '@/lib/navigator';
import {
  ESSENTIAL_PANEL_DOCK_PANEL_IDS,
  essentialPanelDockPanelLabel,
  isEssentialPanelDockPanelId,
  panelDockBadgeMeta,
  type EssentialPanelDockPanelId,
  type PanelDockBadgeInput,
  type PanelDockBadgeMeta,
} from '@/lib/panelDock';
import { ColorPanel } from '@/ui/panels/ColorPanel';
import { AutomationPanel } from '@/ui/panels/AutomationPanel';
import { HistoryPanel } from '@/ui/panels/HistoryPanel';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { NavigatorPanel } from '@/ui/panels/NavigatorPanel';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { ScopesPanel } from '@/ui/panels/ScopesPanel';
import { Panel, Tooltip } from '@/ui/primitives';
import { panelHeaderBadgeClassName } from '@/ui/primitives/Panel';

const ESSENTIAL_PANEL_ICONS: Record<EssentialPanelDockPanelId, LucideIcon> = {
  layers: Layers3,
  properties: SlidersHorizontal,
  history: HistoryIcon,
  color: Palette,
};

export function PanelDock() {
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const document = useEditorStore((state) => state.document);
  const history = useEditorStore((state) => state.history);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const viewport = useEditorStore((state) => state.viewport);
  const savedColors = useEditorStore((state) => state.savedColors);
  const recentColors = useEditorStore((state) => state.recentColors);
  const activeEssentialPanel = useEditorStore((state) => state.activeEssentialPanel);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const focusPanel = useEditorStore((state) => state.focusPanel);
  const togglePanel = useEditorStore((state) => state.togglePanel);
  const [automationCollapsed, setAutomationCollapsed] = useState(true);
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const visibleLayerCount = document?.layers.filter((layer) => layer.visible).length ?? 0;
  const hiddenLayerCount = document ? document.layers.length - visibleLayerCount : 0;
  const historyMemoryPercentLabel = historyMemoryUsageMeta(history).percentLabel;
  const navigatorCoverageLabel = document
    ? navigatorViewSummary(document.width, document.height, canvasSize.width, canvasSize.height, viewport).coverageLabel
    : null;
  const badgeInput: PanelDockBadgeInput = {
    activeLayerName: activeLayer?.name ?? null,
    effectCount: activeLayer?.effects.length ?? 0,
    hasDocument: document !== null,
    hiddenLayerCount,
    historyMemoryPercentLabel,
    historyRedoCount: history.redoStack.length,
    historyUndoCount: history.undoStack.length,
    layerCount: document?.layers.length ?? 0,
    navigatorCoverageLabel,
    recentColorCount: recentColors.length,
    savedColorCount: savedColors.length,
    styleCount: activeLayer?.styles.length ?? 0,
    visibleLayerCount,
  };
  const togglePanelHeader = (panel: keyof typeof collapsedPanels) => (event: MouseEvent<HTMLButtonElement>) => {
    if (event.altKey) {
      focusPanel(panel);
      return;
    }

    togglePanel(panel);
  };
  const toggleAutomationPanel = () => setAutomationCollapsed((collapsed) => !collapsed);

  if (experienceMode === 'essentials') {
    return (
      <EssentialsFocusDock
        activePanel={activeEssentialPanel}
        badgeInput={badgeInput}
        onPanelChange={(panel) => focusPanel(panel)}
      />
    );
  }

  return (
    <aside className="min-h-0 border-l border-strong bg-panel" data-experience-mode={experienceMode}>
      <ScrollArea.Root className="h-full">
        <ScrollArea.Viewport className="h-full w-full">
          <Panel badge={panelDockBadgeMeta('layers', badgeInput)} collapsed={collapsedPanels.layers} onToggle={togglePanelHeader('layers')} title="Layers">
            <LayersPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('properties', badgeInput)} collapsed={collapsedPanels.properties} onToggle={togglePanelHeader('properties')} title="Properties">
            <PropertiesPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('history', badgeInput)} collapsed={collapsedPanels.history} onToggle={togglePanelHeader('history')} title="History">
            <HistoryPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('color', badgeInput)} collapsed={collapsedPanels.color} onToggle={togglePanelHeader('color')} title="Color">
            <ColorPanel />
          </Panel>
          {experienceMode === 'pro' ? (
            <>
              <Panel
                badge={{
                  ariaLabel: 'Five built-in automation recipes',
                  label: '5',
                  tone: 'active',
                  tooltip: 'Five built-in automation recipes for repeat design loops',
                }}
                collapsed={automationCollapsed}
                onToggle={toggleAutomationPanel}
                title="Automation"
              >
                <AutomationPanel />
              </Panel>
              <Panel badge={panelDockBadgeMeta('scopes', badgeInput)} collapsed={collapsedPanels.scopes} onToggle={togglePanelHeader('scopes')} title="Scopes">
                <ScopesPanel />
              </Panel>
              <Panel badge={panelDockBadgeMeta('navigator', badgeInput)} collapsed={collapsedPanels.navigator} onToggle={togglePanelHeader('navigator')} title="Navigator">
                <NavigatorPanel />
              </Panel>
            </>
          ) : null}
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="flex w-2.5 touch-none select-none bg-panel p-0.5" orientation="vertical">
          <ScrollArea.Thumb className="relative flex-1 rounded-full bg-hover" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
    </aside>
  );
}

interface EssentialsFocusDockProps {
  activePanel: EssentialPanelDockPanelId;
  badgeInput: PanelDockBadgeInput;
  onPanelChange: (panel: EssentialPanelDockPanelId) => void;
}

function EssentialsFocusDock({ activePanel, badgeInput, onPanelChange }: EssentialsFocusDockProps) {
  const activeBadge = panelDockBadgeMeta(activePanel, badgeInput);

  return (
    <aside
      className="min-h-0 border-l border-strong bg-panel"
      data-essential-focus-dock="true"
      data-essential-panel={activePanel}
      data-experience-mode="essentials"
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
        <div className="border-b border-strong bg-panel-raised px-2 pb-2 pt-1.5">
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Focus dock</span>
            <span className="text-[10px] text-secondary">Arrow keys switch panels</span>
          </div>
          <Tabs.List
            aria-label="Essentials panels"
            className="grid grid-cols-4 gap-1 rounded-md border border-border bg-input p-1"
          >
            {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map((panel) => (
              <EssentialPanelTab
                badge={panelDockBadgeMeta(panel, badgeInput)}
                key={panel}
                panel={panel}
              />
            ))}
          </Tabs.List>
        </div>

        <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-panel-raised px-3">
          <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-primary">
            {essentialPanelDockPanelLabel(activePanel)}
          </span>
          <Tooltip content={activeBadge.tooltip} side="left">
            <span aria-label={activeBadge.ariaLabel} className={panelHeaderBadgeClassName(activeBadge.tone)}>
              {activeBadge.label}
            </span>
          </Tooltip>
        </header>

        <div className="min-h-0 flex-1">
          {ESSENTIAL_PANEL_DOCK_PANEL_IDS.map((panel) => (
            <Tabs.Content
              className="focus-ring h-full min-h-0 data-[state=inactive]:hidden"
              data-essential-panel-content={panel}
              forceMount
              key={panel}
              value={panel}
            >
              <ScrollArea.Root className="h-full">
                <ScrollArea.Viewport className="h-full w-full" data-essential-panel-scroll={panel}>
                  <EssentialPanelContent active={panel === activePanel} panel={panel} />
                </ScrollArea.Viewport>
                <ScrollArea.Scrollbar className="flex w-2.5 touch-none select-none bg-panel p-0.5" orientation="vertical">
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

function EssentialPanelTab({ badge, panel }: { badge: PanelDockBadgeMeta; panel: EssentialPanelDockPanelId }) {
  const Icon = ESSENTIAL_PANEL_ICONS[panel];
  const label = essentialPanelDockPanelLabel(panel);

  return (
    <Tooltip
      content={label + ' · ' + badge.tooltip}
      side="left"
    >
      <Tabs.Trigger
        aria-label={label + ' panel. ' + badge.ariaLabel}
        className={clsx(
          'focus-ring group relative flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded border border-transparent px-1 text-[10px] font-medium text-secondary transition-colors duration-150 ease-pro',
          'hover:border-border hover:bg-hover hover:text-primary',
          'data-[state=active]:border-accent-muted data-[state=active]:bg-accent-muted/50 data-[state=active]:text-primary',
        )}
        data-essential-panel-tab={panel}
        value={panel}
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
        <span className="max-w-full truncate">{label}</span>
        <span
          aria-hidden="true"
          className="numeric absolute right-0.5 top-0.5 max-w-[30px] truncate rounded bg-panel px-1 text-[8px] leading-3 text-muted group-data-[state=active]:bg-accent-muted group-data-[state=active]:text-primary"
        >
          {badge.label}
        </span>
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
    return <HistoryPanel />;
  }

  return <ColorPanel />;
}
