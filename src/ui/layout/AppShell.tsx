import { Minimize2, PanelsLeftRight } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { CanvasView } from '@/ui/canvas/CanvasView';
import { CONTEXTUAL_ACTION_BAR_PORTAL_ID } from '@/ui/canvas/ContextualActionBar';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { AutomationBridge } from '@/ui/automation/AutomationBridge';
import { EditorCommandRegistryProvider } from '@/ui/automation/EditorCommandRegistry';
import { PanelDock } from '@/ui/layout/PanelDock';
import { MenuBar } from '@/ui/layout/MenuBar';
import { StatusBar } from '@/ui/layout/StatusBar';
import { Toolbar } from '@/ui/layout/Toolbar';
import { ToolOptionsBar } from '@/ui/layout/ToolOptionsBar';
import { IconButton, Tooltip, TooltipProvider } from '@/ui/primitives';
import {
  PANEL_DOCK_DEFAULT_WIDTH,
  PANEL_DOCK_KEYBOARD_LARGE_STEP,
  PANEL_DOCK_KEYBOARD_STEP,
  PANEL_DOCK_MAX_WIDTH,
  PANEL_DOCK_MIN_WIDTH,
  clampPanelDockWidth,
  panelDockRestoreLabel,
  panelDockRestoreTooltip,
} from '@/lib/panelDock';
import { useEditorStore } from '@/state/editorStore';

export function AppShell() {
  const showPanels = useEditorStore((state) => state.showPanels);
  const panelWidth = useEditorStore((state) => state.panelWidth);
  const setPanelWidth = useEditorStore((state) => state.setPanelWidth);
  const togglePanels = useEditorStore((state) => state.togglePanels);
  const zenMode = useEditorStore((state) => state.zenMode);
  const setZenMode = useEditorStore((state) => state.setZenMode);

  return (
    <CanvasActionsProvider>
      <EditorCommandRegistryProvider>
        <AutomationBridge />
        <TooltipProvider>
          <div
            className="app-chrome grid h-full w-full overflow-hidden bg-app text-primary"
            style={{
              gridTemplateRows: zenMode
                ? 'minmax(0, 1fr)'
                : 'var(--topbar-h) var(--optionsbar-h) minmax(0, 1fr) var(--statusbar-h)',
            }}
          >
            <a
              className="focus-ring absolute left-3 top-2 z-50 -translate-y-16 rounded border border-accent bg-panel px-3 py-1.5 text-[12px] font-medium text-primary shadow-xl shadow-black/30 transition-transform duration-150 ease-pro focus:translate-y-0"
              href="#canvas-workspace"
            >
              Skip to canvas
            </a>
            {/* Keep MenuBar mounted in Zen mode so the shared command registry remains available to agents. */}
            <div className={zenMode ? 'hidden' : 'contents'}>
              <MenuBar />
            </div>
            {zenMode ? null : <ToolOptionsBar />}
            <main
              className="relative grid min-h-0 min-w-0 w-full overflow-hidden border-y border-strong"
              style={{
                gridTemplateColumns: zenMode
                  ? 'minmax(0, 1fr)'
                  : showPanels
                    ? 'var(--toolbar-w) minmax(0, 1fr) 4px ' + panelWidth.toString() + 'px'
                    : 'var(--toolbar-w) minmax(0, 1fr) 0px',
              }}
            >
              {zenMode ? null : <Toolbar />}
              <CanvasView />
              <div
                className="pointer-events-none absolute inset-0 z-20"
                id={CONTEXTUAL_ACTION_BAR_PORTAL_ID}
              />
              {zenMode ? (
                <ZenModeChrome onExit={() => setZenMode(false)} />
              ) : showPanels ? (
                <>
                  <PanelDockResizeHandle onWidthChange={setPanelWidth} panelWidth={panelWidth} />
                  <PanelDock />
                </>
              ) : (
                <PanelDockRestoreButton onClick={togglePanels} />
              )}
            </main>
            {zenMode ? null : <StatusBar />}
          </div>
        </TooltipProvider>
      </EditorCommandRegistryProvider>
    </CanvasActionsProvider>
  );
}

function PanelDockResizeHandle({
  onWidthChange,
  panelWidth,
}: {
  onWidthChange: (width: number) => void;
  panelWidth: number;
}) {
  const dragRef = useRef<{ pointerId: number; startWidth: number; startX: number } | null>(null);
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
    const step = event.shiftKey ? PANEL_DOCK_KEYBOARD_LARGE_STEP : PANEL_DOCK_KEYBOARD_STEP;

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
    <Tooltip content="Drag to resize panels. Double-click to reset. Arrow keys adjust width." side="left">
      <div
        aria-label={'Resize panel dock, ' + widthLabel + ' wide'}
        aria-orientation="vertical"
        aria-valuemax={PANEL_DOCK_MAX_WIDTH}
        aria-valuemin={PANEL_DOCK_MIN_WIDTH}
        aria-valuenow={panelWidth}
        className="group focus-ring relative grid cursor-col-resize place-items-center border-x border-strong bg-panel-raised transition-colors duration-150 ease-pro hover:bg-accent-muted focus:bg-accent-muted"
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
    <div className="absolute right-2 top-3 z-30">
      <Tooltip content={panelDockRestoreTooltip(experienceMode)} side="left">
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

// Distraction-free mode: a full-bleed canvas with all chrome hidden. A transient
// hint teaches the exit shortcut, and a low-profile corner button guarantees a
// pointer path out (so a user is never trapped without the keyboard).
function ZenModeChrome({ onExit }: { onExit: () => void }) {
  const [showHint, setShowHint] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowHint(false), 2600);

    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      {showHint ? (
        <div
          className="pointer-events-none absolute left-1/2 top-4 z-40 flex -translate-x-1/2 animate-slide-up-fade items-center gap-1.5 rounded-full border border-border bg-panel/90 px-3.5 py-1.5 text-[12px] font-medium text-secondary shadow-xl shadow-black/30 backdrop-blur-sm"
          role="status"
        >
          Zen mode ·
          <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">F</kbd>
          or
          <kbd className="rounded border border-border bg-input px-1.5 py-0.5 text-[10px] leading-none text-secondary">Esc</kbd>
          to exit
        </div>
      ) : null}
      <div className="absolute right-3 top-3 z-40">
        <Tooltip content="Exit zen mode (F or Esc)" side="left">
          <IconButton
            className="border-border bg-panel/70 opacity-50 shadow-lg shadow-black/20 backdrop-blur-sm transition-opacity duration-150 ease-pro hover:opacity-100 focus-visible:opacity-100"
            label="Exit zen mode"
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
