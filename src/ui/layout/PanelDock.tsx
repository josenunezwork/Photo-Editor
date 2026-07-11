import * as ScrollArea from '@radix-ui/react-scroll-area';
import { useState, type MouseEvent } from 'react';

import { useEditorStore } from '@/state/editorStore';
import { historyMemoryUsageMeta } from '@/lib/historySummary';
import { navigatorViewSummary } from '@/lib/navigator';
import { panelDockBadgeMeta } from '@/lib/panelDock';
import { ColorPanel } from '@/ui/panels/ColorPanel';
import { AutomationPanel } from '@/ui/panels/AutomationPanel';
import { HistoryPanel } from '@/ui/panels/HistoryPanel';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { NavigatorPanel } from '@/ui/panels/NavigatorPanel';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { ScopesPanel } from '@/ui/panels/ScopesPanel';
import { Panel } from '@/ui/primitives';

export function PanelDock() {
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const document = useEditorStore((state) => state.document);
  const history = useEditorStore((state) => state.history);
  const canvasSize = useEditorStore((state) => state.canvasSize);
  const viewport = useEditorStore((state) => state.viewport);
  const savedColors = useEditorStore((state) => state.savedColors);
  const recentColors = useEditorStore((state) => state.recentColors);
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
  const badgeInput = {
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
