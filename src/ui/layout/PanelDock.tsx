import * as ScrollArea from '@radix-ui/react-scroll-area';

import { useEditorStore } from '@/state/editorStore';
import { ColorPanel } from '@/ui/panels/ColorPanel';
import { HistoryPanel } from '@/ui/panels/HistoryPanel';
import { LayersPanel } from '@/ui/panels/LayersPanel';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { Panel } from '@/ui/primitives';

export function PanelDock() {
  const collapsedPanels = useEditorStore((state) => state.collapsedPanels);
  const togglePanel = useEditorStore((state) => state.togglePanel);

  return (
    <aside className="min-h-0 border-l border-strong bg-panel">
      <ScrollArea.Root className="h-full">
        <ScrollArea.Viewport className="h-full w-full">
          <Panel collapsed={collapsedPanels.layers} onToggle={() => togglePanel('layers')} title="Layers">
            <LayersPanel />
          </Panel>
          <Panel collapsed={collapsedPanels.properties} onToggle={() => togglePanel('properties')} title="Properties">
            <PropertiesPanel />
          </Panel>
          <Panel collapsed={collapsedPanels.history} onToggle={() => togglePanel('history')} title="History">
            <HistoryPanel />
          </Panel>
          <Panel collapsed={collapsedPanels.color} onToggle={() => togglePanel('color')} title="Color">
            <ColorPanel />
          </Panel>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="flex w-2.5 touch-none select-none bg-panel p-0.5" orientation="vertical">
          <ScrollArea.Thumb className="relative flex-1 rounded-full bg-hover" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
    </aside>
  );
}

