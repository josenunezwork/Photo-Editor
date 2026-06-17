import { CanvasView } from '@/ui/canvas/CanvasView';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PanelDock } from '@/ui/layout/PanelDock';
import { MenuBar } from '@/ui/layout/MenuBar';
import { StatusBar } from '@/ui/layout/StatusBar';
import { Toolbar } from '@/ui/layout/Toolbar';
import { ToolOptionsBar } from '@/ui/layout/ToolOptionsBar';
import { TooltipProvider } from '@/ui/primitives';
import { useEditorStore } from '@/state/editorStore';

export function AppShell() {
  const showPanels = useEditorStore((state) => state.showPanels);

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
            className="grid min-h-0 border-y border-strong"
            style={{ gridTemplateColumns: showPanels ? 'var(--toolbar-w) minmax(0, 1fr) var(--panel-w)' : 'var(--toolbar-w) minmax(0, 1fr) 0px' }}
          >
            <Toolbar />
            <CanvasView />
            {showPanels ? <PanelDock /> : null}
          </main>
          <StatusBar />
        </div>
      </TooltipProvider>
    </CanvasActionsProvider>
  );
}
