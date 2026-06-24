import * as ScrollArea from '@radix-ui/react-scroll-area';

import { useEditorStore } from '@/state/editorStore';
import { panelDockBadgeMeta } from '@/lib/panelDock';
import { ColorPanel } from '@/ui/panels/ColorPanel';
import { HistoryPanel } from '@/ui/panels/HistoryPanel';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { NavigatorPanel } from '@/ui/panels/NavigatorPanel';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { ScopesPanel } from '@/ui/panels/ScopesPanel';
import { Panel } from '@/ui/primitives';

export function PanelDock() {
  const document = useEditorStore((state) => state.document);
  const history = useEditorStore((state) => state.history);
  const savedColors = useEditorStore((state) => state.savedColors);
  const recentColors = useEditorStore((state) => state.recentColors);
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const togglePanel = useEditorStore((state) => state.togglePanel);
  const activeLayer = document?.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
  const badgeInput = {
    activeLayerName: activeLayer?.name ?? null,
    effectCount: activeLayer?.effects.length ?? 0,
    hasDocument: document !== null,
    historyRedoCount: history.redoStack.length,
    historyUndoCount: history.undoStack.length,
    layerCount: document?.layers.length ?? 0,
    recentColorCount: recentColors.length,
    savedColorCount: savedColors.length,
  };

  return (
    <aside className="min-h-0 border-l border-strong bg-panel">
      <ScrollArea.Root className="h-full">
        <ScrollArea.Viewport className="h-full w-full">
          <Panel badge={panelDockBadgeMeta('layers', badgeInput)} collapsed={collapsedPanels.layers} onToggle={() => togglePanel('layers')} title="Layers">
            <LayersPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('properties', badgeInput)} collapsed={collapsedPanels.properties} onToggle={() => togglePanel('properties')} title="Properties">
            <PropertiesPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('history', badgeInput)} collapsed={collapsedPanels.history} onToggle={() => togglePanel('history')} title="History">
            <HistoryPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('color', badgeInput)} collapsed={collapsedPanels.color} onToggle={() => togglePanel('color')} title="Color">
            <ColorPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('scopes', badgeInput)} collapsed={collapsedPanels.scopes} onToggle={() => togglePanel('scopes')} title="Scopes">
            <ScopesPanel />
          </Panel>
          <Panel badge={panelDockBadgeMeta('navigator', badgeInput)} collapsed={collapsedPanels.navigator} onToggle={() => togglePanel('navigator')} title="Navigator">
            <NavigatorPanel />
          </Panel>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="flex w-2.5 touch-none select-none bg-panel p-0.5" orientation="vertical">
          <ScrollArea.Thumb className="relative flex-1 rounded-full bg-hover" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
    </aside>
  );
}
