import { PanelsLeftRight } from 'lucide-react';

import { CanvasView } from '@/ui/canvas/CanvasView';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PanelDock } from '@/ui/layout/PanelDock';
import { MenuBar } from '@/ui/layout/MenuBar';
import { StatusBar } from '@/ui/layout/StatusBar';
import { Toolbar } from '@/ui/layout/Toolbar';
import { ToolOptionsBar } from '@/ui/layout/ToolOptionsBar';
import { IconButton, Tooltip, TooltipProvider } from '@/ui/primitives';
import { panelDockRestoreLabel, panelDockRestoreTooltip } from '@/lib/panelDock';
import { useEditorStore } from '@/state/editorStore';

export function AppShell() {
  const showPanels = useEditorStore((state) => state.showPanels);
  const togglePanels = useEditorStore((state) => state.togglePanels);

  return (
    <CanvasActionsProvider>
      <TooltipProvider>
        <div
          className="app-chrome grid h-full w-full overflow-hidden bg-app text-primary"
          style={{ gridTemplateRows: 'var(--topbar-h) var(--optionsbar-h) minmax(0, 1fr) var(--statusbar-h)' }}
        >
          <MenuBar />
          <ToolOptionsBar />
          <main
            className="relative grid min-h-0 border-y border-strong"
            style={{ gridTemplateColumns: showPanels ? 'var(--toolbar-w) minmax(0, 1fr) var(--panel-w)' : 'var(--toolbar-w) minmax(0, 1fr) 0px' }}
          >
            <Toolbar />
            <CanvasView />
            {showPanels ? <PanelDock /> : <PanelDockRestoreButton onClick={togglePanels} />}
          </main>
          <StatusBar />
        </div>
      </TooltipProvider>
    </CanvasActionsProvider>
  );
}

function PanelDockRestoreButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="absolute right-2 top-3 z-30">
      <Tooltip content={panelDockRestoreTooltip()} side="left">
        <IconButton
          className="border-border bg-panel/95 shadow-xl shadow-black/20 backdrop-blur-sm"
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
